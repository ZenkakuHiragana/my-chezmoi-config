process.env.TZ = "Asia/Tokyo";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { AddressInfo } from "node:net";
import { connect } from "node:net";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSearchBody, createMcpServer, dropCopies, startHttp, targetFromEnv, toFetchResult, toSearchResults, type Hit } from "./server.ts";

// 差し替える前の fetch。HTTP の入口のテストで使う。
const original = globalThis.fetch;

// 2026-12-08T15:30:00Z は Asia/Tokyo で 2026-12-09 00:30。
const TS = Date.UTC(2026, 11, 8, 15, 30);

const piHit: Hit = {
  id: "pi_c1_m1", conversation_id: "c1", source: "pi", message_id: "m1", timestamp: TS,
  cwd: "C:\\work", question: "Tailscale って\n普通に SSH の公開鍵認証するのと何が違うの？それとも同じなの？教えてほしいな",
  _formatted: { question: "…普通に SSH の\n公開鍵…", reply: "…入口を絞る…" },
};

test("pi の結果は題名に発言の先頭 40 字を使い、URL を持たない", () => {
  const [result] = toSearchResults([piHit]).results;
  assert.equal(result.title, "2026-12-09 Tailscale って 普通に SSH の公開鍵認証するのと何が違うの？それと");
  assert.equal(result.url, undefined);
  assert.equal(result.text, "出典: pi（C:\\work）\nQ: …普通に SSH の 公開鍵…\nA: …入口を絞る…");
});

test("chatgpt の結果は会話の題名と会話の URL を持ち、出典にプロジェクトを出す", () => {
  const hit: Hit = { id: "chatgpt_c2_m2", conversation_id: "c2", source: "chatgpt", timestamp: TS,
    title: "AI\nコンテキスト管理", project: "g-p-1", _formatted: { question: "Q", reply: "A" } };
  const [result] = toSearchResults([hit]).results;
  assert.equal(result.title, "2026-12-09 AI コンテキスト管理");
  assert.equal(result.url, "https://chatgpt.com/c/c2");
  assert.equal(result.text.split("\n")[0], "出典: chatgpt（g-p-1）");
});

test("題名の 40 字はコードポイントで数え、発言が空なら（題名なし）にする", () => {
  const emoji = "😀".repeat(45);
  assert.equal(toSearchResults([{ ...piHit, question: emoji }]).results[0].title, "2026-12-09 " + "😀".repeat(40));
  assert.equal(toSearchResults([{ ...piHit, question: "", timestamp: undefined }]).results[0].title, "（題名なし）");
});

test("別の会話 ID に入った同じ発言は 2 件目以降を除き、時刻の無い文書は除かない", () => {
  const copy = { ...piHit, id: "pi_c9_m1", conversation_id: "c9" };
  const noTime = { ...piHit, id: "pi_c8_m1", conversation_id: "c8", timestamp: undefined };
  assert.deepEqual(dropCopies([piHit, copy, noTime, { ...noTime, id: "pi_c7_m1" }]).map((h) => h.id),
    ["pi_c1_m1", "pi_c8_m1", "pi_c7_m1"]);
});

test("0 件なら空の一覧を返す", () => {
  assert.deepEqual(toSearchResults([]), { results: [] });
});

test("fetch は全文と出典の情報を返し、無い項目は省く", () => {
  const result = toFetchResult({ id: "pi_c1_m1", conversation_id: "c1", source: "pi", timestamp: TS,
    cwd: "C:\\work", question: "質問\n2 行目", reply: "返答" });
  assert.deepEqual(result, {
    id: "pi_c1_m1",
    title: "2026-12-09 質問 2 行目",
    text: "Q:\n質問\n2 行目\n\nA:\n返答",
    metadata: { source: "pi", conversation_id: "c1", timestamp: "2026-12-08T15:30:00.000Z", cwd: "C:\\work" },
  });
});

test("検索の要求は会話ごとに 1 件、10 件まで、文字と意味を半々で混ぜる", () => {
  const body = buildSearchBody("A1", "ruri");
  assert.equal(body.limit, 10);
  assert.equal(body.distinct, "conversation_id");
  assert.deepEqual(body.hybrid, { embedder: "ruri", semanticRatio: 0.5 });
  assert.ok(body.attributesToRetrieve.includes("question"));
});

test("検索結果からも別の会話 ID のコピーを除く", () => {
  const copy = { ...piHit, id: "pi_c9_m1", conversation_id: "c9" };
  assert.deepEqual(toSearchResults([piHit, copy]).results.map((r) => r.id), ["pi_c1_m1"]);
});

test("fetch は作業フォルダ・プロジェクト・時刻が無ければ metadata から省く", () => {
  const result = toFetchResult({ id: "chatgpt_c2_m2", conversation_id: "c2", source: "chatgpt", title: "題", question: "Q", reply: "A" });
  assert.deepEqual(result.metadata, { source: "chatgpt", conversation_id: "c2" });
  assert.equal(result.title, "題");
  assert.equal(result.url, "https://chatgpt.com/c/c2");
});

test("鍵ファイルが無い・空なら起動しない", () => {
  assert.throws(() => targetFromEnv({}), /MEILISEARCH_API_KEY_FILE/);
  const dir = mkdtempSync(join(tmpdir(), "mcp-test-"));
  writeFileSync(join(dir, "empty"), "\n");
  assert.throws(() => targetFromEnv({ MEILISEARCH_API_KEY_FILE: join(dir, "empty") }), /空/);
  writeFileSync(join(dir, "key"), "abc\n");
  assert.deepEqual(targetFromEnv({ MEILISEARCH_API_KEY_FILE: join(dir, "key") }),
    { url: "http://meilisearch:7700", index: "conversations", key: "abc" });
});

// Meilisearch の代わりに、要求を記録して決まった応答を返す fetch を差し込み、MCP のクライアントからツールを呼ぶ。
async function withServer(respond: (path: string, init: RequestInit) => [number, unknown], body: (c: Client, calls: string[]) => Promise<void>) {
  const calls: string[] = [];
  const saved = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const path = String(url).replace("http://m:7700/indexes/conversations", "");
    calls.push((init.method ?? "GET") + " " + path + " " + (init.headers as Record<string, string>).Authorization);
    const [status, value] = respond(path, init);
    return new Response(JSON.stringify(value), { status });
  }) as typeof fetch;
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  try {
    await createMcpServer({ url: "http://m:7700", index: "conversations", key: "k" }).connect(a);
    await client.connect(b);
    await body(client, calls);
  } finally {
    await client.close();
    globalThis.fetch = saved;
  }
}

test("ツールは読み取り専用の search と fetch の 2 つだけ", async () => {
  await withServer(() => [500, {}], async (client) => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => [t.name, t.annotations?.readOnlyHint]), [["search", true], ["fetch", true]]);
  });
});

test("search は索引の設定から埋め込み設定の名前を読み、鍵を付けて検索する", async () => {
  await withServer((path, init) => path === "/settings/embedders" ? [200, { ruri: {} }]
    : [200, { hits: [piHit], embedder: JSON.parse(String(init.body)).hybrid.embedder }], async (client, calls) => {
    const result = await client.callTool({ name: "search", arguments: { query: "SSH" } });
    assert.equal(result.isError, undefined);
    assert.deepEqual(calls, ["GET /settings/embedders Bearer k", "POST /search Bearer k"]);
    assert.equal((result.structuredContent as any).results[0].id, "pi_c1_m1");
  });
});

test("埋め込み設定が 1 つでなければ search は失敗を返す", async () => {
  await withServer(() => [200, { a: {}, b: {} }], async (client) => {
    const result = await client.callTool({ name: "search", arguments: { query: "SSH" } });
    assert.equal(result.isError, true);
    assert.match((result.content as any)[0].text, /複数/);
  });
});

test("fetch は文書が無いときだけ「見つかりません」にし、索引が無いときは HTTP の理由を返す", async () => {
  await withServer(() => [404, { code: "document_not_found", message: "Document x not found." }], async (client) => {
    const result = await client.callTool({ name: "fetch", arguments: { id: "x/y" } });
    assert.equal((result.content as any)[0].text, "見つかりません: x/y");
  });
  await withServer(() => [404, { code: "index_not_found", message: "Index missing not found." }], async (client, calls) => {
    const result = await client.callTool({ name: "fetch", arguments: { id: "x/y" } });
    assert.equal((result.content as any)[0].text, "HTTP 404: Index missing not found.");
    assert.match(calls[0], /^GET \/documents\/x%2Fy\?fields=/);
  });
});

test("鍵ファイルのパスが指すファイルが無ければ起動しない", () => {
  assert.throws(() => targetFromEnv({ MEILISEARCH_API_KEY_FILE: join(tmpdir(), "no-such-key-file-" + process.pid) }), /ENOENT/);
});

test("search は検索語と、索引の設定から読んだ埋め込み設定名を送る", async () => {
  let sent: any;
  await withServer((path, init) => {
    if (path === "/settings/embedders") return [200, { ruri: {} }];
    sent = JSON.parse(String(init.body));
    return [200, { hits: [] }];
  }, async (client) => {
    await client.callTool({ name: "search", arguments: { query: "  SSH 鍵  " } });
    assert.equal(sent.q, "SSH 鍵");
    assert.equal(sent.hybrid.embedder, "ruri");
  });
});

test("空白だけの検索語と、. や .. の id は Meilisearch に送らない", async () => {
  await withServer(() => { throw new Error("要求してはいけない"); }, async (client, calls) => {
    const blank = await client.callTool({ name: "search", arguments: { query: " \u3000\n" } });
    assert.equal(blank.isError, true);
    for (const id of [".", ".."]) {
      const result = await client.callTool({ name: "fetch", arguments: { id } });
      assert.equal((result.content as any)[0].text, "見つかりません: " + id);
    }
    assert.deepEqual(calls, []);
  });
});

test("Meilisearch に接続できなければ、その理由を返す", async () => {
  await withServer(() => { throw new TypeError("fetch failed"); }, async (client) => {
    for (const call of [{ name: "search", arguments: { query: "x" } }, { name: "fetch", arguments: { id: "x" } }]) {
      const result = await client.callTool(call);
      assert.equal((result.content as any)[0].text, "Meilisearch に接続できません: http://m:7700");
    }
  });
});

test("空白だけの題名は無いものとして、発言の先頭を使う", () => {
  assert.equal(toFetchResult({ id: "x", conversation_id: "c", source: "chatgpt", title: " \n", question: "本文" }).title, "本文");
});

test("HTTP の入口は POST /mcp だけを受け、不正な要求を受けても止まらない", async () => {
  const http = startHttp({ url: "http://127.0.0.1:1", index: "conversations", key: "k" }, 0);
  await new Promise((resolve) => http.once("listening", resolve));
  const port = (http.address() as AddressInfo).port;
  const base = "http://127.0.0.1:" + port;
  try {
    assert.equal((await original(base + "/")).status, 404);
    assert.equal((await original(base + "/mcp")).status, 405);
    const bad = await new Promise<string>((resolve) => {
      const socket = connect(port, "127.0.0.1", () => socket.write("GET //[ HTTP/1.1\r\nHost: x\r\n\r\n"));
      socket.once("data", (data) => { resolve(String(data).split("\r\n")[0]); socket.end(); });
    });
    assert.equal(bad, "HTTP/1.1 400 Bad Request");
    const client = new Client({ name: "test", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp")));
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name), ["search", "fetch"]);
    await client.close();
  } finally {
    await new Promise((resolve) => http.close(resolve));
  }
});

