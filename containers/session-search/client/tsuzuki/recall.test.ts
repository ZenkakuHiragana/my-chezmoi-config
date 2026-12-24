import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { candidates, type Clue, type Lookup } from "./candidates.ts";
import { history, sourceId, TRACE, type Entry } from "./history.ts";
import { choices, recall } from "./recall.ts";

const past = "11111111-1111-1111-1111-111111111111";
const live = "22222222-2222-2222-2222-222222222222";
const other = "33333333-3333-3333-3333-333333333333";
const id = sourceId(past, "q");
const signal = new AbortController().signal;
const clue: Clue = { id, date: "", question: "昔の問い", reply: "別の枝が混じった抜粋" };

function msg(id: string, parentId: string | null, role: string, content: unknown): Entry {
  return { type: "message", id, parentId, message: { role, content } };
}

function write(folder: string, session: string, cwd: string, entries: Entry[]) {
  const lines = [{ type: "session", id: session, cwd }, ...entries].map(e => JSON.stringify(e));
  writeFileSync(join(folder, "date_" + session + ".jsonl"), lines.join("\n") + '\n{"id":');
}

test("選んだ資料は抜粋でなく同じ枝の原文・追記・訂正。U+2029 も書きかけの行も扱う", async t => {
  const dir = mkdtempSync(join(tmpdir(), "tsu-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  write(dir, past, "/work", [
    msg("u", null, "user", "追記前の未回答"),
    msg("q", "u", "user", "昔の問い"),
    msg("a", "q", "assistant", "捨てた枝"),
    msg("b", "q", "assistant", [{ type: "thinking", thinking: "思考" }, { type: "text", text: "一\u2029二\u2028三" }]),
    msg("tool", "b", "toolResult", "非公開"),
    msg("u2", "tool", "user", "それは撤回"),
    msg("a2", "u2", "assistant", "撤回後の返答"),
  ]);
  const log = history(dir, "/work", live, [], signal);
  const searches: string[] = [];
  const find: Lookup = async query => { searches.push(query); return [clue]; };
  const prompts: string[] = [];
  const result = await recall("問い", "話題", log, find, async (_, data) => {
    prompts.push(data);
    return prompts.length === 1 ? "提案\n理由\n三\n四" : '[{"n":1,"check":"採用したか"}]';
  }, signal);
  assert.equal(prompts.length, 2);
  assert.ok(searches.includes("理由") && !searches.includes("四"));
  assert.deepEqual(result.candidates, [id, sourceId(past, "u2")]);
  assert.match(prompts[1], /それは撤回/);
  assert.deepEqual(result.selected, [id]);
  assert.deepEqual(result.shown, [id, sourceId(past, "u2"), sourceId(past, "u")]);
  assert.match(result.content, /一\u2029二\u2028三/);
  assert.match(result.content, /追記前の未回答/);
  assert.match(result.content, /複数の枝/);
  assert.match(result.content, /それは撤回/);
  assert.match(result.content, /撤回後の返答/);
  assert.doesNotMatch(result.content, /捨てた枝|思考|非公開|混じった/);
  assert.equal(await history(dir, "/other", live, [], signal).open(id), undefined);
});

test("選別用の見出しにない中盤の反証を主担当へ渡す。長さの上限と省略も記録する", async () => {
  const entries = [msg("x", null, "user", "過去の相談"),
    msg("a", "x", "assistant", "甲".repeat(3300) + "この前提は撤回" + "乙".repeat(5700)),
    msg("z", "a", "user", "続き"), msg("b", "z", "assistant", "丙".repeat(30000))];
  const log = history("", "/w", live, entries, signal);
  const result = await recall("今", "今", log, async () => [], async () => '[{"n":1,"check":"前提"}]', signal);
  assert.match(result.content, /この前提は撤回/);
  assert.deepEqual(result.shortened, [sourceId(live, "z")]);
  assert.ok(result.content.length < 14000);
});

test("以前の提示先を一段だけ拾う。現在の会話はメモリ上の親鎖だけ", async t => {
  const dir = mkdtempSync(join(tmpdir(), "tsu-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const link = sourceId(other, "s");
  const trace = (parentId: string, owner: string, ref: string): Entry =>
    ({ id: "m", type: "custom", customType: TRACE, parentId, data: { for: owner, shown: [ref] } });
  write(dir, past, "/w", [msg("q", null, "user", "記録"), trace("q", id, link)]);
  write(dir, other, "/w", [msg("s", null, "user", "参照先"), trace("s", link, sourceId(past, "bad"))]);
  write(dir, live, "/w", [msg("x", null, "user", "別の枝")]);
  const log = history(dir, "/w", live, [msg("y", null, "user", "今の枝")], signal);
  const pool = candidates(async () => [clue], log, signal);
  await pool.start("相談", "相談");
  assert.equal(await log.open(sourceId(live, "x")), undefined);
  assert.deepEqual(pool.snapshot().map(r => r.question), ["昔の問い", "今の枝", "参照先"]);
  assert.deepEqual([...pool.gaps], []);
});

test("選別は範囲内の番号と疑問だけを許可し、重複と件数を制限する", () => {
  const raw = JSON.stringify([1, 1, 2, 3, 4].map(n => ({ n, check: "違い" })));
  assert.deepEqual([...choices(raw, 4).keys()], [1, 2, 3]);
  assert.throws(() => choices('[{"n":0,"check":"?"}]', 4));
  assert.throws(() => choices('[{"n":1,"id":"外部のファイル"}]', 4));
  assert.throws(() => choices("説明だけ", 4));
});

test("サービス停止、空の選別、原典の欠落は区別し、抜粋に格下げして通さない", async () => {
  const log = history("not-here", "/w", live, [], signal);
  const missing = await recall("a", "a", log, async () => { throw Error(); },
    async () => assert.fail("モデル呼び出し不要"), signal);
  assert.deepEqual(missing.gaps, ["検索失敗"]);
  for (const [answer, problem] of [["[]", "選別該当なし"], ["!", "選別失敗"],
    ['[{"n":1,"check":"?"}]', "原典を取得できず"]]) {
    const out = await recall("a", "a", log, async () => [clue], async () => answer, signal);
    assert.deepEqual(out.gaps, [problem]);
    assert.doesNotMatch(out.content, /混じった/);
    assert.equal(out.shown.length, 0);
  }
});
