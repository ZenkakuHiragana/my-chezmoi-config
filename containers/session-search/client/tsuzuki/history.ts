// 索引では、一つの質問に別々の枝の返答も連結される。引用は手元のログの親子関係から取り直す。
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { textOf } from "../pi/documents.ts";

export const TRACE = "tsuzuki-sources";
export const sourceId = (session: string, question: string) => "pi_" + session + "_" + question;
const SOURCE = /^pi_([0-9a-f-]{36})_([a-zA-Z0-9-]{1,64})$/;

export interface Entry {
  id: string;
  parentId: string | null;
  type: string;
  message?: { role: string; content?: unknown };
  customType?: string;
  data?: unknown;
  timestamp?: string;
}

interface Turn {
  id: string;
  date: string;
  question: string;
  reply: string;
  links: string[];
}

// ツール結果・思考・画像・過去に注入した資料は今回の発言として読まない。
function slim(entry: Entry): Entry {
  const { type, id, parentId, message, timestamp } = entry;
  if (type === "custom" && entry.customType === TRACE) return entry;
  if (type === "message" && (message?.role === "user" || message?.role === "assistant")) {
    return { type, id, parentId, timestamp, message: { role: message.role, content: textOf(message.content) } };
  }
  return { type, id, parentId };
}

function turns(session: string, branch: Entry[]): Turn[] {
  const result: Turn[] = [];
  for (const entry of branch) {
    const turn = result.at(-1);
    if (entry.type === "message" && entry.message?.role === "user") {
      result.push({ id: sourceId(session, entry.id), date: entry.timestamp ?? "",
        question: textOf(entry.message.content), reply: "", links: [] });
    } else if (turn && entry.type === "message" && entry.message?.role === "assistant") {
      const text = textOf(entry.message.content);
      if (text) turn.reply += (turn.reply ? "\n\n" : "") + text;
    } else if (turn && entry.type === "custom" && entry.customType === TRACE) {
      const data = entry.data as { for?: string; shown?: unknown } | undefined;
      if (data?.for === turn.id && Array.isArray(data.shown)) {
        turn.links = data.shown.filter((id): id is string => typeof id === "string" && SOURCE.test(id)).slice(0, 6);
      }
    }
  }
  return result;
}

async function readLog(path: string, session: string, cwd: string, signal: AbortSignal) {
  if ((await stat(path)).size > 96 * 1024 * 1024) throw new Error("ログの容量上限");
  const entries: Entry[] = [];
  let header = true;
  function accept(row: Entry & { cwd?: string }) {
    if (header) {
      if (row.type !== "session" || row.id !== session || row.cwd !== cwd) throw new Error("別のセッション");
      header = false;
    } else if (row.id) entries.push(slim(row));
  }
  // readline は本文中の U+2028 / U+2029 でも分割する。JSONL の境界は LF のみ。
  let tail = "";
  for await (const chunk of createReadStream(path, { encoding: "utf8", signal })) {
    const lines = (tail + chunk).split("\n");
    tail = lines.pop()!;
    for (const line of lines) accept(JSON.parse(line));
  }
  if (tail) {
    let row;
    try { row = JSON.parse(tail); } catch { return entries; } // Pi が書き込み中
    accept(row);
  }
  return entries;
}

// 分岐があれば、質問を含む最後に記録された経路を一つだけ辿る。採用された枝とは断定しない。
function pathThrough(entries: Entry[], question: string) {
  const children = new Set<string>();
  const byId = new Map<string, Entry>();
  let leaf: Entry | undefined;
  let forks = false;
  const parents = new Set<string>();
  for (const entry of entries) {
    if (entry.parentId) {
      if (parents.has(entry.parentId)) forks = true;
      parents.add(entry.parentId);
    }
    if (byId.has(entry.id)) return;
    byId.set(entry.id, entry);
    if (entry.id === question || (entry.parentId && children.has(entry.parentId))) {
      children.add(entry.id);
      leaf = entry;
    }
  }
  if (!leaf) return;
  const branch = [];
  while (leaf) {
    branch.push(leaf);
    if (!leaf.parentId) break;
    leaf = byId.get(leaf.parentId);
    if (!leaf || branch.length > byId.size) return;
  }
  return { branch: branch.reverse(), forks };
}

interface Passage {
  following: Turn[];
  previous?: Turn;
  at: Turn;
  next?: Turn;
  forks: boolean;
}

function around(rows: Turn[], id: string, forks: boolean): Passage | undefined {
  const index = rows.findIndex((row) => row.id === id);
  if (index < 0) return;
  return { previous: rows[index - 1], at: rows[index], next: rows[index + 1], forks,
    following: rows.slice(index + 1, index + 25) };
}

// 検索サーバーの source_path は開かない。Pi が使うフォルダ内だけを ID で探す。
// 今のセッションは、索引の遅延・別枝・今回の質問自身を避けるため、入力直前の親鎖だけを使う。
export function history(dir: string, cwd: string, session: string, prior: Entry[], signal: AbortSignal) {
  const current = turns(session, prior);
  const logs = new Map<string, Promise<Entry[]>>();
  async function load(id: string) {
    const files = await readdir(dir, { withFileTypes: true });
    const file = files.find(f => f.isFile() && f.name.endsWith("_" + id + ".jsonl"));
    if (!file) throw new Error("原典なし");
    return readLog(join(dir, file.name), id, cwd, signal);
  }
  async function open(id: string) {
    signal.throwIfAborted();
    const match = SOURCE.exec(id);
    if (!match) return;
    const [, sid, key] = match;
    if (sid === session) return around(current, id, false);
    if (!logs.has(sid)) {
      if (logs.size >= 8) return;
      logs.set(sid, load(sid));
    }
    try {
      const path = pathThrough((await logs.get(sid))!, key);
      if (path) return around(turns(sid, path.branch), id, path.forks);
    } catch {
      signal.throwIfAborted();
    }
  }
  return { current, open };
}
