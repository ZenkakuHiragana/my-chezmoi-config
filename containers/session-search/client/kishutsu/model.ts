import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { INSTRUCTION, TOOLS, type Call, type Step } from "./inspect.ts";

// 検査には会話中のモデルを使う。モデルを名指しすると、新しいモデルへの乗り換えに追従できない。
export function stepper(ctx: ExtensionContext, signal: AbortSignal, spent: (answer: { provider: string; model: string; usage: any }) => void): Step {
  const model = ctx.model;
  return async (messages, tools) => {
    if (!model) throw new Error("モデル未設定");
    const answer = await ctx.modelRegistry.streamSimple(model, { systemPrompt: INSTRUCTION, messages: messages as any, tools: tools ? TOOLS as any : [] },
      { signal, reasoning: "low", maxTokens: 6000 }).result();
    spent(answer);
    if (answer.stopReason !== "stop" && answer.stopReason !== "toolUse") throw new Error(answer.errorMessage ?? "検査の推論が未完了");
    return { message: answer,
      text: answer.content.filter(part => part.type === "text").map(part => part.text).join(""),
      calls: answer.content.filter(part => part.type === "toolCall") as unknown as Call[] };
  };
}
