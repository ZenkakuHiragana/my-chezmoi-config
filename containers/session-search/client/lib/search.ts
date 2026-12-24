// 会話検索の索引を読み取りだけで検索する手順。検索の CLI（../search/cli.ts）と MCP サーバー（../mcp/src/server.ts）が使う。
// 何を取り、どう並べ、どれを除くかをここで決める。結果の見せ方とメッセージの文の仕上げは呼び出し側が決める。
// 使う Meilisearch の権限は search（POST /search）、settings.get（GET /settings/…）、documents.get（GET /documents/…）だけ。
import { MeiliError, request, type Target } from "./meilisearch.ts";

/** 索引の文書 1 件。1 つのやり取り（ユーザー発言 1 つと、そのターンの返答）。項目は client/README.md の「文書」。 */
export interface Doc {
  id: string;
  conversation_id: string;
  source: string;
  message_id?: string;
  timestamp?: number;
  title?: string;
  cwd?: string;
  project?: string;
  question?: string;
  reply?: string;
  source_path?: string;
  source_member?: string;
}

/** 検索結果の 1 件。_formatted は一致箇所の周りを切り出した発言と返答。 */
export interface Hit extends Doc {
  _formatted?: { question?: string; reply?: string };
}

/** 利用者の指定の誤り。Meilisearch へは送らずに理由を返す。 */
export class InputError extends Error {}

/** 指定した文書が索引に無い。 */
export class NotFoundError extends InputError {}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const indexPath = (target: Target, path: string) => "/indexes/" + encodeURIComponent(target.index) + path;

/** 別の会話 ID に入った同じ発言（source・message_id・timestamp が同じ）を同一とみなす鍵。時刻か発言 ID が無い文書はコピーとみなさない。 */
export function copyKey(doc: Doc): string | undefined {
  return typeof doc.timestamp === "number" && doc.message_id !== undefined
    ? JSON.stringify([doc.source, doc.message_id, doc.timestamp]) : undefined;
}

/**
 * 1 つの検索の候補（先頭から offset + limit 件）から、offset より後ろのページを取り出す。
 * 同じ発言のコピーは 2 件目以降を除く。コピーの判定は候補の先頭から行い、offset は候補での位置で数える。
 */
export function pageWithoutCopies<T extends Doc>(hits: T[], offset: number): T[] {
  const seen = new Set<string>();
  return hits.filter((hit, i) => {
    const key = copyKey(hit);
    const duplicate = key !== undefined && seen.has(key);
    if (key !== undefined) seen.add(key);
    return i >= offset && !duplicate;
  });
}

/**
 * 複数の検索の結果を、順位ごとに検索語の順で交互に拾って 1 つの一覧にする。
 * 同じやり取りと、会話の中でなければ同じ会話・同じ発言のコピーを 1 件にまとめ、どの検索語に当たったかを残す。
 */
export function mergeSearches(results: Hit[][], queries: string[], withinConversation: boolean): { hit: Hit; queries: string[] }[] {
  const groups: { parent: number; hit: Hit; queries: Set<string> }[] = [];
  const byKey = new Map<string, number>();
  const find = (index: number) => {
    let root = index;
    while (groups[root].parent !== root) root = groups[root].parent;
    while (index !== root) {
      const next = groups[index].parent;
      groups[index].parent = root;
      index = next;
    }
    return root;
  };
  for (let rank = 0; results.some((hits) => rank < hits.length); rank++) {
    for (let q = 0; q < results.length; q++) {
      const hit = results[q][rank];
      if (!hit) continue;
      const keys = [JSON.stringify(["id", hit.id])];
      if (!withinConversation) {
        if (hit.conversation_id != null) keys.push(JSON.stringify(["conversation", hit.conversation_id]));
        const copy = copyKey(hit);
        if (copy !== undefined) keys.push(JSON.stringify(["copy", copy]));
      }
      const roots = [...new Set(keys.filter((key) => byKey.has(key)).map((key) => find(byKey.get(key)!)))];
      // 最初のグループを代表に残す。古い鍵も親をたどって併合先に届く。
      const root = roots.length ? Math.min(...roots) : groups.length;
      if (!roots.length) groups.push({ parent: root, hit, queries: new Set() });
      for (const other of roots) {
        if (other === root) continue;
        groups[other].parent = root;
        for (const query of groups[other].queries) groups[root].queries.add(query);
      }
      groups[root].queries.add(queries[q]);
      for (const key of keys) byKey.set(key, root);
    }
  }
  return groups.flatMap((group, index) => group.parent === index
    ? [{ hit: group.hit, queries: queries.filter((query) => group.queries.has(query)) }] : []);
}

/** 実在する YYYY-MM-DD の、その日（nextDay なら翌日）の 0 時（プロセスの TZ）のミリ秒。 */
export function dayStart(text: string, nextDay: boolean): number {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(text + "T00:00:00") : undefined;
  if (!date || date.getMonth() + 1 !== Number(text.slice(5, 7)) || date.getDate() !== Number(text.slice(8)))
    throw new InputError("日付は実在する YYYY-MM-DD で指定する: " + oneLine(text));
  date.setDate(date.getDate() + (nextDay ? 1 : 0));
  return date.getTime();
}

/** 1 つの検索語の要求。検索語があれば文字と意味を半々で混ぜ、空なら日時順。会話を指定しないときは会話ごとに 1 件。 */
export function buildSearchBody(query: string, embedder: string | undefined,
  options: { limit: number; offset: number; filter: string[]; inConversation: boolean; withQuestion: boolean; newest?: boolean }) {
  return {
    q: query,
    limit: options.limit,
    offset: options.offset,
    filter: options.filter,
    attributesToRetrieve: ["id", "conversation_id", "source", "message_id", "timestamp", "title", "cwd", "project",
      ...(options.withQuestion ? ["question"] : [])],
    attributesToCrop: ["question:20", "reply:40"],
    cropMarker: "…",
    ...(query ? { hybrid: { embedder, semanticRatio: 0.5 } } : { sort: [options.newest ? "timestamp:desc" : "timestamp:asc"] }),
    ...(options.inConversation ? {} : { distinct: "conversation_id" }),
  };
}

/** 意味検索に使う埋め込み設定の名前。設定の正本は containers/session-search/meilisearch-settings.json。 */
export async function embedderName(target: Target, signal?: AbortSignal): Promise<string> {
  const names = Object.keys((await request(target, "GET", indexPath(target, "/settings/embedders"), undefined, signal)) ?? {});
  if (names.length !== 1) throw new Error("索引の埋め込み設定が"
    + (names.length ? "複数あり、どれを使うか決められません: " + names.join(", ") : "ありません"));
  return names[0];
}

/** 文書を 1 件、fields（カンマ区切り）の項目だけ読む。無ければ NotFoundError。 */
export async function getDocument(target: Target, id: string, fields: string): Promise<Doc> {
  // "." と ".." は URL の正規化で文書以外の経路になる。文書の id には無い。
  if (id === "." || id === "..") throw new NotFoundError("見つかりません: " + oneLine(id));
  try {
    return await request(target, "GET", indexPath(target, "/documents/" + encodeURIComponent(id) + "?fields=" + fields)) as Doc;
  } catch (error) {
    throw error instanceof MeiliError && error.code === "document_not_found" ? new NotFoundError("見つかりません: " + oneLine(id)) : error;
  }
}

export interface SearchRequest {
  sort?: "newest" | "oldest" | "relevance";
  /** 検索語。[] なら履歴。空文字 1 つだけなら、conversation の会話を古い順に読む。 */
  queries: string[];
  /** この会話の中だけを見る。会話の ID（UUID）か、やり取りの ID。 */
  conversation?: string;
  /** この日以降・この日まで（YYYY-MM-DD、プロセスの TZ の暦日）。 */
  since?: string;
  until?: string;
  limit: number;
  offset: number;
  /** conversation を指定しないとき、結果から除く会話の ID（実行中の会話など）。 */
  exclude?: readonly string[];
  /** 結果に question の全文も含める。 */
  withQuestion?: boolean;
}

export interface SearchOutcome {
  entries: { hit: Hit; queries?: string[] }[];
  /** 検索語が複数あった（entries に queries がある）。 */
  multiple: boolean;
  /** entries が空のときの理由。duplicates はこの範囲がコピーだけ（続きはある）、end は offset が末尾を越えた、none は該当なし。 */
  empty?: "duplicates" | "end" | "none";
}

/**
 * 期間と会話の条件を、Meilisearch の filter にする。会話を指定しないときだけ exclude の会話を除く。
 * 会話がやり取りの ID で指定されたら、その文書を引いて会話 ID にする（要求を 1 つ送る。無ければ NotFoundError）。
 */
async function buildFilter(target: Target, options: SearchRequest): Promise<string[]> {
  const filter: string[] = [];
  if (options.since) filter.push("timestamp >= " + dayStart(options.since, false));
  if (options.until) filter.push("timestamp < " + dayStart(options.until, true));
  if (options.conversation) {
    // やり取りの ID なら、その文書の会話 ID に置き換える。UUID の形なら会話の ID として使う。
    const conversation = UUID.test(options.conversation) ? options.conversation
      : (await getDocument(target, options.conversation, "conversation_id")).conversation_id;
    filter.push("conversation_id = " + JSON.stringify(conversation));
  } else {
    for (const id of options.exclude ?? []) filter.push("conversation_id != " + JSON.stringify(id));
  }
  return filter;
}

/** 1 回の検索で取れる件数の上限（索引の設定）。 */
async function maxTotalHits(target: Target): Promise<number> {
  const pagination = await request(target, "GET", indexPath(target, "/settings/pagination")) as { maxTotalHits: number };
  return pagination.maxTotalHits;
}

/** 検索を 1 つ送り、結果の一覧を返す。 */
async function searchHits(target: Target, body: ReturnType<typeof buildSearchBody>): Promise<Hit[]> {
  const found = await request(target, "POST", indexPath(target, "/search"), body) as { hits: Hit[] };
  return found.hits;
}

/** 検索する。検索語ごとに候補を取り、統合とコピーの除去をしてからページを切る。 */
export async function search(target: Target, options: SearchRequest): Promise<SearchOutcome> {
  if (options.queries.some((query) => !query) && (options.queries.length !== 1 || !options.conversation))
    throw new InputError("空の検索語は、それ 1 つだけで会話を指定したときだけ使える（会話を古い順に読む）");
  const queries = options.queries.length ? [...new Set(options.queries)] : [""];
  const hasQuery = !!queries[0];
  if (!hasQuery && options.sort === "relevance") throw new InputError("sort relevance には検索語が必要です");
  const newest = options.sort ? options.sort === "newest" : !options.conversation;
  // ハイブリッド検索では日時より関連度が優先される。候補を統合後、ページを切る前に並べる。
  const byDate = hasQuery && (options.sort === "oldest" || options.sort === "newest");
  const multiple = queries.length > 1;
  const inConversation = !!options.conversation;
  const { limit, offset } = options;
  const filter = await buildFilter(target, options);
  const embedder = queries.some(Boolean) ? await embedderName(target) : undefined;

  // 候補の取り方。複数の検索語は取れる範囲を全部取る（ページで候補を変えると、後から見つかるコピーで位置がずれる）。
  // 会話の中の 1 つの検索語は、ページ送りを Meilisearch に任せる。それ以外は先頭から offset + limit 件を取る。
  let candidates: { limit: number; offset: number };
  if (multiple || byDate) candidates = { limit: await maxTotalHits(target), offset: 0 };
  else if (inConversation) candidates = { limit, offset };
  else candidates = { limit: offset + limit, offset: 0 };
  const results = await Promise.all(queries.map((query) => searchHits(target,
    buildSearchBody(query, embedder, { ...candidates, filter, inConversation, newest, withQuestion: !!options.withQuestion }))));

  // ページの切り方。複数の検索語は統合してから切る。1 つの検索語はコピーを除いてから切る（会話の中は切り済み）。
  let entries: SearchOutcome["entries"];
  if (multiple || byDate) {
    entries = mergeSearches(results, queries, inConversation);
    if (byDate) entries.sort(({ hit: a }, { hit: b }) => {
      if (a.timestamp == null || b.timestamp == null) return Number(a.timestamp == null) - Number(b.timestamp == null);
      return newest ? b.timestamp - a.timestamp : a.timestamp - b.timestamp;
    });
    entries = entries.slice(offset, offset + limit);
  }
  else if (inConversation) entries = results[0].map((hit) => ({ hit }));
  else entries = pageWithoutCopies(results[0], offset).map((hit) => ({ hit }));

  const outcome: SearchOutcome = { entries, multiple };
  if (entries.length) return outcome;
  // 候補はあったのにページが空なら、この範囲はコピーだけ（offset を進めると続きがある）。
  if (!multiple && !byDate && !inConversation && results[0].length > offset) outcome.empty = "duplicates";
  else outcome.empty = offset ? "end" : "none";
  return outcome;
}

/** 同じ会話を対象の時刻から両方向へたどる。同時刻の発言は索引の順に対象 ID で分ける。 */
export async function surrounding(target: Target, doc: Doc, options: { before?: number; after?: number; context?: number }) {
  const { context, before, after } = options;
  if (context !== undefined && (before !== undefined || after !== undefined))
    throw new InputError("context と before・after は併用できません");
  async function side(previous: boolean, count: number): Promise<Doc[]> {
    if (!Number.isSafeInteger(count) || count < 0) throw new InputError("前後の件数は非負の整数で指定してください");
    if (!count) return [];
    if (!doc.conversation_id || doc.timestamp == null) throw new InputError("会話 ID または日時がないため前後を取得できません");
    const filter = ["conversation_id = " + JSON.stringify(doc.conversation_id),
      "timestamp " + (previous ? "<= " : ">= ") + doc.timestamp];
    // 同時刻の発言を含めて取得し、対象の反対側にある発言を除く。
    let limit = count + 1;
    for (;;) {
      const result = await request(target, "POST", indexPath(target, "/search"), {
        q: "", filter, limit, offset: 0, sort: [previous ? "timestamp:desc" : "timestamp:asc"],
        attributesToRetrieve: ["id", "source", "conversation_id", "message_id", "timestamp", "title",
          "cwd", "project", "question", "reply", "source_path", "source_member"],
      }) as { hits: Doc[] };
      const hits = result.hits;
      const anchor = hits.findIndex(hit => hit.id === doc.id);
      const neighbors = previous
        ? [...hits.slice(0, anchor).reverse(), ...hits.slice(anchor + 1).filter(hit => hit.timestamp !== doc.timestamp)]
        : hits.slice(anchor + 1);
      if (anchor >= 0 && (neighbors.length >= count || hits.length < limit)) {
        const selected = neighbors.slice(0, count);
        return previous ? selected.reverse() : selected;
      }
      if (hits.length < limit) throw new InputError("取得範囲内に対象の発言がありません");
      limit *= 2;
    }
  }
  const [left, right] = await Promise.all([side(true, before ?? context ?? 0), side(false, after ?? context ?? 0)]);
  return { before: left, after: right };
}
