// node --test cli.test.ts
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, beforeEach, describe, it } from "node:test";
import { batches, sessionsRoot } from "./cli.ts";
import { accepted, FakeMeilisearch, statuses } from "../lib/tests/fake-meilisearch.ts";

function writeSession(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, [{ type: "session", id: "s" }, { type: "message", id: "u", parentId: null, message: { role: "user", content: "q" } },
    { type: "message", id: "a", parentId: "u", message: { role: "assistant", content: "r" } }].map((e) => JSON.stringify(e) + "\n").join(""));
}

describe("cli", () => {
  const fake = new FakeMeilisearch();
  before(() => fake.start());
  after(() => fake.server.close());
  beforeEach(() => { fake.requests = []; fake.replies = []; });

  it("reads PI_CODING_AGENT_DIR like Pi", () => {
    assert.equal(sessionsRoot({}), join(homedir(), ".pi", "agent", "sessions"));
    assert.equal(sessionsRoot({ PI_CODING_AGENT_DIR: "~/other" }), join(homedir(), "other", "sessions"));
    if (process.platform === "win32") {
      assert.equal(sessionsRoot({ PI_CODING_AGENT_DIR: "/c/Users/x/agent" }, true), "C:\\Users\\x\\agent\\sessions");
      assert.equal(sessionsRoot({ PI_CODING_AGENT_DIR: "file:///D:/agent" }, true), "D:\\agent\\sessions");
    }
  });

  it("runs with default discovery and arbitrary explicit file", async (context) => {
    const work = join(tmpdir(), "pi"); mkdirSync(work, { recursive: true });
    const dir = mkdtempSync(join(work, "session-index-cli-"));
    context.after(() => rmSync(dir, { recursive: true, force: true }));
    const normal = join(dir, "sessions", "work", "s.jsonl"), other = join(dir, "elsewhere", "x.jsonl");
    writeSession(normal); writeSession(other);
    assert.equal([...batches([other], join(dir, "missing"))][0].kind, "documents");
    const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
    const command = (args: string[]) => new Promise<{code: number | null; out: string}>((done) => {
      const child = spawn(process.execPath, [cli, ...args], { env: { ...process.env, PI_CODING_AGENT_DIR: dir, MEILISEARCH_URL: fake.target.url } });
      let out = ""; child.stdout.on("data", (chunk) => out += chunk); child.on("close", (code) => done({ code, out }));
    });
    for (const args of [[], [other]]) {
      fake.replies.push(accepted(1), [200, { status: "succeeded" }], statuses({ uid: 1, status: "succeeded" }));
      const result = await command(args);
      assert.equal(result.code, 0); assert.equal(JSON.parse(result.out.trim().split("\n").at(-1)!).documents, 1);
    }
    assert.equal(fake.requests.filter((r) => r.method === "POST").length, 2);
  });
});
