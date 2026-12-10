// Pi のセッションを会話検索の Meilisearch へまとめて送る。
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { convertSession, listSessionFiles, type SessionDocument, type SessionFile } from "./documents.ts";
import { run, type Batch as BatchOf } from "../lib/batches.ts";
import { targetFromEnv } from "../lib/meilisearch.ts";

const HELP = `使い方: node cli.ts [セッション.jsonl ...]
引数を省くと Pi の sessions/<作業フォルダ>/*.jsonl をすべて送る。
PI_CODING_AGENT_DIR、MEILISEARCH_URL、MEILISEARCH_INDEX、MEILISEARCH_API_KEY で保存先と接続先を指定する。
終了コード: 0 失敗なし、1 失敗あり。
`;

type Batch = BatchOf<SessionDocument>;

/**
 * Pi の getAgentDir() と同じく PI_CODING_AGENT_DIR を読み、その下の sessions を返す。
 * Pi の normalizePath() に合わせ、~ と、Windows では Git Bash 形式（/c/...）と file:// を解決する。
 */
export function sessionsRoot(env: NodeJS.ProcessEnv = process.env, windows = process.platform === "win32"): string {
  let dir = env.PI_CODING_AGENT_DIR;
  if (!dir) return join(homedir(), ".pi", "agent", "sessions");
  const shell = windows && !dir.startsWith("//") && !dir.includes("\\") ? /^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i.exec(dir) : null;
  if (shell) dir = shell[1].toUpperCase() + ":\\" + (shell[2] ?? "").replaceAll("/", "\\");
  if (dir === "~") dir = homedir();
  else if (dir.startsWith("~/") || (windows && dir.startsWith("~\\"))) dir = join(homedir(), dir.slice(2));
  else if (dir.startsWith("file://")) dir = fileURLToPath(dir);
  return join(dir, "sessions");
}


export function* batches(paths: readonly string[], root: string): Generator<Batch> {
  const files: SessionFile[] = paths.length ? paths.map((path) => ({ path })) : listSessionFiles(root);
  for (const file of files) {
    if (file.error !== undefined) {
      yield { label: file.path, kind: "error", error: file.error };
      continue;
    }
    try {
      const documents = convertSession(file.path);
      yield documents === null ? { label: basename(file.path), kind: "skipped" }
        : { label: basename(file.path), kind: "documents", documents };
    } catch (error) {
      yield { label: file.path, kind: "error", error: String(error) };
    }
  }
}

async function main(): Promise<number> {
  let parsed;
  try { parsed = parseArgs({ options: { help: { type: "boolean", short: "h" } }, allowPositionals: true }); }
  catch (error) { process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n" + HELP); return 1; }
  if (parsed.values.help) { process.stdout.write(HELP); return 0; }
  return run(batches(parsed.positionals, sessionsRoot()), targetFromEnv(), {
    out: (line) => process.stdout.write(line + "\n"),
    err: (line) => process.stderr.write(line + "\n"),
  });
}

if (import.meta.main) process.exitCode = await main();
