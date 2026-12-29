// PI_SCRATCHPAD を指定し node --test dot_pi/agent/extensions/pi-unsend.test.ts
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import unsend from "./pi-unsend.ts";

const install = join(homedir(), ".pi/agent/install");
const version = readFileSync(join(install, "current-version"), "utf8").trim();
const core = join(install, "releases", version, "node_modules/@earendil-works/pi-coding-agent/dist/core");
const { SessionManager } = await import(pathToFileURL(join(core, "session-manager.js")).href);
const { AgentSessionRuntime } = await import(pathToFileURL(join(core, "agent-session-runtime.js")).href);
const text = "machigaeta\n日本語";
const prompt = { role: "user", content: [{ type: "text", text }], timestamp: 1 };
const abort = { role: "assistant", content: [], stopReason: "aborted", timestamp: 2 };

function setup(t: TestContext) {
  const cwd = mkdtempSync(join(process.env.PI_SCRATCHPAD!, "unsend-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const sm = SessionManager.create(cwd, cwd);
  const file = sm.getSessionFile();
  let handler: any;
  unsend({ registerCommand(name: string, cmd: any) {
    assert.equal(name, "unsend");
    handler = cmd.handler;
  }} as any);
  const ui = { getEditorText: () => "", notify() {} };
  const ctx = {
    hasUI: true, ui, sessionManager: sm, isIdle: () => true, hasPendingMessages: () => false,
    switchSession: async () => { throw Error("unexpected switch"); },
  };
  return { sm, file, read: () => readFileSync(file), run: (opts = {}) => handler("", { ...ctx, ...opts }) };
}

test("same session, original bytes, fresh editor and next parent", async t => {
  const { sm, file, read, run } = setup(t);
  const id = sm.appendMessage({ ...prompt, content: "前の会話" });
  const before = read();
  sm.appendMessage(prompt);
  sm.appendMessage(abort);
  let editor = "";
  const services = { cwd: sm.getCwd() };
  const old = { sessionManager: sm, sessionFile: file, abort() {}, dispose() {},
    extensionRunner: { hasHandlers: () => false } };
  const runtime = new AgentSessionRuntime(old, services, async ({ sessionManager }: any) => ({
    services, session: { sessionManager, createReplacedSessionContext: () => ({
      ui: { setEditorText(value: string) { editor = value; } },
    }) },
  }));
  await run({ switchSession: runtime.switchSession.bind(runtime) });
  assert.equal(editor, text);
  assert.deepEqual(read(), before);
  const next = runtime.session.sessionManager;
  assert.equal(next.getSessionId(), sm.getSessionId());
  next.appendMessage(prompt);
  assert.equal(next.getLeafEntry().parentId, id);
});

for (const [name, reply] of Object.entries({
  completed: { ...abort, stopReason: "stop" },
  partial: { ...abort, content: [{ type: "text", text: "reply" }] },
  thinking: { ...abort, content: [{ type: "thinking", thinking: "..." }] },
  tool: { ...abort, content: [{ type: "toolCall" }] },
})) test("reject " + name, async t => {
  const { sm, read, run } = setup(t);
  sm.appendMessage(prompt);
  sm.appendMessage(reply);
  const before = read();
  await run();
  assert.deepEqual(read(), before);
});

test("reject queued, busy, draft, inactive branch and changed file", async t => {
  const { sm, file, read, run } = setup(t);
  const id = sm.appendMessage(prompt);
  const end = sm.appendMessage(abort);
  const before = read();
  await run({ isIdle: () => false });
  await run({ hasPendingMessages: () => true });
  await run({ ui: { getEditorText: () => "draft", notify() {} } });
  sm.branch(id);
  await run();
  assert.deepEqual(read(), before);
  sm.branch(end);
  appendFileSync(file, "extra");
  const changed = read();
  await assert.rejects(run(), /一致/);
  assert.deepEqual(read(), changed);
});

test("cancel or fail before replacement restores even the first turn", async t => {
  const { sm, read, run } = setup(t);
  sm.appendMessage(prompt);
  sm.appendMessage(abort);
  const before = read();
  await run({ switchSession: async () => ({ cancelled: true }) });
  assert.deepEqual(read(), before);
  await assert.rejects(run(), /unexpected switch/);
  assert.deepEqual(read(), before);
});

test("reject attachments and a turn after a different branch", async t => {
  const { sm, read, run } = setup(t);
  const root = sm.appendMessage({ ...prompt, content: [...prompt.content, { type: "image" }] });
  sm.appendMessage(abort);
  const before = read();
  await run();
  assert.deepEqual(read(), before);
  sm.branch(root);
  sm.appendMessage(prompt);
  sm.appendMessage(abort);
  const branched = read();
  await run();
  assert.deepEqual(read(), branched);
});

test("never overwrite a concurrent append on cancellation", async t => {
  const { sm, file, read, run } = setup(t);
  sm.appendMessage(prompt);
  sm.appendMessage(abort);
  let changed;
  await assert.rejects(run({ switchSession: async () => {
    appendFileSync(file, "concurrent");
    changed = read();
    return { cancelled: true };
  }}), /一致/);
  assert.deepEqual(read(), changed);
});
