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
import { createServer } from "node:http";
import type { Hit } from "../../lib/search.ts";
import { createMcpServer, startHttp, targetFromKeyFile, toFetchResult, toSearchResult } from "./server.ts";

// 2026-12-08T15:30:00Z は Asia/Tokyo で 2026-12-09 00:30。
const TS = Date.UTC(2026, 11, 8, 15, 30);

const piHit: Hit = {
  id: "pi_c1_m1", conversation_id: "c1", source: "pi", message_id: "m1", timestamp: TS,
  cwd: "C:\\work", question: "Tailscale って\n普通に SSH の公開鍵認証するのと何が違うの？それとも同じなの？教えてほしいな",
  _formatted: { question: "…普通に SSH の\n公開鍵…", reply: "…入口を絞る…" },
};
const hit = (id: string, conversation_id: string, extra: Partial<Hit> = {}): Hit =>
  ({ id, conversation_id, source: "pi", message_id: id, timestamp: TS, question: id, _formatted: { question: id, reply: "" }, ...extra });

test("pi の結果は題名に日時と発言の先頭 40 字を使い、URL を持たず、metadata に出典の情報を持つ", () => {
  const result = toSearchResult(piHit);
  assert.equal(result.title, "2026-12-09 00:30 Tailscale って 普通に SSH の公開鍵認証するのと何が違うの？それと");
  assert.equal(result.url, undefined);
  assert.equal(result.text, "出典: pi（C:\\work）\nQ: …普通に SSH の 公開鍵…\nA: …入口を絞る…");
  assert.deepEqual(result.metadata, { source: "pi", conversation_id: "c1", message_id: "m1", timestamp: "2026-12-08T15:30:00.000Z", cwd: "C:\\work" });
});

test("chatgpt の結果は会話の題名と会話の URL を持ち、出典にプロジェクトを出す", () => {
  const result = toSearchResult({ id: "chatgpt_c2_m2", conversation_id: "c2", source: "chatgpt", timestamp: TS,
    title: "AI\nコンテキスト管理", project: "g-p-1", _formatted: { question: "Q", reply: "A" } });
  assert.equal(result.title, "2026-12-09 00:30 AI コンテキスト管理");
  assert.equal(result.url, "https://chatgpt.com/c/c2");
  assert.equal(result.text.split("\n")[0], "出典: chatgpt（g-p-1）");
});

test("複数検索の結果は、当たった検索語を text と matched_queries に持つ", () => {
  const result = toSearchResult(piHit, ["a", "b"]);
  assert.deepEqual(result.matched_queries, ["a", "b"]);
  assert.equal(result.text.split("\n")[1], '検索: ["a","b"]');
});

test("題名の 40 字はコードポイントで数え、発言が空なら（題名なし）にする", () => {
  assert.equal(toSearchResult({ ...piHit, question: "😀".repeat(45) }).title, "2026-12-09 00:30 " + "😀".repeat(40));
  assert.equal(toSearchResult({ ...piHit, question: "", timestamp: undefined }).title, "（題名なし）");
});

test("fetch は全文と、元ログの場所を含む出典の情報を返し、無い項目は省く", () => {
  assert.deepEqual(toFetchResult({ id: "pi_c1_m1", conversation_id: "c1", source: "pi", message_id: "m1", timestamp: TS,
    cwd: "C:\\work", question: "質問\n2 行目", reply: "返答", source_path: "C:\\s.jsonl" }), {
    id: "pi_c1_m1",
    title: "2026-12-09 00:30 質問 2 行目",
    text: "Q:\n質問\n2 行目\n\nA:\n返答",
    metadata: { source: "pi", conversation_id: "c1", message_id: "m1", timestamp: "2026-12-08T15:30:00.000Z", cwd: "C:\\work", source_path: "C:\\s.jsonl" },
  });
  const chat = toFetchResult({ id: "chatgpt_c2_m2", conversation_id: "c2", source: "chatgpt", title: "題", question: "Q", reply: "A", source_member: "conversations.json" });
  assert.deepEqual(chat.metadata, { source: "chatgpt", conversation_id: "c2", source_member: "conversations.json" });
  assert.equal(chat.url, "https://chatgpt.com/c/c2");
});

test("鍵ファイルが無い・空なら起動しない", () => {
  assert.throws(() => targetFromKeyFile({}), /MEILISEARCH_API_KEY_FILE/);
  const dir = mkdtempSync(join(tmpdir(), "mcp-test-"));
  writeFileSync(join(dir, "empty"), "\n");
  assert.throws(() => targetFromKeyFile({ MEILISEARCH_API_KEY_FILE: join(dir, "empty") }), /空/);
  writeFileSync(join(dir, "key"), "abc\n");
  assert.deepEqual(targetFromKeyFile({ MEILISEARCH_API_KEY_FILE: join(dir, "key") }),
    { url: "http://meilisearch:7700", index: "conversations", apiKey: "abc" });
});

test("鍵ファイルのパスが指すファイルが無ければ起動しない", () => {
  assert.throws(() => targetFromKeyFile({ MEILISEARCH_API_KEY_FILE: join(tmpdir(), "no-such-key-file-" + process.pid) }), /ENOENT/);
});

// Meilisearch の代わりに、要求を記録して決まった応答を返す偽サーバー（127.0.0.1）を立て、MCP のクライアントからツールを呼ぶ。
// respond が例外を投げたら 500 を返す（要求してはいけない場面の検査に使う）。
type Call = { method: string; path: string; auth: string; body?: any };
async function withServer(respond: (path: string, body: any) => [number, unknown], run: (c: Client, calls: Call[]) => Promise<void>) {
  const calls: Call[] = [];
  const fake = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => text += chunk);
    request.on("end", () => {
      const path = request.url!.replace("/indexes/conversations", "");
      const body = text ? JSON.parse(text) : undefined;
      calls.push({ method: request.method!, path, auth: String(request.headers.authorization), body });
      let reply: [number, unknown];
      try { reply = respond(path, body); } catch { reply = [500, { message: "unexpected request" }]; }
      response.writeHead(reply[0], { "Content-Type": "application/json" }).end(JSON.stringify(reply[1]));
    });
  });
  await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  try {
    await createMcpServer({ url: "http://127.0.0.1:" + (fake.address() as AddressInfo).port, index: "conversations", apiKey: "k" }).connect(a);
    await client.connect(b);
    await run(client, calls);
  } finally {
    await client.close();
    await new Promise((done) => fake.close(done));
  }
}
const meiliStub = (hitsByQuery: Record<string, Hit[]>, docs: Record<string, unknown> = {}) => (path: string, body: any): [number, unknown] => {
  if (path === "/settings/embedders") return [200, { ruri: {} }];
  if (path === "/settings/pagination") return [200, { maxTotalHits: 1000 }];
  if (path.startsWith("/documents/")) {
    const id = decodeURIComponent(path.slice(11).split("?")[0]);
    return id in docs ? [200, docs[id]] : [404, { code: "document_not_found", message: "not found" }];
  }
  return [200, { hits: (hitsByQuery[body.q] ?? []).slice(body.offset, body.offset + body.limit) }];
};
const structured = (r: any) => r.structuredContent as any;

test("ツールは読み取り専用の search と fetch の 2 つだけ", async () => {
  await withServer(() => [500, {}], async (client) => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => [t.name, t.annotations?.readOnlyHint]), [["search", true], ["fetch", true]]);
  });
});

test("search は鍵を付け、埋め込み設定の名前と検索語（前後の空白を除く）を送る", async () => {
  await withServer(meiliStub({ "SSH 鍵": [piHit] }), async (client, calls) => {
    const result = await client.callTool({ name: "search", arguments: { queries: ["  SSH 鍵  "] } });
    assert.equal(result.isError, undefined);
    assert.deepEqual(calls.map((c) => c.method + " " + c.path + " " + c.auth), ["GET /settings/embedders Bearer k", "POST /search Bearer k"]);
    assert.deepEqual([calls[1].body.q, calls[1].body.hybrid.embedder, calls[1].body.limit, calls[1].body.offset], ["SSH 鍵", "ruri", 10, 0]);
    // 見出しに発言の先頭を使うので、question の全文も取る。
    assert.ok(calls[1].body.attributesToRetrieve.includes("question"));
    assert.match(structured(result).results[0].title, /Tailscale って/);
    assert.equal(structured(result).results[0].id, "pi_c1_m1");
  });
});

test("search は期間を日本時間の暦日で絞り、件数と続きを指定できる", async () => {
  const hits = [1, 2, 3, 4, 5].map((n) => hit("h" + n, "c" + n));
  await withServer(meiliStub({ q: hits }), async (client, calls) => {
    const result = await client.callTool({ name: "search", arguments: { queries: ["q"], since: "2026-12-01", until: "2026-12-09", limit: 2, offset: 2 } });
    assert.deepEqual(calls[1].body.filter, ["timestamp >= " + Date.UTC(2026, 10, 30, 15), "timestamp < " + Date.UTC(2026, 11, 9, 15)]);
    assert.deepEqual([calls[1].body.limit, calls[1].body.offset], [4, 0]);
    assert.deepEqual(structured(result).results.map((r: any) => r.id), ["h3", "h4"]);
    const end = await client.callTool({ name: "search", arguments: { queries: ["q"], offset: 5 } });
    assert.deepEqual(structured(end), { results: [], note: "取得できる検索結果はここまで" });
  });
});

test("ページの範囲がコピーだけなら、続きがあることを note で知らせる", async () => {
  const copy = { ...piHit, id: "pi_c9_m1", conversation_id: "c9" };
  await withServer(meiliStub({ q: [piHit, copy] }), async (client) => {
    const result = await client.callTool({ name: "search", arguments: { queries: ["q"], limit: 1, offset: 1 } });
    assert.match(structured(result).note, /重複/);
  });
});

test("会話を古い順に読む: やり取りの ID から会話を引き、その会話だけを時刻順に、ページ送りは Meilisearch に任せる", async () => {
  const turns = [hit("t1", "conv"), hit("t2", "conv"), hit("t3", "conv")];
  await withServer(meiliStub({ "": turns }, { "pi_conv_t2": { conversation_id: "conv" } }), async (client, calls) => {
    const result = await client.callTool({ name: "search", arguments: { queries: [""], conversation: "pi_conv_t2", limit: 2, offset: 1 } });
    assert.equal(calls.some((c) => c.path === "/settings/embedders"), false);
    const search = calls.find((c) => c.path === "/search")!;
    assert.deepEqual([search.body.filter, search.body.sort, search.body.distinct, search.body.limit, search.body.offset],
      [['conversation_id = "conv"'], ["timestamp:asc"], undefined, 2, 1]);
    assert.deepEqual(structured(result).results.map((r: any) => r.id), ["t2", "t3"]);
  });
});

test("会話の ID（UUID）はそのまま使い、空の検索語は会話の指定なしや他の検索語との併用では使えない", async () => {
  const uuid = "01a258a4-553b-72fe-a493-a3ab09498396";
  await withServer(meiliStub({ "": [] }), async (client, calls) => {
    await client.callTool({ name: "search", arguments: { queries: [""], conversation: uuid } });
    assert.deepEqual(calls.map((c) => c.path), ["/search"]);
    assert.deepEqual(calls[0].body.filter, ['conversation_id = "' + uuid + '"']);
    for (const queries of [[""], ["", "x"], [" \u3000\n"], ["", ""]]) {
      const bad = await client.callTool({ name: "search", arguments: { queries, ...(queries.length === 2 && !queries[1] ? { conversation: uuid } : {}) } });
      assert.equal(bad.isError, true);
      assert.match((bad.content as any)[0].text, /空の検索語/);
    }
    assert.equal(calls.length, 1);
  });
});

test("複数の検索語は取れる範囲を全部取ってから統合し、ページを切る", async () => {
  await withServer(meiliStub({ a: [hit("x1", "cx"), hit("y1", "cy")], b: [hit("x2", "cx"), hit("z1", "cz")] }), async (client, calls) => {
    const result = await client.callTool({ name: "search", arguments: { queries: ["a", "b", "a"], limit: 2 } });
    const searches = calls.filter((c) => c.path === "/search");
    assert.deepEqual(searches.map((c) => [c.body.q, c.body.limit, c.body.offset]), [["a", 1000, 0], ["b", 1000, 0]]);
    assert.deepEqual(structured(result).results.map((r: any) => [r.id, r.matched_queries]), [["x1", ["a", "b"]], ["y1", ["a"]]]);
  });
});

test("日付の誤りと、会話の指定に使ったやり取りが無いときは、理由を返す", async () => {
  await withServer(meiliStub({}), async (client) => {
    const date = await client.callTool({ name: "search", arguments: { queries: ["x"], since: "2026-13-01" } });
    assert.match((date.content as any)[0].text, /YYYY-MM-DD/);
    const conv = await client.callTool({ name: "search", arguments: { queries: ["x"], conversation: "pi_none" } });
    assert.equal((conv.content as any)[0].text, "見つかりません: pi_none");
  });
});

test("埋め込み設定が 1 つでなければ search は失敗を返す", async () => {
  await withServer(() => [200, { a: {}, b: {} }], async (client) => {
    const result = await client.callTool({ name: "search", arguments: { queries: ["SSH"] } });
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
    assert.match(calls[0].path, /^\/documents\/x%2Fy\?fields=.*source_path/);
  });
});

test(". や .. の id は Meilisearch に送らない", async () => {
  await withServer(() => { throw new Error("要求してはいけない"); }, async (client, calls) => {
    for (const id of [".", ".."]) {
      const result = await client.callTool({ name: "fetch", arguments: { id } });
      assert.equal((result.content as any)[0].text, "見つかりません: " + id);
      const conv = await client.callTool({ name: "search", arguments: { queries: [""], conversation: id } });
      assert.equal((conv.content as any)[0].text, "見つかりません: " + id);
    }
    assert.deepEqual(calls, []);
  });
});

test("Meilisearch に接続できなければ、その理由を返す", async () => {
  const closed = createServer();
  await new Promise<void>((done) => closed.listen(0, "127.0.0.1", done));
  const url = "http://127.0.0.1:" + (closed.address() as AddressInfo).port;
  await new Promise((done) => closed.close(done));
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  try {
    await createMcpServer({ url, index: "conversations", apiKey: "k" }).connect(a);
    await client.connect(b);
    for (const call of [{ name: "search", arguments: { queries: ["x"] } }, { name: "fetch", arguments: { id: "x" } }]) {
      const result = await client.callTool(call);
      assert.equal(result.isError, true);
      assert.ok(String((result.content as any)[0].text).startsWith("Meilisearch に接続できない (" + url + "): "));
    }
  } finally {
    await client.close();
  }
});

test("空白だけの題名は無いものとして、発言の先頭を使う", () => {
  assert.equal(toFetchResult({ id: "x", conversation_id: "c", source: "chatgpt", title: " \n", question: "本文" }).title, "本文");
});

test("HTTP の入口は POST /mcp だけを受け、不正な要求を受けても止まらない", async () => {
  const http = startHttp({ url: "http://127.0.0.1:1", index: "conversations", apiKey: "k" }, 0);
  await new Promise((resolve) => http.once("listening", resolve));
  const port = (http.address() as AddressInfo).port;
  const base = "http://127.0.0.1:" + port;
  try {
    assert.equal((await fetch(base + "/")).status, 404);
    assert.equal((await fetch(base + "/mcp")).status, 405);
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

test("検索語を省略すると、会話なしは全会話を新しい順、会話ありはその会話を古い順に返す", async () => {
  await withServer(meiliStub({ "": [piHit] }), async (client, calls) => {
    const all = await client.callTool({ name: "search", arguments: {} });
    assert.equal(all.isError, undefined);
    assert.deepEqual(calls.map((c) => c.path), ["/search"]);
    assert.equal(calls[0].body.q, "");
    assert.equal(calls[0].body.hybrid, undefined);
    assert.deepEqual(calls[0].body.sort, ["timestamp:desc"]);
    assert.equal(structured(all).results[0].id, "pi_c1_m1");
  });
  const uuid = "01a258a4-553b-72fe-a493-a3ab09498396";
  await withServer(meiliStub({ "": [] }), async (client, calls) => {
    await client.callTool({ name: "search", arguments: { conversation: uuid } });
    assert.deepEqual(calls[0].body.filter, ['conversation_id = "' + uuid + '"']);
    assert.deepEqual(calls[0].body.sort, ["timestamp:asc"]);
  });
});

test("sort は検索語ありでも指定を受け付け、relevance では日時順にしない", async () => {
  await withServer(meiliStub({ SSH: [piHit] }), async (client, calls) => {
    const result = await client.callTool({ name: "search", arguments: { queries: ["SSH"], sort: "relevance" } });
    assert.equal(result.isError, undefined);
    const search = calls.find((c) => c.path === "/search")!;
    assert.ok(search.body.hybrid);
    assert.equal(search.body.sort, undefined);
  });
  await withServer(meiliStub({ SSH: [piHit] }), async (client) => {
    const bad = await client.callTool({ name: "search", arguments: { queries: ["SSH"], sort: "random" } }).catch((e: unknown) => e);
    assert.ok(bad instanceof Error || (bad as any).isError === true);
  });
});

test("fetch は context・before・after を指定したときだけ before と after を付ける", async () => {
  const at = (i: number) => TS + i * 60000;
  const turns = [0, 1, 2].map((i) => hit("t" + i, "conv", { timestamp: at(i) }));
  const doc = { id: "t1", conversation_id: "conv", source: "pi", message_id: "t1", timestamp: at(1), question: "Q1", reply: "A1" };
  const stub = meiliStub({}, { t1: doc });
  await withServer((path, body) => {
    if (path !== "/search") return stub(path, body);
    const prev = body.sort[0] === "timestamp:desc";
    assert.deepEqual(body.filter, ['conversation_id = "conv"', (prev ? "timestamp <= " : "timestamp >= ") + at(1)]);
    return [200, { hits: prev ? [turns[1], turns[0]] : turns.slice(1) }];
  }, async (client) => {
    const plain = await client.callTool({ name: "fetch", arguments: { id: "t1" } });
    assert.equal("before" in structured(plain), false);
    assert.equal("after" in structured(plain), false);

    const around = await client.callTool({ name: "fetch", arguments: { id: "t1", context: 1 } });
    assert.equal(around.isError, undefined);
    assert.deepEqual(structured(around).before.map((r: any) => r.id), ["t0"]);
    assert.deepEqual(structured(around).after.map((r: any) => r.id), ["t2"]);
    assert.equal(structured(around).text, "Q:\nQ1\n\nA:\nA1");

    const onlyBefore = await client.callTool({ name: "fetch", arguments: { id: "t1", before: 1 } });
    assert.deepEqual(structured(onlyBefore).before.map((r: any) => r.id), ["t0"]);
    assert.deepEqual(structured(onlyBefore).after, []);

    const zero = await client.callTool({ name: "fetch", arguments: { id: "t1", after: 0 } });
    assert.deepEqual(structured(zero).before, []);
    assert.deepEqual(structured(zero).after, []);
  });
});

test("fetch で context と before・after を併用すると、理由を返す", async () => {
  const doc = { id: "t1", conversation_id: "conv", source: "pi", message_id: "t1", timestamp: TS, question: "Q1", reply: "A1" };
  await withServer(meiliStub({ "": [] }, { t1: doc }), async (client) => {
    const result = await client.callTool({ name: "fetch", arguments: { id: "t1", context: 1, before: 1 } });
    assert.equal(result.isError, true);
  });
});
