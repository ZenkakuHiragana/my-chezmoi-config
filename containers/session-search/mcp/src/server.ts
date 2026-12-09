// 会話索引（Meilisearch）を読み取りだけで使う MCP サーバー。
// ツールは search と fetch の 2 つで、形は OpenAI の search/fetch 互換（https://developers.openai.com/api/docs/mcp）。
// Meilisearch へは search（POST /search）、settings.get（GET /settings/embedders）、documents.get（GET /documents）だけを使う。
// 鍵はこの 3 つの権限で作る（README の「MCP サーバー」）。
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const SEARCH_LIMIT = 10;
const TITLE_CHARS = 40;

const searchResultsSchema = z.object({
  results: z.array(z.object({
    id: z.string(),
    title: z.string(),
    url: z.string().optional(),
    text: z.string(),
  })),
});
const fetchResultSchema = z.object({
  id: z.string(),
  title: z.string(),
  text: z.string(),
  url: z.string().optional(),
  metadata: z.object({
    source: z.string(),
    conversation_id: z.string(),
    timestamp: z.string().optional(),
    cwd: z.string().optional(),
    project: z.string().optional(),
  }),
});
export type SearchResults = z.infer<typeof searchResultsSchema>;
export type FetchResult = z.infer<typeof fetchResultSchema>;

/** 索引の 1 件。1 つのやり取り（ユーザー発言 1 つと、そのターンの返答）。項目は scripts/import_meilisearch.md を参照。 */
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
}
export interface Hit extends Doc {
  _formatted?: { question?: string; reply?: string };
}

export interface Target {
  url: string;
  index: string;
  key: string;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const pad = (n: number) => String(n).padStart(2, "0");

/** "YYYY-MM-DD 題名"。日付はプロセスの TZ の暦日。題名は会話の題名か、発言の先頭 40 字（コードポイント）。 */
function heading(doc: Doc): string {
  const name = oneLine(doc.title ?? "") || Array.from(oneLine(doc.question ?? "")).slice(0, TITLE_CHARS).join("");
  let date = "";
  if (typeof doc.timestamp === "number") {
    const d = new Date(doc.timestamp);
    date = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " ";
  }
  return date + (name || "（題名なし）");
}

/** 引用に使える URL。ChatGPT の会話だけにある。 */
function citation(doc: Doc): { url?: string } {
  return doc.source === "chatgpt" ? { url: "https://chatgpt.com/c/" + encodeURIComponent(doc.conversation_id) } : {};
}

export function buildSearchBody(query: string, embedder: string) {
  return {
    q: query,
    limit: SEARCH_LIMIT,
    hybrid: { embedder, semanticRatio: 0.5 },
    distinct: "conversation_id",
    attributesToRetrieve: ["id", "conversation_id", "source", "message_id", "timestamp", "title", "cwd", "project", "question"],
    attributesToCrop: ["question:20", "reply:40"],
    cropMarker: "…",
  };
}

/** 別の会話 ID に入った同じ発言（source・message_id・timestamp が同じ）の 2 件目以降を除く。時刻か発言 ID が無い文書はコピーとみなさない。 */
export function dropCopies<T extends Doc>(hits: T[]): T[] {
  const seen = new Set<string>();
  return hits.filter((hit) => {
    if (typeof hit.timestamp !== "number" || hit.message_id === undefined) return true;
    const key = JSON.stringify([hit.source, hit.message_id, hit.timestamp]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function toSearchResults(hits: Hit[]): SearchResults {
  return {
    results: dropCopies(hits).map((hit) => {
      const place = hit.cwd ?? hit.project;
      return {
        id: hit.id,
        title: heading(hit),
        ...citation(hit),
        text: [
          "出典: " + hit.source + (place ? "（" + place + "）" : ""),
          "Q: " + oneLine(hit._formatted?.question ?? ""),
          "A: " + oneLine(hit._formatted?.reply ?? ""),
        ].join("\n"),
      };
    }),
  };
}

export function toFetchResult(doc: Doc): FetchResult {
  return {
    id: doc.id,
    title: heading(doc),
    text: "Q:\n" + (doc.question ?? "") + "\n\nA:\n" + (doc.reply ?? ""),
    ...citation(doc),
    metadata: {
      source: doc.source,
      conversation_id: doc.conversation_id,
      ...(typeof doc.timestamp === "number" ? { timestamp: new Date(doc.timestamp).toISOString() } : {}),
      ...(doc.cwd ? { cwd: doc.cwd } : {}),
      ...(doc.project ? { project: doc.project } : {}),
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

const DATA = "索引は、Pi（コーディングエージェント）のセッションと ChatGPT の会話を、ユーザーの発言 1 つとそのターンの返答を 1 件として収めたもの。"
  + "出典（source）は pi か chatgpt。";

export function createMcpServer(target: Target): McpServer {
  const server = new McpServer({ name: "session-search", version: "0.1.0" });
  server.registerTool("search", {
    title: "過去の会話を検索",
    description: DATA + "文字と意味の両方で検索し、同じ会話からは 1 件だけ、最大 " + SEARCH_LIMIT + " 件を返す。"
      + "各結果の title は日本時間の日付と題名。text は 1 行目が出典（pi は作業フォルダ、chatgpt はプロジェクト）、"
      + "続いて一致箇所の周りの発言（Q）と返答（A）の抜粋。全文は fetch で読む。",
    inputSchema: { query: z.string().trim().min(1).describe("検索語。日本語でも英語でもよい") },
    outputSchema: searchResultsSchema.shape,
    annotations: { readOnlyHint: true },
  }, async ({ query }) => {
    try {
      const embedder = await embedderName(target);
      const found = await meili(target, "POST", "/search", buildSearchBody(query, embedder));
      const results = toSearchResults(found.hits);
      return { structuredContent: results, content: [{ type: "text" as const, text: JSON.stringify(results) }] };
    } catch (error) {
      return errorResult("search", error);
    }
  });
  server.registerTool("fetch", {
    title: "やり取りの全文を読む",
    description: DATA + "search の結果の id を渡すと、そのやり取りの発言と返答の全文と、出典の情報を返す。",
    inputSchema: { id: z.string().min(1).describe("search の結果の id") },
    outputSchema: fetchResultSchema.shape,
    annotations: { readOnlyHint: true },
  }, async ({ id }) => {
    // "." と ".." は URL の正規化で文書以外の経路になる。文書の id には無い。
    if (id === "." || id === "..") return errorResult("fetch", new Error("見つかりません: " + oneLine(id)));
    try {
      const fields = "id,source,conversation_id,timestamp,title,cwd,project,question,reply";
      const doc = await meili(target, "GET", "/documents/" + encodeURIComponent(id) + "?fields=" + fields);
      const result = toFetchResult(doc);
      return { structuredContent: result, content: [{ type: "text" as const, text: JSON.stringify(result) }] };
    } catch (error) {
      return errorResult("fetch", error instanceof MeiliError && error.code === "document_not_found" ? new Error("見つかりません: " + oneLine(id)) : error);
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
