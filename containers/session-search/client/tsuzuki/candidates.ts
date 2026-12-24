import { request, type Target } from "../lib/meilisearch.ts";
import { buildSearchBody, embedderName, type Hit } from "../lib/search.ts";
import type { history } from "./history.ts";

export interface Clue {
  id: string;
  date: string;
  question: string;
  reply: string;
}
export type Lookup = (query: string, kind: "question" | "name" | "conversation" | "turn", within?: string) => Promise<Clue[]>;

// 通常の検索のフィルタ・ページ送りを変更しない。質問だけの字面と会話全体の意味を別々に拾う。
// 1回の検索は常に1ページ。日時順は検索語なしで会話の最後から取る。
export function lookup(target: Target, cwd: string, session: string, signal: AbortSignal): Lookup {
  let embedding: Promise<string> | undefined;
  return async (query, kind, within) => {
    const filter = ['source = "pi"', "cwd = " + JSON.stringify(cwd),
      "conversation_id != " + JSON.stringify(session)];
    if (within) filter.push("conversation_id = " + JSON.stringify(within));
    const q = query.slice(0, 280);
    const lexical = kind === "question" || kind === "name";
    const model = q && !lexical ? await (embedding ??= embedderName(target, signal)) : undefined;
    const limit = within ? (q ? 8 : 3) : 5;
    const options = buildSearchBody(q, model, {
      limit, offset: 0, filter, inConversation: kind === "turn", withQuestion: false, newest: true,
    });
    const body = lexical ? { ...options, hybrid: undefined,
      attributesToSearchOn: kind === "name" ? ["question", "reply"] : ["question"] } : options;
    const answer = await request(target, "POST", "/indexes/" + encodeURIComponent(target.index) + "/search", body, signal) as { hits: Hit[] };
    return answer.hits.slice(0, limit).flatMap(h => {
      if (h.cwd !== cwd || h.source !== "pi" || h.conversation_id === session ||
          (within && h.conversation_id !== within) || !h.message_id || h.id !== "pi_" + h.conversation_id + "_" + h.message_id) return [];
      return [{ id: h.id, date: h.timestamp ? new Date(h.timestamp).toISOString() : "",
        question: h._formatted?.question ?? "", reply: h._formatted?.reply ?? "" }];
    });
  };
}

export function clip(s: string, length: number) {
  if (s.length <= length) return s;
  const side = Math.floor((length - 5) / 2);
  return s.slice(0, side) + "〔中略〕" + s.slice(-side);
}

// 現セッションは索引に頼れない。質問・返答で最も多く連続2文字が重なる箇所を抜粋する。
function bestLocal(rows: Clue[], query: string): Clue[] {
  const terms = new Set<string>();
  for (const m of query.toLowerCase().matchAll(/(?=([^\s。、「」]{2}))/gu)) terms.add(m[1]);
  return rows.map(row => {
    let best = 0;
    let reply = row.reply;
    for (let start = 0; start <= row.reply.length; start += 200) {
      const part = row.reply.slice(start, start + 260);
      const s = (row.question.slice(0, 250) + " " + part).toLowerCase();
      const hits = new Set<string>();
      for (let i = 1; i < s.length; i++) {
        const term = s.slice(i - 1, i + 1);
        if (terms.has(term)) hits.add(term);
      }
      if (hits.size > best) {
        best = hits.size;
        reply = part;
      }
    }
    return { best, row: { ...row, reply } };
  }).filter(x => x.best > 1).sort((a, b) => b.best - a.best).slice(0, 2).map(x => x.row);
}

// 検索に使った語が、その後の訂正にも現れるとは限らない。
function asHeading(row: Clue): Clue {
  const titles = [...row.reply.matchAll(/^#{1,4} (.+)|\*\*([^*\n]+)\*\*/gm)].map(m => m[1] ?? m[2]);
  return { id: row.id, date: row.date, question: clip(row.question, 72),
    reply: clip(titles.join(" / ") || row.reply, 150) };
}

export function candidates(search: Lookup, log: ReturnType<typeof history>, signal: AbortSignal) {
  const rows = new Map<string, Clue & { from: string[] }>();
  let primary: string | undefined;
  let following: Clue[] = [];
  const gaps = new Set<string>();
  function add(clues: Clue[], origin: string) {
    for (const row of clues) {
      // Pi の fork は同じ発言IDと日時を別セッションに複製する。
      const key = row.date ? row.date + ":" + row.id.split("_")[2] : row.id;
      const found = rows.get(key);
      if (found) {
        if (!found.from.includes(origin)) found.from.push(origin);
        if (row.reply && !found.reply.includes(row.reply.slice(0, 40))) {
          found.reply = clip(found.reply + " … " + clip(row.reply, 160), 390);
        }
      } else if (rows.size < 56) {
        rows.set(key, { id: row.id, date: row.date, question: clip(row.question, 140),
          reply: clip(row.reply, 240), from: [origin] });
      }
    }
  }
  async function find(...args: Parameters<Lookup>) {
    try { return await search(...args); }
    catch {
      signal.throwIfAborted();
      gaps.add("検索失敗");
      return [];
    }
  }
  const snapshot = () => [...rows.values()];
  async function start(question: string, topic: string) {
    // 長文に埋もれたファイル名やツール名を、話題全体の検索とは独立に探す。
    const name = question.match(/[a-z][\w]*(?:[-.][\w]+)+/i)?.[0];
    const inputs = new Map<string, Promise<Clue[]>>();
    if (name) {
      inputs.set("名称", find(name, "name").then(list => list.filter(row =>
        (row.question + " " + row.reply).toLowerCase().includes(name.toLowerCase()))));
    }
    inputs.set("本人発言", find(question, "question"));
    inputs.set("会話", find(question, "conversation"));
    if (topic !== question) inputs.set("開始時の話題", find(topic, "question"));
    const lists = await Promise.all([...inputs].map(async ([origin, found]) => ({ origin, list: await found })));
    const focus = new Map<string, string>();
    for (let i = 0; lists.some(({ list }) => i < list.length); i++) {
      for (const { origin, list } of lists) {
        const row = list[i];
        if (!row) continue;
        add([row], origin);
        const session = row.id.split("_")[1];
        if (!focus.has(session)) focus.set(session, row.id);
      }
    }
    const heads = [...focus.keys()].slice(0, 2);
    primary = heads[0];
    const inside = await Promise.all(heads.flatMap(sid => [find(question, "turn", sid), find("", "turn", sid)]));
    inside.forEach((list, i) => add(list, i % 2 ? "会話末尾" : "会話内"));
    add(log.current.slice(-2), "直近");
    add(bestLocal(log.current, question), "現セッション");

    // 以前渡した資料は一段だけ復元。提示されたという事実を支持・合意と読み替えない。
    const seeds = await Promise.all(heads.map(id => log.open(focus.get(id)!)));
    following = seeds[0]?.following.map(asHeading) ?? [];
    const links = [...new Set([log.current.at(-1), ...seeds.map(x => x?.at)].flatMap(turn => turn?.links ?? []))];
    for (const id of links.slice(0, 3)) {
      const source = await log.open(id);
      if (source) add([source.at], "以前提示");
      else gaps.add("参照先なし");
    }
  }
  async function expand(lines: string[]) {
    const lists = await Promise.all(lines.map(async line =>
      Promise.all([find(line, "turn"), primary ? find(line, "turn", primary) : [], bestLocal(log.current, line)])));
    // 各仮案・各探索範囲の上位から交互に。先頭の案だけで候補枠を使い切らない。
    for (let rank = 0; lists.some(group => group.some(list => rank < list.length)); rank++) {
      for (const [j, group] of lists.entries()) {
        for (const list of group) {
          if (list[rank]) add([list[rank]], "案" + (j + 1));
        }
      }
    }
  }
  function forSelection() {
    const entries = snapshot();
    const ids = new Set(entries.map(row => row.id));
    for (const row of following) {
      if (!ids.has(row.id)) entries.push({ ...row, from: ["会話の続き・見出し"] });
    }
    return entries;
  }
  return { start, expand, snapshot, forSelection, gaps };
}
