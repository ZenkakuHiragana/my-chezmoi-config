import assert from "node:assert/strict";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
const install = join(homedir(), ".pi", "agent", "install");
const modules = join(install, "releases", readFileSync(join(install, "current-version"), "utf8").trim(), "node_modules");
const { createJiti } = await import(pathToFileURL(join(modules, "jiti/lib/jiti.mjs")).href);
const jiti = createJiti(import.meta.url, {
  alias: {
    "@earendil-works/pi-coding-agent": join(modules, "@earendil-works/pi-coding-agent/dist/index.js"),
    typebox: join(modules, "typebox/build/index.mjs"),
  },
  interopDefault: true,
});
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
const extension = await jiti.import(join(import.meta.dirname, "pi-audio-read.ts"));

test("attach only live tool results for Codex Astra, including codemode and retries", async t => {
  const cwd = mkdtempSync(join(process.env.PI_SCRATCHPAD || tmpdir(), "audio-read-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const hooks: Record<string, Function> = {};
  let tool: any;
  extension.default({
    registerTool(def: any) { tool = def; },
    on(name: string, fn: Function) { hooks[name] = fn; },
  });
  const ctx = { cwd, model: { provider: "openai-codex", id: "gpt-6.3-astra" } };
  const other = { cwd, model: { ...ctx.model, provider: "other" } };
  const read = (context = ctx) => tool.execute("id", { path: "sample.wav" }, undefined, undefined, context);
  const file = join(cwd, "sample.wav");
  const wav = Buffer.alloc(48);
  writeFileSync(file, wav);
  await assert.rejects(read(), /RIFF/);
  wav.write("RIFF");
  wav.write("WAVE", 8);
  writeFileSync(file, wav);
  await assert.rejects(read(other), /Requires/);
  const token = (await read()).content[0].text;
  const payload = { input: [
    { type: "message", content: token },
    { type: "function_call_output", output: token },
    { type: "custom_tool_call_output", output: [{ type: "input_text", text: "result: " + token }] },
  ] };
  const send = (context = ctx) => hooks.before_provider_request({ payload }, context);
  assert.equal(send(other), undefined);
  const result = send();
  assert.deepEqual(send(), result);
  assert.equal(payload.input[1].output, token);
  assert.equal(result.input[0], payload.input[0]);
  for (const item of result.input.slice(1)) {
    assert.deepEqual(item.output[1], { type: "input_audio", audio_url: "data:audio/wav;base64," + wav.toString("base64") });
  }
  hooks.session_start();
  assert.equal(send(), undefined);
});
