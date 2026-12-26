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

/** 最後の回答と、それを求めた本人の発言。既出の知らせに答えた回答は対象にしない（知らせが繰り返されるため）。 */
function lastAnswer(ctx: ExtensionContext): (Subject & { id: string }) | undefined {
  const branch = ctx.sessionManager.getBranch();
  let answer: { id: string; text: string } | undefined;
  for (const entry of branch.toReversed()) {
    if (entry.type === "custom_message" && entry.customType === KEY) return;
    if (entry.type !== "message") continue;
    if (entry.message.role === "assistant" && !answer) {
      const text = textOf(entry.message.content);
      if (text) answer = { id: entry.id, text };
    } else if (entry.message.role === "user") {
      return answer && { id: answer.id, question: textOf(entry.message.content), answer: answer.text,
        before: Date.parse(entry.timestamp), conversation: ctx.sessionManager.getSessionId(),
        messages: new Set(branch.map(item => item.id)) };
    }
  }
}

export function notice(findings: Finding[]): string {
  return ["**この話、前にも出てる**", ...findings.map(f => [
    "- " + f.claim, "  - " + f.date + "「" + f.quote.replace(/\s+/g, " ") + "」", "  - 当時: " + f.then,
    "  - 今回だけの点: " + f.difference, "  - " + f.id].join("\n")),
    "（AIへ: 直前の回答を別の検査役が過去の会話と照合した結果。上の ID を session-search show --full で読み、同じ話なら、新しい考えや案として出したことを短く取り消し、当時の結末を踏まえて何が残るかだけを答える。違う話なら、どこが違うかを1文で答える。本人に確認や説明のやり直しを求めない。）"].join("\n");
}

export default function kishutsu(pi: ExtensionAPI) {
  let enabled = true;
  let running: AbortController | undefined;
  let checked: string | undefined;

  function stop() { running?.abort(); running = undefined; }

  async function check(ctx: ExtensionContext, subject: Subject & { id: string }) {
    stop();
    const current = running = new AbortController();
    checked = subject.id;
    const signal = AbortSignal.any([current.signal, AbortSignal.timeout(TIMEOUT_MS)]);
    const status = (text: string) => { if (ctx.hasUI) ctx.ui.setStatus(KEY, "既出: " + text); };
    status("確認中");
    try {
      const findings = await inspect(targetFromEnv(), subject, stepper(ctx, signal, answer => {
        if (running === current) pi.appendUsage({ kind: KEY, provider: answer.provider, model: answer.model, usage: answer.usage });
      }), signal);
      if (running !== current) return;
      status(findings.length ? findings.length + "件" : "なし");
      // 本人が先へ進んでいても、同じ話を積み上げる前に届ける。
      if (findings.length) pi.sendMessage({ customType: KEY, content: notice(findings), display: true }, { triggerTurn: true, deliverAs: "steer" });
    } catch (error) {
      if (running !== current) return;
      status("確認できず " + (signal.aborted ? "時間切れ" : (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 60)));
    } finally {
      if (running === current) running = undefined;
    }
  }

  pi.on("session_start", stop);
  pi.on("session_tree", stop);
  pi.on("session_shutdown", stop);
  // サブエージェントなど画面のない実行では調べない。
  pi.on("agent_settled", (event, ctx) => {
    if (!enabled || !ctx.hasUI || event.aborted) return;
    const subject = lastAnswer(ctx);
    if (subject && subject.id !== checked && subject.answer.length >= MIN_LENGTH) void check(ctx, subject);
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
      const subject = ctx.isIdle() ? lastAnswer(ctx) : undefined;
      if (subject) void check(ctx, subject);
      else ctx.ui.notify("調べる回答がありません", "warning");
    },
  });
}
