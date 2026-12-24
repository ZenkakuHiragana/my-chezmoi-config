import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { targetFromEnv } from "../lib/meilisearch.ts";
import { textOf } from "../pi/documents.ts";
import { lookup } from "./candidates.ts";
import { history, sourceId, TRACE, type Entry } from "./history.ts";
import { recall, unavailable, type Ask, type Result } from "./recall.ts";

const STATUS = "tsuzuki";
const TIMEOUT_MS = 45_000;

async function prepare(pi: ExtensionAPI, ctx: ExtensionContext, topic: string, question: string,
  prior: Entry[], cancel: AbortSignal) {
  const started = Date.now();
  const deadline = AbortSignal.timeout(TIMEOUT_MS);
  const signal = AbortSignal.any(ctx.signal ? [cancel, deadline, ctx.signal] : [cancel, deadline]);
  const stats = { calls: 0, tokens: 0, ms: 0 };
  const model = ctx.model;
  const ask: Ask = async (systemPrompt, content) => {
    signal.throwIfAborted();
    if (!model) throw new Error("モデル未設定");
    stats.calls++;
    const answer = await ctx.modelRegistry.streamSimple(model, {
      systemPrompt, messages: [{ role: "user", content, timestamp: Date.now() }],
    }, { signal, reasoning: "low", maxTokens: 1800 }).result();
    if (!cancel.aborted && session === ctx.sessionManager.getSessionId()) {
      pi.appendUsage({ kind: STATUS, provider: answer.provider, model: answer.model, usage: answer.usage });
    }
    stats.tokens += answer.usage.totalTokens;
    if (answer.stopReason !== "stop") throw new Error("補助推論が未完了");
    return textOf(answer.content);
  };
  const session = ctx.sessionManager.getSessionId();
  const log = history(ctx.sessionManager.getSessionDir(), ctx.cwd, session, prior, signal);
  const search = lookup(targetFromEnv(), ctx.cwd, session, signal);
  const stopped = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  let result: Result;
  try {
    signal.throwIfAborted();
    result = await Promise.race([recall(question, topic, log, search, ask, signal), stopped]);
  } catch {
    result = unavailable(deadline.aborted ? "照合時間の上限" : "照合中断");
  }
  stats.ms = Date.now() - started;
  return { result, stats };
}

function status(ctx: ExtensionContext, label?: string) {
  if (ctx.hasUI) ctx.ui.setStatus(STATUS, label);
}

export default function tsuzuki(pi: ExtensionAPI) {
  let mode: { session: string; topic: string; cancel: AbortController } | undefined;
  let cached: { id: string; content: string } | undefined;

  function reset(ctx: ExtensionContext) {
    if (!mode) return;
    mode.cancel.abort();
    mode = undefined;
    cached = undefined;
    status(ctx);
  }
  pi.on("session_start", (_, ctx) => reset(ctx));
  pi.on("session_tree", (_, ctx) => reset(ctx));
  pi.on("session_shutdown", (_, ctx) => reset(ctx));

  pi.registerCommand("tsuzuki", {
    description: "同じ作業場所の過去の相談と照合する。/tsuzuki 話題 で開始、/tsuzuki off で解除",
    async handler(args, ctx) {
      const topic = args.trim();
      if (topic === "off") {
        reset(ctx);
        return;
      }
      if (!topic || !ctx.isIdle() || ctx.hasPendingMessages() || !ctx.sessionManager.getSessionDir()) {
        ctx.ui.notify("保存するセッションの待機中に /tsuzuki 話題 で開始。/tsuzuki off で解除。", "warning");
        return;
      }
      reset(ctx);
      mode = { session: ctx.sessionManager.getSessionId(), topic, cancel: new AbortController() };
      status(ctx, "続き: ON");
      pi.sendUserMessage(topic);
    },
  });

  // before_agent_start ではまだ質問のIDがなく、実行中の追加入力ではイベント自体が発生しない。
  // 保存後の context で質問を識別し、同じ質問のツール実行・再試行では資料を作り直さない。
  pi.on("context", async (event, ctx) => {
    const active = mode;
    if (!active || active.session !== ctx.sessionManager.getSessionId()) return;
    const at = event.messages.findLastIndex(m => m.role === "user");
    if (at < 0) return;
    const branch = ctx.sessionManager.getBranch();
    const index = branch.findLastIndex(e => e.type === "message" && e.message.role === "user");
    const entry = branch[index];
    if (entry?.type !== "message" || entry.message.role !== "user" ||
        event.messages[at].timestamp !== entry.message.timestamp) return;
    const id = sourceId(active.session, entry.id);
    if (cached?.id !== id) {
      const question = textOf(entry.message.content);
      if (!question) return;
      status(ctx, "続き: 照合中");
      const { result, stats } = await prepare(pi, ctx, active.topic, question, branch.slice(0, index), active.cancel.signal);
      if (active !== mode) return;
      if (ctx.signal?.aborted) {
        status(ctx, "続き: 中断");
        return;
      }
      cached = { id, content: result.content };
      const { candidates, selected, shown, shortened, gaps } = result;
      pi.appendEntry(TRACE, { for: id, candidates, selected, shown, shortened, gaps, ...stats });
      const summary = ["提示 " + shown.length + "件" + (shortened.length ? "（抜粋あり）" : ""), ...gaps].join("・");
      status(ctx, "続き: " + summary + " " + (stats.ms / 1000).toFixed(1) + "秒");
    }
    // 挿入は送信用コピーのみ。次の質問や検索索引に過去の引用・仮案が新しい証拠として混ざらない。
    const messages = event.messages.slice();
    messages.splice(at, 0, { role: "custom", customType: STATUS, display: false,
      content: cached.content, timestamp: event.messages[at].timestamp });
    return { messages };
  });
}
