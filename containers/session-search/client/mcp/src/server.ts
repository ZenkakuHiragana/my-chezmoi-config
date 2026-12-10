// 会話索引（Meilisearch）を読み取りだけで使う MCP サーバー。
// ツールは search と fetch の 2 つ。できることは Pi の session.sh（dot_pi/agent/scripts/executable_session.sh）の search と show に揃える。
// Meilisearch へは search（POST /search）、settings.get（GET /settings/embedders、/settings/pagination）、documents.get（GET /documents）だけを使う。
// 鍵はこの 3 つの権限で作る（README の「MCP サーバー」）。
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const DEFAULT_LIMIT = 10;
const TITLE_CHARS = 40;

const metadataSchema = z.object({
  source: z.string(),
  conversation_id: z.string(),
  message_id: z.string().optional(),
  timestamp: z.string().optional(),
  cwd: z.string().optional(),
  project: z.string().optional(),
});
const searchResultsSchema = z.object({
  results: z.array(z.object({
    id: z.string(),
    title: z.string(),
    url: z.string().optional(),
    text: z.string(),
    metadata: metadataSchema,
    matched_queries: z.array(z.string()).optional(),
  })),
  note: z.string().optional(),
});
const fetchResultSchema = z.object({
  id: z.string(),
  title: z.string(),
  text: z.string(),
  url: z.string().optional(),
  metadata: metadataSchema.extend({
    source_path: z.string().optional(),
    source_member: z.string().optional(),
  }),
});
export type SearchResults = z.infer<typeof searchResultsSchema>;
export type FetchResult = z.infer<typeof fetchResultSchema>;

/** 索引の 1 件。1 つのやり取り（ユーザー発言 1 つと、そのターンの返答）。項目は containers/session-search/client/README.md を参照。 */
export interface Doc {
  id: string;
  conversation_id: string;
  source: string;
  message_id?: string;
  timestamp?: number;
  title?: string;
  cwd?: string;
  project?: string;
  question?: string;
  reply?: string;
  source_path?: string;
  source_member?: string;
}
export interface Hit extends Doc {
  _formatted?: { question?: string; reply?: string };
}

export interface Target {
  url: string;
  index: string;
  key: string;
}

/** 利用者の指定の誤り。Meilisearch へは送らずに、理由を返す。 */
export class InputError extends Error {}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const pad = (n: number) => String(n).padStart(2, "0");

/** "YYYY-MM-DD HH:MM 題名"。日時はプロセスの TZ。題名は会話の題名か、発言の先頭 40 字（コードポイント）。 */
function heading(doc: Doc): string {
  const name = oneLine(doc.title ?? "") || Array.from(oneLine(doc.question ?? "")).slice(0, TITLE_CHARS).join("");
  let time = "";
  if (typeof doc.timestamp === "number") {
    const d = new Date(doc.timestamp);
    time = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + " ";
  }
  return time + (name || "（題名なし）");
}

/** 引用に使える URL。ChatGPT の会話だけにある。 */
function citation(doc: Doc): { url?: string } {
  return doc.source === "chatgpt" ? { url: "https://chatgpt.com/c/" + encodeURIComponent(doc.conversation_id) } : {};
}

function metadata(doc: Doc) {
  return {
    source: doc.source,
    conversation_id: doc.conversation_id,
    ...(doc.message_id ? { message_id: doc.message_id } : {}),
    ...(typeof doc.timestamp === "number" ? { timestamp: new Date(doc.timestamp).toISOString() } : {}),
    ...(doc.cwd ? { cwd: doc.cwd } : {}),
    ...(doc.project ? { project: doc.project } : {}),
  };
}

/** 別の会話 ID に入った同じ発言（source・message_id・timestamp が同じ）を同一とみなす鍵。時刻か発言 ID が無い文書はコピーとみなさない。 */
export function copyKey(doc: Doc): string | undefined {
  return typeof doc.timestamp === "number" && doc.message_id !== undefined
    ? JSON.stringify([doc.source, doc.message_id, doc.timestamp]) : undefined;
}

/**
 * 1 つの検索の候補（先頭から offset + limit 件）から、offset より後ろのページを取り出す。
 * 同じ発言のコピーは 2 件目以降を除く。コピーの判定は候補の先頭から行い、offset は候補での位置で数える（session.sh と同じ）。
 */
export function pageWithoutCopies<T extends Doc>(hits: T[], offset: number): T[] {
  const seen = new Set<string>();
  return hits.filter((hit, i) => {
    const key = copyKey(hit);
    const duplicate = key !== undefined && seen.has(key);
    if (key !== undefined) seen.add(key);
    return i >= offset && !duplicate;
  });
}

/**
 * 複数の検索の結果を、順位ごとに検索語の順で交互に拾って 1 つの一覧にする。session.sh の mergeSearches と同じ手順。
 * 同じやり取りと、会話の中でなければ同じ会話・同じ発言のコピーを 1 件にまとめ、どの検索語に当たったかを残す。
 */
export function mergeSearches(results: Hit[][], queries: string[], withinConversation: boolean): { hit: Hit; queries: string[] }[] {
  const groups: { parent: number; hit: Hit; queries: Set<string> }[] = [];
  const byKey = new Map<string, number>();
  const find = (index: number) => {
    let root = index;
    while (groups[root].parent !== root) root = groups[root].parent;
    while (index !== root) {
      const next = groups[index].parent;
      groups[index].parent = root;
      index = next;
    }
    return root;
  };
  for (let rank = 0; results.some((hits) => rank < hits.length); rank++) {
    for (let q = 0; q < results.length; q++) {
      const hit = results[q][rank];
      if (!hit) continue;
      const keys = [JSON.stringify(["id", hit.id])];
      if (!withinConversation) {
        keys.push(JSON.stringify(["conversation", hit.conversation_id]));
        const copy = copyKey(hit);
        if (copy !== undefined) keys.push(JSON.stringify(["copy", copy]));
      }
      const roots = [...new Set(keys.filter((key) => byKey.has(key)).map((key) => find(byKey.get(key)!)))];
      // 最初のグループを代表に残す。古い鍵も親をたどって併合先に届く。
      const root = roots.length ? Math.min(...roots) : groups.length;
      if (!roots.length) groups.push({ parent: root, hit, queries: new Set() });
      for (const other of roots) {
        if (other === root) continue;
        groups[other].parent = root;
        for (const query of groups[other].queries) groups[root].queries.add(query);
      }
      groups[root].queries.add(queries[q]);
      for (const key of keys) byKey.set(key, root);
    }
  }
  return groups.flatMap((group, index) => group.parent === index
    ? [{ hit: group.hit, queries: queries.filter((query) => group.queries.has(query)) }] : []);
}

/** 実在する YYYY-MM-DD の、その日（nextDay なら翌日）の 0 時（プロセスの TZ）のミリ秒。 */
export function dayStart(text: string, nextDay: boolean): number {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(text + "T00:00:00") : undefined;
  if (!date || date.getMonth() + 1 !== Number(text.slice(5, 7)) || date.getDate() !== Number(text.slice(8)))
    throw new InputError("日付は実在する YYYY-MM-DD で指定する: " + oneLine(text));
  date.setDate(date.getDate() + (nextDay ? 1 : 0));
  return date.getTime();
}

export interface SearchRequest {
  queries: string[];
  conversation?: string;
  since?: string;
  until?: string;
  limit: number;
  offset: number;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function buildSearchBody(query: string, embedder: string | undefined, options: { limit: number; offset: number; filter: string[]; inConversation: boolean }) {
  return {
    q: query,
    limit: options.limit,
    offset: options.offset,
    filter: options.filter,
    attributesToRetrieve: ["id", "conversation_id", "source", "message_id", "timestamp", "title", "cwd", "project", "question"],
    attributesToCrop: ["question:20", "reply:40"],
    cropMarker: "…",
    ...(query ? { hybrid: { embedder, semanticRatio: 0.5 } } : { sort: ["timestamp:asc"] }),
    ...(options.inConversation ? {} : { distinct: "conversation_id" }),
  };
}

export function toSearchResult(hit: Hit, matched?: string[]): SearchResults["results"][number] {
  const place = hit.cwd ?? hit.project;
  return {
    id: hit.id,
    title: heading(hit),
    ...citation(hit),
    text: [
      "出典: " + hit.source + (place ? "（" + place + "）" : ""),
      ...(matched ? ["検索: " + JSON.stringify(matched)] : []),
      "Q: " + oneLine(hit._formatted?.question ?? ""),
      "A: " + oneLine(hit._formatted?.reply ?? ""),
    ].join("\n"),
    metadata: metadata(hit),
    ...(matched ? { matched_queries: matched } : {}),
  };
}

/** session.sh の search と同じ手順で検索し、一覧を作る。 */
export async function runSearch(target: Target, request: SearchRequest): Promise<SearchResults> {
  if (!request.queries.length) throw new InputError("検索語を 1 つ以上指定する");
  if (request.queries.some((query) => !query) && (request.queries.length !== 1 || !request.conversation))
    throw new InputError("空の検索語は、それ 1 つだけで conversation を指定したときだけ使える（会話を古い順に読む）");
  const queries = [...new Set(request.queries)];
  const multiple = queries.length > 1;
  const { limit, offset } = request;
  const filter: string[] = [];
  if (request.since) filter.push("timestamp >= " + dayStart(request.since, false));
  if (request.until) filter.push("timestamp < " + dayStart(request.until, true));
  if (request.conversation) {
    // やり取りの ID なら、その文書の会話 ID に置き換える。UUID の形なら会話の ID として使う。
    const conversation = UUID.test(request.conversation) ? request.conversation
      : (await getDocument(target, request.conversation, "conversation_id")).conversation_id;
    filter.push("conversation_id = " + JSON.stringify(conversation));
  }
  const embedder = queries.some(Boolean) ? await embedderName(target) : undefined;
  // 複数の検索は取れる範囲を全部取ってから統合してページを切る。ページで候補を変えると、後から見つかるコピーで位置がずれる。
  const candidateLimit = multiple ? (await meili(target, "GET", "/settings/pagination")).maxTotalHits
    : request.conversation ? limit : offset + limit;
  const results: Hit[][] = (await Promise.all(queries.map((query) => meili(target, "POST", "/search", buildSearchBody(query, embedder, {
    limit: candidateLimit, offset: request.conversation && !multiple ? offset : 0, filter, inConversation: !!request.conversation,
  }))))).map((found) => found.hits);
  let entries: { hit: Hit; queries?: string[] }[];
  if (multiple) entries = mergeSearches(results, queries, !!request.conversation).slice(offset, offset + limit);
  else if (request.conversation) entries = results[0].map((hit) => ({ hit }));
  else entries = pageWithoutCopies(results[0], offset).map((hit) => ({ hit }));
  const out: SearchResults = { results: entries.map(({ hit, queries: matched }) => toSearchResult(hit, multiple ? matched : undefined)) };
  if (!entries.length) {
    out.note = !multiple && !request.conversation && results[0].length > offset ? "この範囲は重複する結果だけだった。offset を進めると続きがある"
      : offset ? "取得できる検索結果はここまで" : "該当するやり取りは無い";
  }
  return out;
}

export function toFetchResult(doc: Doc): FetchResult {
  return {
    id: doc.id,
    title: heading(doc),
    text: "Q:\n" + (doc.question ?? "") + "\n\nA:\n" + (doc.reply ?? ""),
    ...citation(doc),
    metadata: {
      ...metadata(doc),
      ...(doc.source_path ? { source_path: doc.source_path } : {}),
      ...(doc.source_member ? { source_member: doc.source_member } : {}),
    },
  };
}

class MeiliError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

/** 索引の下のパスへ要求する。失敗は理由 1 行の MeiliError にする。 */
async function meili(target: Target, method: string, path: string, body?: unknown): Promise<any> {
  let response: Response;
  try {
    response = await fetch(target.url + "/indexes/" + encodeURIComponent(target.index) + path, {
      method,
      headers: { Authorization: "Bearer " + target.key, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new MeiliError("Meilisearch に接続できません: " + target.url);
  }
  const text = await response.text();
  let value: any;
  try {
    value = JSON.parse(text);
  } catch {
    value = undefined;
  }
  if (!response.ok) throw new MeiliError("HTTP " + response.status + ": " + oneLine(value?.message ?? text), value?.code);
  return value;
}

/** 文書を 1 件読む。無ければ「見つかりません」の InputError。 */
async function getDocument(target: Target, id: string, fields: string): Promise<Doc> {
  // "." と ".." は URL の正規化で文書以外の経路になる。文書の id には無い。
  if (id === "." || id === "..") throw new InputError("見つかりません: " + oneLine(id));
  try {
    return await meili(target, "GET", "/documents/" + encodeURIComponent(id) + "?fields=" + fields);
  } catch (error) {
    throw error instanceof MeiliError && error.code === "document_not_found" ? new InputError("見つかりません: " + oneLine(id)) : error;
  }
}

// 意味検索に使う埋め込み設定の名前。設定の正本は containers/session-search/meilisearch-settings.json。
async function embedderName(target: Target): Promise<string> {
  const names = Object.keys((await meili(target, "GET", "/settings/embedders")) ?? {});
  if (names.length !== 1) throw new MeiliError("索引の埋め込み設定が"
    + (names.length ? "複数あり、どれを使うか決められません: " + names.join(", ") : "ありません"));
  return names[0];
}

function errorResult(tool: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[session-search-mcp] " + tool + ": " + message);
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

const DATA = "索引は、Pi（コーディングエージェント）のセッション、agy（Antigravity CLI）の会話、ChatGPT の会話を、ユーザーの発言 1 つとそのターンの返答を 1 件として収めたもの。"
  + "出典（source）は pi、agy、chatgpt のどれか。日時は日本時間。";

export function createMcpServer(target: Target): McpServer {
  const server = new McpServer({ name: "session-search", version: "0.2.0" });
  server.registerTool("search", {
    title: "過去の会話を検索・閲覧",
    description: DATA + "文字と意味の両方で検索する。会話を指定しなければ、同じ会話からは 1 件だけ返す。"
      + "検索語を複数渡すと、それぞれ検索して順位ごとに交互に拾い、同じ会話・同じ発言のコピーを 1 件にまとめる（matched_queries にどの検索語に当たったか）。"
      + "conversation を渡すとその会話の中だけを検索し、検索語を空文字 1 つにするとその会話のやり取りを古い順に返す（前後の経緯を読むときに使う）。"
      + "続きは offset に前回の offset と limit の和を渡す。結果が空のときは note に理由がある。"
      + "各結果の title は日時と題名、text は出典（pi と agy は作業フォルダ、chatgpt はプロジェクト）と、一致箇所の周りの発言（Q）と返答（A）の抜粋。全文は fetch で読む。",
    inputSchema: {
      queries: z.array(z.string().trim()).min(1).describe("検索語の一覧。日本語でも英語でもよい。言い換えを並べると取りこぼしが減る。会話を古い順に読むときは [\"\"]"),
      conversation: z.string().trim().min(1).optional().describe("この会話の中だけを見る。search や fetch の結果の id（やり取りの ID）か、metadata.conversation_id"),
      since: z.string().optional().describe("この日以降（YYYY-MM-DD、日本時間）"),
      until: z.string().optional().describe("この日以前（YYYY-MM-DD、日本時間。その日を含む）"),
      limit: z.number().int().min(1).optional().describe("返す最大件数（既定 " + DEFAULT_LIMIT + "）"),
      offset: z.number().int().min(0).optional().describe("先頭から飛ばす件数（既定 0）"),
    },
    outputSchema: searchResultsSchema.shape,
    annotations: { readOnlyHint: true },
  }, async ({ queries, conversation, since, until, limit, offset }) => {
    try {
      const results = await runSearch(target, { queries, conversation, since, until, limit: limit ?? DEFAULT_LIMIT, offset: offset ?? 0 });
      return { structuredContent: results, content: [{ type: "text" as const, text: JSON.stringify(results) }] };
    } catch (error) {
      return errorResult("search", error);
    }
  });
  server.registerTool("fetch", {
    title: "やり取りの全文を読む",
    description: DATA + "search の結果の id を渡すと、そのやり取りの発言と返答の全文と、出典の情報（日時、会話 ID、発言 ID、作業フォルダかプロジェクト、元ログの場所）を返す。"
      + "同じ会話の前後のやり取りは、search に conversation（この id か metadata.conversation_id）と検索語 [\"\"] を渡して読む。",
    inputSchema: { id: z.string().min(1).describe("search の結果の id") },
    outputSchema: fetchResultSchema.shape,
    annotations: { readOnlyHint: true },
  }, async ({ id }) => {
    try {
      const result = toFetchResult(await getDocument(target, id, "id,source,conversation_id,message_id,timestamp,title,cwd,project,question,reply,source_path,source_member"));
      return { structuredContent: result, content: [{ type: "text" as const, text: JSON.stringify(result) }] };
    } catch (error) {
      return errorResult("fetch", error);
    }
  });
  return server;
}

/** 環境変数から接続先を読む。鍵ファイルが読めない・空なら起動を止める。 */
export function targetFromEnv(env: NodeJS.ProcessEnv): Target {
  const keyFile = env.MEILISEARCH_API_KEY_FILE;
  if (!keyFile) throw new Error("MEILISEARCH_API_KEY_FILE が設定されていません");
  const key = readFileSync(keyFile, "utf8").trim();
  if (!key) throw new Error("鍵ファイルが空です: " + keyFile);
  return {
    url: (env.MEILISEARCH_URL || "http://meilisearch:7700").replace(/\/+$/, ""),
    index: env.MEILISEARCH_INDEX || "conversations",
    key,
  };
}

/** POST /mcp だけを受ける HTTP サーバーを起動する。要求ごとに MCP サーバーと転送を作る（状態を持たない）。応答は JSON。 */
export function startHttp(target: Target, port: number): Server {
  const http = createServer(async (req, res) => {
    let path: string;
    try {
      path = new URL(req.url ?? "/", "http://localhost").pathname;
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (path !== "/mcp") {
      res.writeHead(404).end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST", "Content-Type": "application/json" })
        .end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }));
      return;
    }
    // ここから先の例外も受けて、プロセスを止めない。
    try {
      const server = createMcpServer(target);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (error) {
      console.error("[session-search-mcp]", error);
      if (!res.headersSent) res.writeHead(500).end();
    }
  });
  http.listen(port, "0.0.0.0", () => console.error("[session-search-mcp] listening on " + port + ", index " + target.index));
  return http;
}

function main(): void {
  const http = startHttp(targetFromEnv(process.env), Number(process.env.PORT || 8000));
  // PID 1 で動くので、docker stop の SIGTERM を自分で受けて終わる。
  process.on("SIGTERM", () => http.close(() => process.exit(0)));
}

if (import.meta.main) main();
