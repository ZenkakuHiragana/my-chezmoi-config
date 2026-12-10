// 会話ごとに文書を送り、最後に処理の結果をまとめて報告する。Pi と agy の一括送信が使う。
import { addDocuments, TaskFailed, taskError, taskStatuses, waitTask, type Target } from "./meilisearch.ts";

/** 1 会話分の送る文書、送らない会話、読めなかった会話。label は報告に出す名前。 */
export type Batch<D extends object = object> =
  | { label: string; kind: "documents"; documents: readonly D[] }
  | { label: string; kind: "skipped" }
  | { label: string; kind: "error"; error: string };

export interface Output { out(line: string): void; err(line: string): void }
interface Sent { label: string; count: number; task: number }
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/**
 * 全会話を送ってから最後のタスクの終わりを待ち、全タスクの状態を調べて報告する。待ち直しはしない。
 * Meilisearch は受け付けた順にタスクを処理するので、最後のタスクが終われば前のタスクも終わっている。
 * sent / wait / ok を out に、failed を err に出し、最後に要約の JSON（conversations、documents、skipped、failed）を out に出す。
 * 失敗があれば 1、なければ 0 を返す。
 */
export async function run(batches: Iterable<Batch>, target: Target, output: Output): Promise<number> {
  const summary = { conversations: 0, documents: 0, skipped: 0, failed: [] as object[] };
  const failed = (label: string, error: string, task?: number) => {
    summary.failed.push(task === undefined ? { label, error } : { label, error, task });
    output.err("failed " + (task === undefined ? label : label + " task=" + task) + ": " + error);
  };
  const succeeded = (label: string, count: number) => {
    summary.conversations++;
    summary.documents += count;
    output.out("ok " + label + " docs=" + count);
  };
  const sent: Sent[] = [];
  for (const batch of batches) {
    if (batch.kind === "skipped") { summary.skipped++; continue; }
    if (batch.kind === "error") { failed(batch.label, batch.error); continue; }
    if (!batch.documents.length) { succeeded(batch.label, 0); continue; }
    try {
      const task = await addDocuments(target, batch.documents);
      sent.push({ label: batch.label, count: batch.documents.length, task });
      output.out("sent " + batch.label + " task=" + task + " docs=" + batch.documents.length);
    } catch (error) { failed(batch.label, message(error)); }
  }
  if (sent.length) {
    const last = sent[sent.length - 1];
    output.out("wait task=" + last.task + " conversations=" + sent.length);
    try { await waitTask(target, last.task); }
    catch (error) {
      // タスクの失敗・取り消しは状態一覧で報告する。照会エラーでも一覧を試す。
      if (!(error instanceof TaskFailed)) output.err("wait task=" + last.task + ": " + message(error));
    }
    try {
      const tasks = await taskStatuses(target, sent.map((item) => item.task));
      for (const item of sent) {
        const task = tasks.get(item.task);
        if (task?.status === "succeeded") succeeded(item.label, item.count);
        else failed(item.label, task ? taskError(task, item.task) : "task " + item.task + " の状態が分からない", item.task);
      }
    } catch (error) {
      for (const item of sent) failed(item.label, message(error), item.task);
    }
  }
  output.out(JSON.stringify(summary));
  return summary.failed.length ? 1 : 0;
}
