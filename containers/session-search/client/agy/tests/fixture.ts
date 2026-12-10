// テスト用に agy のデータフォルダ（会話一覧と記録）を作る。記録の場所は本番の関数を使わずに書く。
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface FixtureConversation {
  id: string;
  title?: string;
  workspace_uris?: string;
  parent?: string;
  /** 既定は agy CLI（antigravity-cli）。 */
  app?: string;
  /** 既定は記録の行数。 */
  stepCount?: number;
  /** 記録の行。オブジェクトは JSON にして改行を付け、文字列は改行を付けずにそのまま書く（壊れた行や書きかけの行に使う）。省くと記録を作らない。 */
  steps?: (object | string)[];
}

export function tempRoot(prefix: string): string {
  const base = process.platform === "win32" ? join(process.env.LOCALAPPDATA ?? tmpdir(), "Temp", "pi") : "/tmp/pi";
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, prefix));
}

/** agy が記録を書く場所（brain/<会話ID>/.system_generated/logs/transcript_full.jsonl）。 */
export function transcriptFile(dataDir: string, id: string): string {
  return join(dataDir, "brain", id, ".system_generated", "logs", "transcript_full.jsonl");
}

/** dataDir に会話一覧と記録を作る。 */
export function writeAgyData(dataDir: string, conversations: FixtureConversation[]): void {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, "conversation_summaries.db"));
  db.exec("CREATE TABLE conversation_summaries (conversation_id text, title text NOT NULL DEFAULT '', workspace_uris text NOT NULL,"
    + " app_data_dir text NOT NULL DEFAULT '', parent_conversation_id text NOT NULL DEFAULT '', step_count integer NOT NULL DEFAULT 0,"
    + " raw_summary blob, PRIMARY KEY (conversation_id))");
  const insert = db.prepare("INSERT INTO conversation_summaries (conversation_id, title, workspace_uris, app_data_dir, parent_conversation_id, step_count)"
    + " VALUES (?, ?, ?, ?, ?, ?)");
  for (const item of conversations) {
    insert.run(item.id, item.title ?? "", item.workspace_uris ?? "[]", item.app ?? "antigravity-cli", item.parent ?? "", item.stepCount ?? item.steps?.length ?? 0);
    if (!item.steps) continue;
    const path = transcriptFile(dataDir, item.id);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, item.steps.map((step) => typeof step === "string" ? step : JSON.stringify(step) + "\n").join(""));
  }
  db.close();
}

export function userInput(step: number, text: string, created = "2026-12-07T01:50:10Z", extra = "") {
  return { step_index: step, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: created,
    content: "<USER_REQUEST>\n" + text + "\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-07T10:50:10+09:00." + extra + "\n</ADDITIONAL_METADATA>" };
}

/** content を省くと、ツール呼び出しだけの行（content キーが無い）になる。 */
export function planner(step: number, content?: string) {
  return { step_index: step, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-07T01:50:11Z",
    ...(content === undefined ? { tool_calls: [{ name: "view_file" }], thinking: "考え中" } : { content }) };
}

export function line(step: number, type: string, content = type + " の本文") {
  return { step_index: step, source: type === "GENERIC" ? "MODEL" : "SYSTEM", type, status: "DONE", created_at: "2026-12-07T01:50:12Z", content };
}
