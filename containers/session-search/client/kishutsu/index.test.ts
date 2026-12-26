import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import kishutsu from "./index.ts";

const past = { id: "pi_old_q", conversation_id: "old", source: "pi", message_id: "q", timestamp: 1000, question: "前の相談", reply: "その案はもう試して、効果がなかったので取り下げたよ。" };
const long = "新しい案がある。".repeat(100);

async function setup(t: { after(fn: () => void): void }, quote: string, answer = long) {
  const server = createServer(async (req, res) => {
    if (req.method === "GET") { res.end(JSON.stringify(req.url!.includes("/documents/") ? past : { embed: {} })); return; }
    for await (const _ of req);
    res.end(JSON.stringify({ hits: [past, { ...past, id: "pi_now_x", conversation_id: "now" }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const old = process.env.MEILISEARCH_URL;
  process.env.MEILISEARCH_URL = "http://127.0.0.1:" + (server.address() as { port: number }).port;
  t.after(() => { server.close(); if (old === undefined) delete process.env.MEILISEARCH_URL; else process.env.MEILISEARCH_URL = old; });

  const branch: any[] = [
    { type: "message", id: "u", timestamp: new Date(5000).toISOString(), message: { role: "user", content: "どうする？" } },
    { type: "message", id: "a", timestamp: new Date(6000).toISOString(), message: { role: "assistant", content: [{ type: "text", text: answer }] } }];
  const seen: any[] = [];
  const sent: any[] = [];
  const states: string[] = [];
  const hooks: Record<string, (event: any, ctx: any) => void> = {};
  let command!: (args: string, ctx: any) => Promise<void>;
  kishutsu({ on: (name: string, hook: any) => { hooks[name] = hook; }, registerCommand: (_: string, def: any) => { command = def.handler; },
    appendUsage() {}, sendMessage: (message: any, options: any) => sent.push({ message, options }) } as unknown as ExtensionAPI);
  const usage = { totalTokens: 1 };
  const ctx = { hasUI: true, isIdle: () => true, ui: { setStatus: (_: string, text?: string) => states.push(text ?? ""), notify: (text: string) => states.push(text) },
    sessionManager: { getBranch: () => branch, getSessionId: () => "now" },
    modelRegistry: { find: () => ({}), streamSimple: (_: unknown, context: any) => {
      seen.push(context.messages.slice());
      const first = context.messages.length === 1;
      return { result: async () => ({ usage, stopReason: first ? "toolUse" : "stop", content: first
        ? [{ type: "toolCall", id: "1", name: "search", arguments: { queries: ["取り下げた案"] } }]
        : [{ type: "text", text: JSON.stringify([{ claim: "ある案", id: past.id, quote, then: "取り下げ", difference: "なし" }]) }] }) };
    } } };
  await command("on", ctx);
  const done = async () => { for (let i = 0; i < 200 && !/件|なし|できず/.test(states.at(-1) ?? ""); i++) await new Promise(ok => setTimeout(ok, 10)); };
  return { hooks, command, ctx, branch, sent, states, seen, done };
}

test("長い回答の後に裏で調べ、原文にある引用だけを知らせて続きを求める", async t => {
  const s = await setup(t, "その案はもう試して、効果がなかったので取り下げた");
  s.hooks.agent_settled({}, s.ctx);
  assert.equal(s.sent.length, 0);
  await s.done();
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0].message.content, /取り下げ/);
  assert.equal(s.sent[0].options.triggerTurn, true);
  const result = s.seen[1].at(-1).content[0].text;
  assert.match(result, /pi_old_q/);
  assert.doesNotMatch(result, /pi_now_x/, "今の会話は過去に数えない");
  s.hooks.agent_settled({}, s.ctx);
  assert.equal(s.seen.length, 2, "同じ回答は二度調べない");
});

test("原文にない引用は知らせない", async t => {
  const s = await setup(t, "この文は過去の記録のどこにも書かれていない");
  s.hooks.agent_settled({}, s.ctx);
  await s.done();
  assert.deepEqual([s.sent.length, s.states.at(-1)], [0, "既出: なし"]);
});

test("始めはオフで、オンでも短い回答・画面のない実行・中断では自動で調べない", async t => {
  const short = await setup(t, "", "できたよ");
  short.hooks.agent_settled({}, short.ctx);
  assert.equal(short.seen.length, 0);
  const s = await setup(t, "");
  s.hooks.agent_settled({}, { ...s.ctx, hasUI: false });
  s.hooks.agent_settled({ aborted: true }, s.ctx);
  await s.command("off", s.ctx);
  s.hooks.agent_settled({}, s.ctx);
  assert.equal(s.seen.length, 0);
});

test("調査中にセッションが変わったら知らせない", async t => {
  const s = await setup(t, "その案はもう試して、効果がなかったので取り下げた");
  s.hooks.agent_settled({}, s.ctx);
  s.hooks.session_tree({}, s.ctx);
  await new Promise(ok => setTimeout(ok, 200));
  assert.equal(s.sent.length, 0);
});

test("コマンドは短い回答でも直前の回答を調べる", async t => {
  const s = await setup(t, "その案はもう試して、効果がなかったので取り下げた", "例の案でいこう");
  await s.command("", s.ctx);
  await s.done();
  assert.equal(s.sent.length, 1);
});

test("次の回答が先に終わっても打ち切らず両方調べ、知らせへの返答は調べない", async t => {
  const s = await setup(t, "その案はもう試して、効果がなかったので取り下げた");
  s.hooks.agent_settled({}, s.ctx);
  s.branch.push({ type: "message", id: "u2", timestamp: new Date(7000).toISOString(), message: { role: "user", content: "次は？" } },
    { type: "message", id: "a2", timestamp: new Date(8000).toISOString(), message: { role: "assistant", content: [{ type: "text", text: "別の話。" + long }] } });
  s.hooks.agent_settled({}, s.ctx);
  for (let i = 0; i < 200 && s.sent.length < 2; i++) await new Promise(ok => setTimeout(ok, 10));
  assert.equal(s.sent.length, 2);
  assert.match(s.sent[0].message.content, /「新しい案/);
  assert.match(s.sent[1].message.content, /「別の話/);
  assert.match(s.seen[2][0].content, /どうする？/, "直前のやり取りも渡す");
  s.branch.push({ type: "custom_message", customType: "kishutsu", id: "n", timestamp: "" },
    { type: "message", id: "a3", timestamp: new Date(9000).toISOString(), message: { role: "assistant", content: [{ type: "text", text: long }] } });
  s.hooks.agent_settled({}, s.ctx);
  await new Promise(ok => setTimeout(ok, 50));
  assert.equal(s.seen.length, 4);
});
