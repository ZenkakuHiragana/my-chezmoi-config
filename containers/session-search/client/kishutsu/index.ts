// 過去に済んだ話を新しい成果のように出した回答を、裏で見つけて撤回させる Pi 拡張。
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { targetFromEnv } from "../lib/meilisearch.ts";
import { textOf } from "../pi/documents.ts";
import { inspect, type Finding, type Subject } from "./inspect.ts";
import { stepper } from "./model.ts";

const KEY = "kishutsu";
const TIMEOUT_MS = 240_000;
/** これより短い回答は、考えや案をまとまって述べていないものとして自動では調べない。 */
const MIN_LENGTH = 600;

/** 検査役に見せる、対象の回答より前のやり取りの数。 */
const RECENT = 3;

interface Answer extends Subject { asked: string }

/** 最後の回答と、それを求めた本人の発言、その前の数往復。 */
function lastAnswer(ctx: ExtensionContext): Answer | undefined {
  const branch = ctx.sessionManager.getBranch();
  const turns: { id: string; at: number; question: string; answer: string }[] = [];
  for (const entry of branch) {
    if (entry.type !== "message") continue;
    if (entry.message.role === "user") {
      turns.push({ id: entry.id, at: Date.parse(entry.timestamp), question: textOf(entry.message.content), answer: "" });
    } else if (entry.message.role === "assistant" && turns.length) {
      turns.at(-1)!.answer = textOf(entry.message.content) || turns.at(-1)!.answer;
    }
  }
  const last = turns.pop();
  if (!last?.answer) return;
  return { asked: last.id, question: last.question, answer: last.answer, recent: turns.slice(-RECENT),
    before: last.at, conversation: ctx.sessionManager.getSessionId(), messages: new Set(branch.map(entry => entry.id)) };
}

export function notice(findings: Finding[], answer: string): string {
  const opening = answer.replace(/\s+/g, " ").slice(0, 40);
  return ["**この話、前にも出てる**（「" + opening + "…」で始まる回答）", ...findings.map(f => [
    "- " + f.claim, "  - " + f.date + "「" + f.quote.replace(/\s+/g, " ") + "」", "  - 当時: " + f.then,
    "  - 今回だけの点: " + f.difference, "  - " + f.id].join("\n")),
    "（AIへ: 上の回答を別の検査役が過去の会話と照合した結果。上の ID を session-search show --full で読み、同じ話なら、新しい考えや案として出したことを短く取り消し、当時の結末を踏まえて何が残るかだけを答える。違う話なら、どこが違うかを1文で答える。本人に確認や説明のやり直しを求めない。）"].join("\n");
}

export default function kishutsu(pi: ExtensionAPI) {
  let enabled = true;
  let session = new AbortController();
  let queue = Promise.resolve();
  // 知らせへの返答は、同じ発言への回答なので自動では調べない（知らせが繰り返されるため）。
  let asked: string | undefined;

  function stop() { session.abort(); session = new AbortController(); }

  // 次の回答が先に終わっても打ち切らず、順番に調べる。
  function enqueue(ctx: ExtensionContext, answer: Answer) {
    asked = answer.asked;
    const current = session.signal;
    queue = queue.then(() => current.aborted ? undefined : check(ctx, answer, current));
  }

  async function check(ctx: ExtensionContext, answer: Answer, current: AbortSignal) {
    const signal = AbortSignal.any([current, AbortSignal.timeout(TIMEOUT_MS)]);
    const status = (text: string) => { if (ctx.hasUI) ctx.ui.setStatus(KEY, "既出: " + text); };
    try {
      status("確認中");
      const findings = await inspect(targetFromEnv(), answer, stepper(ctx, signal, spent => {
        if (!current.aborted) pi.appendUsage({ kind: KEY, provider: spent.provider, model: spent.model, usage: spent.usage });
      }), signal);
      if (current.aborted) return;
      status(findings.length ? findings.length + "件" : "なし");
      // 本人が先へ進んでいても、同じ話を積み上げる前に届ける。
      if (findings.length) pi.sendMessage({ customType: KEY, content: notice(findings, answer.answer), display: true }, { triggerTurn: true, deliverAs: "steer" });
    } catch (error) {
      if (current.aborted) return;
      status("確認できず " + (signal.aborted ? "時間切れ" : (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 60)));
    }
  }

  pi.on("session_start", stop);
  pi.on("session_tree", stop);
  pi.on("session_shutdown", stop);
  // サブエージェントなど画面のない実行では調べない。
  pi.on("agent_settled", (event, ctx) => {
    if (!enabled || !ctx.hasUI || event.aborted) return;
    const answer = lastAnswer(ctx);
    if (answer && answer.asked !== asked && answer.answer.length >= MIN_LENGTH) enqueue(ctx, answer);
  });
  pi.registerCommand("kishutsu", {
    description: "直前の回答が過去に済んだ話でないかを調べる。off・on でこのセッションの自動確認を切り替える",
    async handler(args, ctx) {
      const option = args.trim();
      if (option === "off" || option === "on") {
        enabled = option === "on";
        if (!enabled) stop();
        if (ctx.hasUI) ctx.ui.setStatus(KEY, enabled ? undefined : "既出: 自動確認なし");
        return;
      }
      const answer = ctx.isIdle() ? lastAnswer(ctx) : undefined;
      if (answer) enqueue(ctx, answer);
      else ctx.ui.notify("調べる回答がありません", "warning");
    },
  });
}
