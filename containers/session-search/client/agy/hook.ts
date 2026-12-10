// agy（Antigravity CLI）の Stop フック。agy のループが終わるたびに、その会話の文書を会話検索の Meilisearch へ送る。
// フックは agy のループを止めるので、送信は切り離した子プロセス（--send）に任せて、すぐ {} を返す。
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { addDocuments, targetFromEnv, waitTask, type Target } from "../lib/meilisearch.ts";
import { agyBatches, agyDataDir } from "./documents.ts";

const SELF = fileURLToPath(import.meta.url);

/** 裏の送信の失敗だけを、時刻付きで追記するファイル。このスクリプトはリポジトリの作業ツリーから動くので、作業ツリーに書き込まないよう agy のデータフォルダに置く。 */
const LOG = join(agyDataDir(), "session-search-hook.log");

/** 裏の送信が、送ったあと Meilisearch の処理の終わりを待つ上限。子プロセスは送信（要求ごとに最大60秒）とこの待ちを合わせた時間より長く残らない（同時に動く数は抑えない）。 */
const WAIT_MS = 60_000;

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** フックの入力（JSON）から会話 ID を取り出す。取り出せなければ理由を投げる。 */
export function conversationIdOf(input: string): string {
  let payload: unknown;
  try { payload = JSON.parse(input); } catch { throw new Error("フックの入力が JSON でない"); }
  const id = typeof payload === "object" && payload !== null ? (payload as { conversationId?: unknown }).conversationId : undefined;
  if (typeof id !== "string" || !id) throw new Error("フックの入力の conversationId が空でない文字列でない");
  return id;
}

async function readStdin(): Promise<string> {
  let text = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

/** フックとして動く。裏の送信を切り離して起動し、{}（decision を持たないので agy はそのまま止まる）を返す。 */
async function hook(): Promise<number> {
  let id: string;
  try { id = conversationIdOf(await readStdin()); }
  catch (error) { process.stderr.write(message(error) + "\n"); return 1; }
  const child = spawn(process.execPath, [SELF, "--send", id], { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", (error) => {
    process.stderr.write("裏の送信を起動できない: " + message(error) + "\n");
    process.exitCode = 1;
  });
  child.unref();
  process.stdout.write("{}");
  return 0;
}

/**
 * 裏の送信。その会話の文書をすべて送り、処理の終わりを waitMs まで待つ。
 * 失敗は log に「時刻 failed <会話または会話一覧> [task=<番号>]: <理由>」で追記して 1 を返す。
 * 送らない会話、文書の無い会話、waitMs を過ぎても処理中のタスクは、何も書かずに 0 を返す
 * （waitMs を過ぎてから失敗したタスクは記録されない）。
 */
export async function send(id: string, dataDir: string = agyDataDir(), target: Target = targetFromEnv(),
  log: string = LOG, waitMs: number = WAIT_MS): Promise<number> {
  const fail = (label: string, reason: string, task?: number) => {
    appendFileSync(log, new Date().toISOString() + " failed " + label + (task === undefined ? "" : " task=" + task) + ": " + reason + "\n");
    return 1;
  };
  // 会話を1つ渡すと、その会話（会話一覧が読めなければその失敗）の1件だけが返る。
  const [batch] = agyBatches(dataDir, [id]);
  if (batch.kind === "error") return fail(batch.label, batch.error);
  if (batch.kind === "skipped" || !batch.documents.length) return 0;
  let task: number;
  try { task = await addDocuments(target, batch.documents); } catch (error) { return fail(id, message(error)); }
  try { await waitTask(target, task, AbortSignal.timeout(waitMs)); }
  catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") return 0;
    return fail(id, message(error), task);
  }
  return 0;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (!args.length) process.exitCode = await hook();
  else if (args.length === 2 && args[0] === "--send" && args[1]) process.exitCode = await send(args[1]);
  else {
    process.stderr.write("使い方: agy の Stop フックとして引数なしで起動する（標準入力にフックの入力の JSON）\n");
    process.exitCode = 1;
  }
}
