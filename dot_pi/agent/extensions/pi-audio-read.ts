// Temporary bridge until pi-ai supports InputAudio. Never interpret paths from
// message history: only a successful tool call can mint a live attachment.
import { randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const limit = 8 * 1024 * 1024;
type Model = { provider: string; id: string };
const supported = (m?: Model) => m?.provider === "openai-codex" && m.id === "gpt-6.3-astra";

async function wav(file: string): Promise<Buffer> {
  const handle = await open(file, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 44 || stat.size > limit) throw Error("Expected a WAV file up to 8 MiB");
    const data = await handle.readFile();
    if (data.length !== stat.size) throw Error("WAV changed during read");
    if (data.toString("latin1", 0, 4) !== "RIFF" || data.toString("latin1", 8, 12) !== "WAVE")
      throw Error("Not a RIFF/WAVE file");
    return data;
  } finally {
    await handle.close();
  }
}

export default function audioRead(pi: ExtensionAPI) {
  const clips = new Map<string, Buffer>();
  pi.on("session_start", () => { clips.clear(); });
  pi.registerTool({
    name: "audio_read",
    label: "audio_read",
    description: "Listen to a local WAV (up to 8 MiB) with GPT-6.3 Astra. In codemode return await tools.audio_read({path}) so the attachment reaches the model.",
    parameters: Type.Object({ path: Type.String() }),
    async execute(_id, { path }, _signal, _update, ctx) {
      if (!supported(ctx.model)) throw Error("Requires openai-codex/gpt-6.3-astra");
      const file = path.startsWith("~/") ? resolve(homedir(), path.slice(2)) : resolve(ctx.cwd, path);
      const data = await wav(file);
      const token = "[audio:" + randomUUID() + "]";
      // Bound retained bytes. Resumed sessions and evicted clips need a fresh read.
      let bytes = data.length;
      for (const clip of clips.values()) bytes += clip.length;
      for (const [key, clip] of clips) {
        if (bytes <= 2 * limit) break;
        clips.delete(key);
        bytes -= clip.length;
      }
      clips.set(token, data);
      return { content: [{ type: "text", text: token }], details: { bytes: data.length } };
    },
  });

  pi.on("before_provider_request", (event, ctx) => {
    if (!supported(ctx.model) || !clips.size) return;
    const body = event.payload as { input?: { type: string; output: unknown }[] };
    if (!Array.isArray(body.input)) return;
    const input = body.input.map(item => {
      if (!["function_call_output", "custom_tool_call_output"].includes(item.type)) return item;
      const parts = typeof item.output === "string" ? [{ type: "input_text", text: item.output }] : item.output;
      if (!Array.isArray(parts)) return item;
      const output = [...parts];
      for (const [token, data] of clips) {
        if (parts.some(p => p.type === "input_text" && p.text.includes(token))) {
          output.push({ type: "input_audio", audio_url: "data:audio/wav;base64," + data.toString("base64") });
        }
      }
      return output.length === parts.length ? item : { ...item, output };
    });
    return { ...body, input };
  });
}
