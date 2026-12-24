import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import tsuzuki from "./index.ts";
import { sourceId } from "./history.ts";

const current = "12345678-0000-0000-0000-000000000001";
const past = "12345678-0000-0000-0000-000000000002";
const cwd = 'C:\\My "project"';
const hit = { id: sourceId(past, "q"), source: "pi", message_id: "q", cwd,
  conversation_id: past, _formatted: { question: "昔の問い", reply: "抜粋" } };

test("通常会話には介入せず、起動後は質問ごとに一度だけ照合し、解除は実行中にも効く", async t => {
  const dir = mkdtempSync(join(tmpdir(), "tsu-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "day_" + past + ".jsonl"), [
    { type: "session", id: past, cwd },
    { type: "message", id: "q", parentId: null, message: { role: "user", content: "原典" } },
  ].map(e => JSON.stringify(e)).join("\n"));
  const requests: { filter: string[]; limit: number }[] = [];
  const server = createServer(async (req, res) => {
    if (req.method === "GET") { res.end('{"embed":{}}'); return; }
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    res.end(JSON.stringify({ hits: [{ ...hit, cwd: "elsewhere", _formatted: { question: "別プロジェクト" } }, hit] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const old = { ...process.env };
  t.after(() => { server.close(); process.env = old; });
  process.env.MEILISEARCH_URL = "http://127.0.0.1:" + (server.address() as { port: number }).port;
  delete process.env.MEILISEARCH_API_KEY;

  const sent: string[] = [];
  const traces: { for: string; shown: string[] }[] = [];
  const prompts: string[] = [];
  let charges = 0;
  let command!: (args: string, ctx: unknown) => Promise<void>;
  type Hook = (event: unknown, ctx: unknown) => Promise<{ messages: { content: string }[] } | undefined>;
  const events: Record<string, Hook> = {};
  tsuzuki({
    on(name: string, hook: Hook) { events[name] = hook; },
    registerCommand(name: string, def: { handler: typeof command }) { assert.equal(name, "tsuzuki"); command = def.handler; },
    appendEntry(_: string, trace: typeof traces[number]) { traces.push(trace); },
    appendUsage() { charges++; },
    sendUserMessage(text: string) { sent.push(text); },
  } as unknown as ExtensionAPI);

  const user = (timestamp: number) => ({ role: "user", timestamp, content: "質問" });
  const branch = [{ id: "first", type: "message", message: user(1) }];
  const ctx = {
    cwd, isIdle: () => true, hasPendingMessages: () => false,
    sessionManager: { getSessionId: () => current, getSessionDir: () => dir, getBranch: () => branch },
    model: {}, modelRegistry: {
      streamSimple(_: unknown, { messages }: { messages: { content: string }[] }) {
        prompts.push(messages[0].content);
        const content = prompts.length % 2 ? "回答案" : '[{"n":1,"check":"何が違う？"}]';
        return { result: async () => ({ stopReason: "stop", usage: { totalTokens: 10 }, content }) };
      },
    },
  };
  const event = { messages: [user(1)] };
  assert.equal(await events.context(event, ctx), undefined);
  await command("質問", ctx);
  assert.deepEqual(sent, ["質問"]);
  const reply = await events.context(event, ctx);
  assert.match(reply!.messages[0].content, /原典/);
  assert.equal(event.messages.length, 1);
  assert.deepEqual(traces[0].shown, [hit.id]);
  assert.equal(traces[0].for, sourceId(current, "first"));
  const calls = requests.length;
  await events.context({ messages: [user(1), { role: "toolResult" }] }, ctx);
  assert.equal(requests.length, calls);
  assert.equal(charges, 2);
  assert.doesNotMatch(prompts.join(""), /別プロジェクト/);
  for (const request of requests) {
    assert.ok(request.filter.includes("cwd = " + JSON.stringify(cwd)));
    assert.ok(request.filter.includes('source = "pi"'));
    assert.ok(request.filter.includes("conversation_id != " + JSON.stringify(current)));
    assert.ok(request.limit <= 8);
  }

  branch.push({ id: "next", type: "message", message: user(2) });
  await events.context({ messages: [user(1), user(2)] }, ctx);
  assert.equal(traces[1].for, sourceId(current, "next"));
  assert.equal(charges, 4);
  branch.push({ id: "third", type: "message", message: user(3) });
  const pending = events.context({ messages: [user(3)] }, ctx);
  await command("off", ctx);
  assert.equal(await pending, undefined);
  assert.equal(await events.context(event, ctx), undefined);
  assert.equal(traces.length, 2);
  await command("新しい話", ctx);
  await events.session_tree({}, ctx);
  assert.equal(await events.context(event, ctx), undefined);
});
