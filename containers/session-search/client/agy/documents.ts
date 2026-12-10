// agy（Antigravity CLI）の会話を会話検索の文書にする。agy に依存しない（agy の保存物を読むだけ）。
// agy の文書の形と、agy の保存形式の知識はここだけで決める。id と中身を変えると、Meilisearch が埋め込みを作り直す。
//
// 会話の本体は conversations/<会話ID>.db（SQLite の中に protobuf）で、agy はこれで会話を再開する。ここでは解読せず、
// agy が書き出す記録（transcript_full.jsonl）を読む。記録は本体のステップの一部を欠くことがあり、
// 巻き戻した枝の古い行も残している。

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { Batch as BatchOf } from "../lib/batches.ts";

/** ユーザー発言1つと、それに答える AI の本文。項目の意味は client/README.md の「文書」。 */
export interface AgyDocument {
  id: string;
  source: "agy";
  conversation_id: string;
  message_id: string;
  question: string;
  reply: string;
  cwd: string | null;
  source_path: string;
  timestamp?: number;
  title?: string;
}

/** 会話一覧の1行のうち、送るかどうかと文書に使うもの。 */
export interface AgyConversation {
  id: string;
  title?: string;
  /** 先頭の作業フォルダ。無ければ null。 */
  cwd: string | null;
  /** agy CLI の会話か。同じ一覧に Antigravity のデスクトップ版の会話も載る。 */
  isCli: boolean;
  /** メインの会話か。サブエージェントの会話は親の ID を持つ。 */
  isMain: boolean;
  /** ステップが1つ以上あるか。ステップの無い会話には記録が作られない。 */
  hasSteps: boolean;
}

/** agy CLI のデータフォルダ。 */
export function agyDataDir(): string {
  return join(homedir(), ".gemini", "antigravity-cli");
}

/** 会話の記録の全文版。同じフォルダの transcript.jsonl は長い項目を切り詰めた版。 */
export function fullTranscriptPath(dataDir: string, id: string): string {
  return join(dataDir, "brain", id, ".system_generated", "logs", "transcript_full.jsonl");
}

function firstWorkspace(uris: unknown): string | null {
  let parsed: unknown;
  try {
    parsed = typeof uris === "string" ? JSON.parse(uris) : undefined;
  } catch {
    return null;
  }
  const first = Array.isArray(parsed) ? parsed[0] : undefined;
  if (typeof first !== "string" || !first) return null;
  if (!first.startsWith("file:")) return first;
  try {
    return fileURLToPath(first);
  } catch {
    return null; // パスにできない URI の1行で、一覧全体を読めなくしない
  }
}

/**
 * 会話一覧（conversation_summaries.db）を ID ごとに返す。DB は作らずに読むだけで、無ければ例外。
 * protobuf の列（raw_summary）は読まない。WAL の DB なので、読むだけでも -shm と -wal が残ることがある。
 */
export function readConversations(dataDir: string): Map<string, AgyConversation> {
  const db = new DatabaseSync(join(dataDir, "conversation_summaries.db"), { readOnly: true });
  try {
    const rows = db.prepare(
      "SELECT conversation_id, title, workspace_uris, app_data_dir, parent_conversation_id, step_count"
        + " FROM conversation_summaries ORDER BY conversation_id",
    ).all();
    const conversations = new Map<string, AgyConversation>();
    for (const row of rows) {
      if (typeof row.conversation_id !== "string") continue;
      const conversation: AgyConversation = {
        id: row.conversation_id,
        cwd: firstWorkspace(row.workspace_uris),
        isCli: row.app_data_dir === "antigravity-cli",
        isMain: !row.parent_conversation_id,
        hasSteps: Number(row.step_count) > 0,
      };
      if (typeof row.title === "string" && row.title) conversation.title = row.title;
      conversations.set(conversation.id, conversation);
    }
    return conversations;
  } finally {
    db.close();
  }
}

type Line = Record<string, unknown> & { step_index: number };

/**
 * 記録（JSONL）を読む。途中の行が JSON として読めなければ例外。
 * 改行で終わらず JSON として読めない最後の行は、agy が書いている途中とみなして読み飛ばす。
 */
function readLines(path: string): unknown[] {
  const lines = readFileSync(path, "utf8").split("\n");
  const last = lines.pop()!; // 改行で終わっていれば空文字
  const entries = lines.map((line, index) => {
    try {
      return JSON.parse(line) as unknown;
    } catch {
      throw new Error((index + 1) + " 行目が JSON として読めない");
    }
  });
  if (last.trim()) {
    try {
      entries.push(JSON.parse(last));
    } catch {
      // 書いている途中の行
    }
  }
  return entries;
}

/** agy は created_at を秒までの UTC（例: 2026-12-07T01:50:10Z）で書く。読めなければ undefined。 */
function epochMs(createdAt: unknown): number | undefined {
  const ms = typeof createdAt === "string" ? Date.parse(createdAt) : NaN;
  return Number.isFinite(ms) ? ms : undefined;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** 文書に使う行の種類。この種類の行の step_index が整数でなければ失敗にする。 */
const USED_TYPES = new Set(["USER_INPUT", "PLANNER_RESPONSE"]);

// agy はユーザー発言を <USER_REQUEST> で包み、時刻やスラッシュコマンドの展開を後ろの別のタグに入れる。
// 閉じタグの後には、改行と次のタグか、入力の終わりが来る。どちらでもなければ、包み方が変わったものとして会話を失敗にする。
const USER_REQUEST = /^<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>(?=\n<[A-Z_]+>|\s*$)/;

/**
 * ユーザー発言ごとに1文書を作る。次のときは例外: 記録の途中の行が読めない、文書に使う種類の行の step_index が整数でない、
 * ユーザー発言が <USER_REQUEST> で包まれていない、ユーザー発言が1つも無い（送るのはステップのある会話だけなので、
 * 種類の名前が変わったとみなす）。
 *
 * 記録の行は step_index 順に書かれるとは限らない。巻き戻すと、同じ step_index が別の種類の行で書き直されることもある。
 * そこで、種類を問わず step_index ごとに後に書かれた行を使い、step_index 順に並べてから、
 * AI の本文（PLANNER_RESPONSE）を直前のユーザー発言（USER_INPUT）に属させる。
 * 巻き戻した後にまだ書き直されていない step_index の古い行は残り、その位置の直前のユーザー発言に属する。
 */
export function convertTranscript(path: string, conversation: AgyConversation): AgyDocument[] {
  const lines = new Map<number, Line>();
  for (const entry of readLines(path)) {
    if (!isObject(entry)) continue;
    if (!Number.isInteger(entry.step_index)) {
      if (USED_TYPES.has(entry.type as string)) throw new Error(String(entry.type) + " の step_index が整数でない");
      continue;
    }
    lines.set(entry.step_index as number, entry as Line);
  }

  const turns: { line: Line; question: string; replies: string[] }[] = [];
  for (const line of [...lines.values()].sort((a, b) => a.step_index - b.step_index)) {
    if (line.type === "USER_INPUT") {
      const match = typeof line.content === "string" ? USER_REQUEST.exec(line.content) : null;
      if (!match) throw new Error("step " + line.step_index + " のユーザー発言が <USER_REQUEST> で包まれていない");
      turns.push({ line, question: match[1].trim(), replies: [] });
    } else if (line.type === "PLANNER_RESPONSE" && typeof line.content === "string") {
      // ツール呼び出しだけの行には content が無い。
      const text = line.content.trim();
      if (text && turns.length) turns[turns.length - 1].replies.push(text);
    }
  }

  if (!turns.length) throw new Error("ユーザー発言（USER_INPUT）が1つも無い");

  const sourcePath = realpathSync.native(path);
  const documents: AgyDocument[] = [];
  for (const turn of turns) {
    if (!turn.replies.length) continue;
    // step_index は会話の中の位置で、会話をまたぐと重なる。検索側は source・message_id・timestamp が
    // 同じ文書を同じ発言のコピーとみなすので、会話 ID も含める。
    const messageId = conversation.id + "_" + turn.line.step_index;
    const document: AgyDocument = {
      id: "agy_" + messageId,
      source: "agy",
      conversation_id: conversation.id,
      message_id: messageId,
      question: turn.question,
      reply: turn.replies.join("\n\n"),
      cwd: conversation.cwd,
      source_path: sourcePath,
    };
    const timestamp = epochMs(turn.line.created_at);
    if (timestamp !== undefined) document.timestamp = timestamp;
    if (conversation.title !== undefined) document.title = conversation.title;
    documents.push(document);
  }
  return documents;
}

/** 1 会話分の送る文書、送らない会話、読めなかった会話。 */
export type Batch = BatchOf<AgyDocument>;

/**
 * 会話を文書にする。ids を省くと会話一覧のすべて、渡すとその会話だけ。
 * agy CLI のメインの会話でステップのあるものだけを送り、それ以外は skipped。
 * 一覧に無い ID と、送るはずの会話に記録が無いことは error（agy の保存の仕方が変わったことを知らせる）。
 */
export function* agyBatches(dataDir: string, ids?: readonly string[]): Generator<Batch> {
  let conversations: Map<string, AgyConversation>;
  try {
    conversations = readConversations(dataDir);
  } catch (error) {
    yield { label: join(dataDir, "conversation_summaries.db"), kind: "error", error: String(error) };
    return;
  }
  for (const id of ids ?? conversations.keys()) {
    const conversation = conversations.get(id);
    if (!conversation) {
      yield { label: id, kind: "error", error: "会話一覧に無い" };
      continue;
    }
    if (!conversation.isCli || !conversation.isMain || !conversation.hasSteps) {
      yield { label: id, kind: "skipped" };
      continue;
    }
    const path = fullTranscriptPath(dataDir, id);
    if (!existsSync(path)) {
      yield { label: id, kind: "error", error: "記録が無い (" + path + ")" };
      continue;
    }
    try {
      yield { label: id, kind: "documents", documents: convertTranscript(path, conversation) };
    } catch (error) {
      yield { label: id, kind: "error", error: String(error) };
    }
  }
}
