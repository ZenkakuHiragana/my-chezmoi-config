// node --test hook.test.ts
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, beforeEach, describe, it } from "node:test";
import { conversationIdOf, send } from "./hook.ts";
import { planner, tempRoot, userInput, writeAgyData } from "./tests/fixture.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = tempRoot("agy-hook-");
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** 文書の追加を受け付け、タスクの状態を taskStatus で答える偽の Meilisearch。 */
class FakeMeilisearch {
  posts: { url: string; documents: Record<string, unknown>[] }[] = [];
  taskStatus = "succeeded";
  /** succeeded と答えたタスクの照会の回数。切り離した子が待ちを終えたかを見る。 */
  succeededAnswers = 0;
  server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => text += chunk);
    request.on("end", () => {
      const post = request.method === "POST";
      if (post) this.posts.push({ url: request.url!, documents: JSON.parse(text) });
      if (!post && this.taskStatus === "succeeded") this.succeededAnswers++;
      const reply = post ? { taskUid: this.posts.length }
        : { status: this.taskStatus, ...(this.taskStatus === "failed" ? { error: { message: "embedding failed (fake)" } } : {}) };
      response.writeHead(post ? 202 : 200, { "Content-Type": "application/json" }).end(JSON.stringify(reply));
    });
  });
  url = "";
  async start() {
    await new Promise<void>((done) => this.server.listen(0, "127.0.0.1", done));
    this.url = "http://127.0.0.1:" + (this.server.address() as { port: number }).port;
  }
}

function runHook(args: string[], input: string, env: NodeJS.ProcessEnv = process.env, script = join(here, "hook.ts")) {
  const child = spawn(process.execPath, [script, ...args], { env, stdio: ["pipe", "pipe", "pipe"] });
  let out = "", err = "";
  child.stdout.on("data", (chunk) => out += chunk);
  child.stderr.on("data", (chunk) => err += chunk);
  child.stdin.end(input);
  return new Promise<{ code: number | null; out: string; err: string }>((done) => child.on("close", (code) => done({ code, out, err })));
}

describe("conversationIdOf", () => {
  it("takes conversationId from the hook input", () => {
    assert.equal(conversationIdOf(JSON.stringify({ conversationId: "c1", hookEventName: "Stop" })), "c1");
  });
  it("rejects input without a usable conversationId", () => {
    for (const input of ["{bad", "{}", JSON.stringify({ conversationId: "" }), JSON.stringify({ conversationId: 1 }), "null"]) {
      assert.throws(() => conversationIdOf(input), /^Error: フックの入力/, input);
    }
  });
});

describe("the hook process", () => {
  it("fails with a reason on stderr when the input is unusable or arguments are wrong", async () => {
    for (const [args, input] of [[[], "{bad"], [[], "{}"], [["--x"], ""], [["--send"], ""]] as [string[], string][]) {
      const result = await runHook(args, input);
      assert.equal(result.code, 1, args.join(" ") + " " + input);
      assert.equal(result.out, "");
      assert.notEqual(result.err.trim(), "");
    }
  });
});

describe("send and the hook", () => {
  const fake = new FakeMeilisearch();
  const home = join(root, "home");
  const dataDir = join(home, ".gemini", "antigravity-cli");
  writeAgyData(dataDir, [
    { id: "main", title: "題名", steps: [userInput(0, "q"), planner(1, "r")] },
    { id: "sub", parent: "main", steps: [userInput(0, "q"), planner(1, "r")] },
    { id: "tools-only", steps: [userInput(0, "q"), planner(1)] },
  ]);
  const target = () => ({ url: fake.url, index: "conversations" });
  before(() => fake.start());
  after(() => fake.server.close());
  beforeEach(() => { fake.posts = []; fake.taskStatus = "succeeded"; });

  it("sends the conversation and logs nothing on success", async () => {
    const log = join(root, "ok.log");
    assert.equal(await send("main", dataDir, target(), log), 0);
    assert.deepEqual(fake.posts.map((post) => post.documents.map((d) => d.id)), [["agy_main_0"]]);
    assert.equal(existsSync(log), false);
  });

  it("sends nothing and logs nothing for a conversation without answers to index", async () => {
    const log = join(root, "tools-only.log");
    assert.equal(await send("tools-only", dataDir, target(), log), 0);
    assert.equal(fake.posts.length, 0);
    assert.equal(existsSync(log), false);
  });

  it("labels a failure to read the conversation list with the list, not the conversation", async () => {
    const log = join(root, "no-list.log");
    assert.equal(await send("main", join(root, "nowhere"), target(), log), 1);
    assert.match(readFileSync(log, "utf8"), new RegExp("Z failed " + join(root, "nowhere", "conversation_summaries.db").replaceAll("\\", "\\\\") + ": "));
  });

  it("sends nothing and logs nothing for a subagent conversation", async () => {
    const log = join(root, "sub.log");
    assert.equal(await send("sub", dataDir, target(), log), 0);
    assert.equal(fake.posts.length, 0);
    assert.equal(existsSync(log), false);
  });

  it("logs an id the conversation list does not have", async () => {
    const log = join(root, "unknown.log");
    assert.equal(await send("nope", dataDir, target(), log), 1);
    assert.match(readFileSync(log, "utf8"), /Z failed nope: 会話一覧に無い\n$/);
  });

  it("appends timestamped failure lines when Meilisearch cannot be reached or the task fails", async () => {
    const log = join(root, "fail.log");
    assert.equal(await send("main", dataDir, { url: "http://127.0.0.1:1", index: "conversations" }, log), 1);
    fake.taskStatus = "failed";
    assert.equal(await send("main", dataDir, target(), log), 1);
    const lines = readFileSync(log, "utf8").split("\n");
    assert.match(lines[0], /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z failed main: Meilisearch に接続できない/);
    assert.match(lines[1], /^\S+Z failed main task=1: embedding failed \(fake\)$/);
  });

  it("stops waiting without logging when the task is still processing after the wait limit", { timeout: 10_000 }, async () => {
    const log = join(root, "slow.log");
    fake.taskStatus = "processing";
    const started = Date.now();
    assert.equal(await send("main", dataDir, target(), log, 300), 0);
    assert.ok(Date.now() - started < 3000);
    assert.equal(fake.posts.length, 1);
    assert.equal(existsSync(log), false);
  });

  it("returns {} from the hook without waiting for Meilisearch, and sends in a detached process", async () => {
    const env = { ...process.env, USERPROFILE: home, HOME: home, MEILISEARCH_URL: fake.url, MEILISEARCH_INDEX: "agy-test" };
    delete env.MEILISEARCH_API_KEY;
    fake.taskStatus = "processing"; // 処理が終わらない間もフックは戻る
    try {
      const started = Date.now();
      const result = await runHook([], JSON.stringify({ conversationId: "main", hookEventName: "Stop" }), env);
      assert.deepEqual([result.code, result.out], [0, "{}"]);
      assert.ok(Date.now() - started < 2000);
      for (let i = 0; i < 100 && fake.posts.length === 0; i++) await new Promise((done) => setTimeout(done, 100));
      assert.equal(fake.posts.length, 1);
      assert.equal(fake.posts[0].url, "/indexes/agy-test/documents?primaryKey=id");
      assert.deepEqual(fake.posts[0].documents.map((d) => [d.id, d.title, d.question, d.reply]), [["agy_main_0", "題名", "q", "r"]]);
    } finally {
      // 裏の送信を終わらせ、子が待ちを終えるまで待つ（後始末と子のログの書き込みが競合しないように）
      const before = fake.succeededAnswers;
      fake.taskStatus = "succeeded";
      for (let i = 0; i < 50 && fake.succeededAnswers === before; i++) await new Promise((done) => setTimeout(done, 100));
      await new Promise((done) => setTimeout(done, 200));
    }
  });
});
