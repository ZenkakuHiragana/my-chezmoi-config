// Pi 1.12: /tree leaves a branch. Remove only a text prompt followed by an
// empty abort. Like Pi itself, this assumes a single writer per session.
import { closeSync, fstatSync, ftruncateSync, openSync, readFileSync, writeFileSync } from "node:fs";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

function plan(ctx: ExtensionCommandContext) {
  const sm = ctx.sessionManager;
  const file = sm.getSessionFile();
  const header = sm.getHeader();
  const entries = sm.getEntries();
  const user = entries.at(-2);
  const abort = entries.at(-1);
  // Reopening a session selects its last physical entry. Don't change branches.
  if (!file || header?.version !== 3 ||
      user?.type !== "message" || user.message.role !== "user" ||
      abort?.type !== "message" || abort.message.role !== "assistant" ||
      abort.message.stopReason !== "aborted" || abort.message.content.length !== 0 ||
      abort.id !== sm.getLeafId() || abort.parentId !== user.id ||
      user.parentId !== (entries.at(-3)?.id ?? null)) return;

  const content = user.message.content;
  const text = typeof content === "string" ? content :
    content.length === 1 && content[0].type === "text" ? content[0].text : undefined;
  if (!text) return;

  // Compare the whole JSONL, including non-active branches. Reject unfamiliar
  // encodings and entries Pi skipped on load rather than reserializing the file.
  const lines = [header, ...entries].map(entry => JSON.stringify(entry) + "\n");
  const tail = Buffer.from(lines.slice(-2).join(""));
  const original = Buffer.from(lines.join(""));
  return { file, text, original, tail, kept: original.subarray(0, original.length - tail.length) };
}

function replaceTail(file: string, expected: Buffer, change: (fd: number) => void) {
  const fd = openSync(file, "r+");
  try {
    if (!readFileSync(fd).equals(expected) || fstatSync(fd).size !== expected.length) {
      throw new Error("履歴が一致しないため書き込みを中止したよ。");
    }
    change(fd);
  } finally {
    closeSync(fd);
  }
}

export default function unsend(pi: ExtensionAPI) {
  let busy = false;
  pi.registerCommand("unsend", {
    description: "応答前に中断した直前の送信を履歴から消して入力欄に戻す",
    async handler(args, ctx) {
      if (!ctx.hasUI || busy || args.trim() || !ctx.isIdle() || ctx.hasPendingMessages() || ctx.ui.getEditorText()) {
        ctx.ui.notify("入力欄と送信待ちが空のときに /unsend だけを実行してね。", "warning");
        return;
      }
      const target = plan(ctx);
      if (!target) {
        ctx.ui.notify("取り消せるのは、応答前に中断した直前のテキスト送信だけだよ。", "warning");
        return;
      }

      const { file, original, kept, tail, text } = target;
      busy = true;
      try {
        replaceTail(file, original, fd => ftruncateSync(fd, kept.length));
        let switched = false;
        try {
          const result = await ctx.switchSession(file, {
            async withSession(next) {
              // The old context is invalid now. Do not roll back into a new session.
              switched = true;
              next.ui.setEditorText(text);
            },
          });
          if (result.cancelled) ctx.ui.notify("再読み込みがキャンセルされたよ。", "warning");
          else switched = true;
        } finally {
          // Never overwrite entries added by another writer or a switch hook.
          if (!switched) replaceTail(file, kept, fd => writeFileSync(fd, tail));
        }
      } finally {
        busy = false;
      }
    },
  });
}
