// 会話索引（Meilisearch）を読み取りだけで使う MCP サーバー。
// ツールは search と fetch の 2 つ。検索の手順は検索の CLI（../../search/cli.ts）と同じ ../../lib/search.ts を使い、ここは結果の形だけを決める。
// Meilisearch へは search（POST /search）、settings.get（GET /settings/embedders、/settings/pagination）、documents.get（GET /documents）だけを使う。
// 鍵はこの 3 つの権限で作る（README の「MCP サーバー」）。
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import type { Target } from "../../lib/meilisearch.ts";
import { getDocument, search, surrounding, type Doc, type Hit, type SearchRequest } from "../../lib/search.ts";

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
// fetch の結果。context・before・after を指定したときだけ before と after の配列が付く。
const fetchOutputSchema = fetchResultSchema.extend({
  before: z.array(fetchResultSchema).optional(),
  after: z.array(fetchResultSchema).optional(),
});
export type FetchResult = z.infer<typeof fetchOutputSchema>;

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

const EMPTY_NOTES = {
  duplicates: "この範囲は重複する結果だけだった。offset を進めると続きがある",
  end: "取得できる検索結果はここまで",
  none: "該当するやり取りは無い",
};

/** 検索して一覧を作る。見出しに発言の先頭を使うので question の全文も取る。 */
export async function runSearch(target: Target, request: SearchRequest): Promise<SearchResults> {
  const outcome = await search(target, { ...request, withQuestion: true });
  const out: SearchResults = { results: outcome.entries.map(({ hit, queries }) => toSearchResult(hit, outcome.multiple ? queries : undefined)) };
  if (outcome.empty) out.note = EMPTY_NOTES[outcome.empty];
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
      + "検索語を省略すると、会話を指定しないときは全会話を新しい順に、会話を指定したときはその会話を古い順に返す（前後の経緯を読むときに使う）。"
      + "会話を指定して検索語を空文字 1 つにしても、同じく古い順に読める。"
      + "sort で並び順を変えられる（relevance は関連度順、newest と oldest は日時順）。検索語ありの日時順は、取得できる上限の中の候補を並べ替える。"
      + "続きは offset に前回の offset と limit の和を渡す。結果が空のときは note に理由がある。"
      + "各結果の title は日時と題名、text は出典（pi と agy は作業フォルダ、chatgpt はプロジェクト）と、一致箇所の周りの発言（Q）と返答（A）の抜粋。全文と前後の文脈は fetch で読む。",
    inputSchema: {
      queries: z.array(z.string().trim()).optional().describe("検索語の一覧（省略可）。日本語でも英語でもよい。言い換えを並べると取りこぼしが減る。会話を古い順に読むときは省略するか [\"\"]"),
      conversation: z.string().trim().min(1).optional().describe("この会話の中だけを見る。search や fetch の結果の id（やり取りの ID）か、metadata.conversation_id"),
      since: z.string().optional().describe("この日以降（YYYY-MM-DD、日本時間）"),
      until: z.string().optional().describe("この日以前（YYYY-MM-DD、日本時間。その日を含む）"),
      sort: z.enum(["relevance", "newest", "oldest"]).optional().describe("並び順。relevance は関連度順、newest と oldest は日時順（検索語ありの日時順は取得できる上限の中の候補を並べ替える）"),
      limit: z.number().int().min(1).optional().describe("返す最大件数（既定 " + DEFAULT_LIMIT + "）"),
      offset: z.number().int().min(0).optional().describe("先頭から飛ばす件数（既定 0）"),
    },
    outputSchema: searchResultsSchema.shape,
    annotations: { readOnlyHint: true },
  }, async ({ queries, conversation, since, until, sort, limit, offset }) => {
    try {
      const results = await runSearch(target, {
        queries: queries ?? [],
        conversation,
        since,
        until,
        sort,
        limit: limit ?? DEFAULT_LIMIT,
        offset: offset ?? 0,
      });
      return { structuredContent: results, content: [{ type: "text" as const, text: JSON.stringify(results) }] };
    } catch (error) {
      return errorResult("search", error);
    }
  });
  server.registerTool("fetch", {
    title: "やり取りの全文を読む",
    description: DATA + "search の結果の id を渡すと、そのやり取りの発言と返答の全文と、出典の情報（日時、会話 ID、発言 ID、作業フォルダかプロジェクト、元ログの場所）を返す。"
      + "context N を渡すと、同じ会話の前後 N 件ずつのやり取りを before（古い順）と after に付けて返す。before と after を渡すと、その側だけをその件数で返す。"
      + "context と before・after は併用できない。指定したときだけ before と after の配列が付き、指定しなかった側は空配列になる。",
    inputSchema: {
      id: z.string().min(1).describe("search の結果の id"),
      context: z.number().int().min(0).optional().describe("前後それぞれこの件数のやり取りを付ける。before・after と併用不可"),
      before: z.number().int().min(0).optional().describe("同じ会話で、このやり取りより前（古い側）を、この件数だけ付ける"),
      after: z.number().int().min(0).optional().describe("同じ会話で、このやり取りより後（新しい側）を、この件数だけ付ける"),
    },
    outputSchema: fetchOutputSchema.shape,
    annotations: { readOnlyHint: true },
  }, async ({ id, context, before, after }) => {
    try {
      const doc = await getDocument(target, id, "id,source,conversation_id,message_id,timestamp,title,cwd,project,question,reply,source_path,source_member");
      const result: FetchResult = toFetchResult(doc);
      if (context !== undefined || before !== undefined || after !== undefined) {
        const around = await surrounding(target, doc, {
          ...(context !== undefined ? { context } : {}),
          ...(before !== undefined ? { before } : {}),
          ...(after !== undefined ? { after } : {}),
        });
        result.before = around.before.map((d) => toFetchResult(d));
        result.after = around.after.map((d) => toFetchResult(d));
      }
      return { structuredContent: result, content: [{ type: "text" as const, text: JSON.stringify(result) }] };
    } catch (error) {
      return errorResult("fetch", error);
    }
  });
  return server;
}

/** コンテナの環境変数と鍵ファイルから接続先を読む。鍵ファイルが読めない・空なら起動を止める。 */
export function targetFromKeyFile(env: NodeJS.ProcessEnv): Target {
  const keyFile = env.MEILISEARCH_API_KEY_FILE;
  if (!keyFile) throw new Error("MEILISEARCH_API_KEY_FILE が設定されていません");
  const key = readFileSync(keyFile, "utf8").trim();
  if (!key) throw new Error("鍵ファイルが空です: " + keyFile);
  return {
    url: (env.MEILISEARCH_URL || "http://meilisearch:7700").replace(/\/+$/, ""),
    index: env.MEILISEARCH_INDEX || "conversations",
    apiKey: key,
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
  const http = startHttp(targetFromKeyFile(process.env), Number(process.env.PORT || 8000));
  // PID 1 で動くので、docker stop の SIGTERM を自分で受けて終わる。
  process.on("SIGTERM", () => http.close(() => process.exit(0)));
}

if (import.meta.main) main();
