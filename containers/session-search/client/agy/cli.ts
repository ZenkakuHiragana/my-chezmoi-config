// agy（Antigravity CLI）のメインの会話を会話検索の Meilisearch へまとめて送る。
import { parseArgs } from "node:util";
import { run } from "../lib/batches.ts";
import { targetFromEnv } from "../lib/meilisearch.ts";
import { agyBatches, agyDataDir } from "./documents.ts";

const HELP = `使い方: node cli.ts
agy の会話一覧（~/.gemini/antigravity-cli/conversation_summaries.db）にある会話のうち、
agy CLI のメインの会話でステップのあるものを、記録（brain/<会話ID>/.system_generated/logs/transcript_full.jsonl）から送る。
サブエージェントの会話、デスクトップ版の会話、ステップの無い会話は送らず、skipped に数える。
MEILISEARCH_URL、MEILISEARCH_INDEX、MEILISEARCH_API_KEY で接続先を指定する。
終了コード: 0 失敗なし、1 失敗あり。
`;

async function main(): Promise<number> {
  let parsed;
  try { parsed = parseArgs({ options: { help: { type: "boolean", short: "h" } } }); }
  catch (error) { process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n" + HELP); return 1; }
  if (parsed.values.help) { process.stdout.write(HELP); return 0; }
  return run(agyBatches(agyDataDir()), targetFromEnv(), {
    out: (line) => process.stdout.write(line + "\n"),
    err: (line) => process.stderr.write(line + "\n"),
  });
}

if (import.meta.main) process.exitCode = await main();
