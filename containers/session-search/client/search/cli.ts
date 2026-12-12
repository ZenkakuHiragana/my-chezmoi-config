// 会話検索の索引を検索・表示する CLI（session-search）。Pi と agy は PATH の入口 ~/.local/bin/session-search（bash 用）か session-search.ps1（PowerShell 用）からこれを呼ぶ。
// 検索の手順は ../lib/search.ts を MCP サーバーと共有する。ここは引数、出力の形、メッセージだけを決める。
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { targetFromEnv } from "../lib/meilisearch.ts";
import { getDocument, InputError, NotFoundError, search, surrounding, type Doc } from "../lib/search.ts";

const help = String.raw`使い方:
  session-search search [QUERY ...] [オプション]
  session-search show [--full] [--pick N,N,...] [--context N | --before N --after N] [ID ...]
  session-search --help

過去の会話を検索・表示する。

search [QUERY ...]
  QUERY に合うやり取りの ID、日時、出典、題名や作業フォルダ、
  発言・返答の抜粋を表示する。
  QUERY を省略すると、会話ごとに直近のやり取りを新しい順に表示する（--conversation 指定時は古い順）。
  空白を含む QUERY は引用符で囲む。同じ引数は一つにまとめ、異なるクエリを独立検索する。
  複数クエリは順位ごとに引数順で交互に拾い、同じ会話・コピーをまとめる。
  --conversation 時は同じ ID だけをまとめる。検索語は「検索: [...]」に示す。
  複数クエリでは各検索をサービス設定の取得上限まで取得してから統合する。
  複数クエリの --limit と --offset は統合後の一覧に適用する。

  --conversation ID   指定したやり取りと同じ会話に絞る。会話の ID（Pi の PI_SESSION_ID、agy の ANTIGRAVITY_CONVERSATION_ID などの UUID）も渡せる。
                      QUERY に '' を渡すと、会話を古い順に表示する。
  --since YYYY-MM-DD  この日以降に絞る（ローカル日付）。
  --until YYYY-MM-DD  この日以前に絞る（指定した日を含む）。
  --sort relevance|newest|oldest
                      並び順。既定は検索語ありで relevance、検索語なしで newest（--conversation 指定時は oldest）。
                      日時順は、サービスの取得上限内の候補を日時で並べ替える。relevance には検索語が必要。
  --limit N           表示する最大件数（既定: 5）。
  --offset N          先頭から飛ばす件数（既定: 0）。
                      続きは、前回の --offset と --limit の和を指定する。
                      「取得できる検索結果はここまでです」が末尾を示す。
                      「重複する結果のみ」の範囲は飛ばして次へ進める。
  --                  以降の引数を QUERY として扱う。

  ID は検索結果の各項目の先頭に表示される値。
  [番号] は今回表示された一覧内の位置（1始まり）。ページごとに1へ戻る。
  --conversation にも show にも、この ID をそのまま渡せる。

show [--full] [--pick N,N,...] [--context N | --before N --after N] [ID ...]
  指定したやり取りの発言・返答と、元の記録の場所を表示する。
  ID を省略すると、標準入力から検索結果または1行1件の ID を読む。
  --context N         同じ会話の前後 N 件ずつも表示する。--before、--after とは併用不可。
  --before N          直前の N 件も表示する。
  --after N           直後の N 件も表示する。
  --full              長い本文を省略せずに表示する。
  --pick N,N,...      標準入力の一覧から、指定した位置の項目だけを読む。
                      例: --pick 2,5,8。指定順に表示し、重複番号は一度だけ読む。
                      空行・字下げ行は数えない。表示番号ではなく項目順で選ぶ。
                      ID 引数とは併用不可。範囲外は取得前にエラーにする。

例:
  session-search search '検索語' --limit 3
  session-search search --sort newest --limit 10
  session-search show ID
  session-search search '' --conversation ID --offset 10 --limit 5
  session-search search '検索語' --limit 1 | session-search show
  session-search search '認知負荷' '認知的負荷' --limit 15 | tee FILE
  # 保存した一覧を見て、存在する番号を選ぶ（例: 2番と5番）
  cat FILE | session-search show --pick 2,5

  FILE は一覧を保存する一時ファイルのパス。例は bash と PowerShell のどちらでも動く。ただし Windows PowerShell 5.1 は空の引数 '' を渡せないので、
  QUERY に '' を渡す例は動かない。

-h, --help            この説明を表示する。サブコマンドの直後でも指定できる。

環境変数:
  MEILISEARCH_URL    Meilisearch の URL（既定: http://127.0.0.1:7700）。
  MEILISEARCH_INDEX  インデックス名（既定: conversations）。
  MEILISEARCH_API_KEY  Meilisearch の API キー。設定してあれば要求に付ける。
  PI_SESSION_ID、ANTIGRAVITY_CONVERSATION_ID
                      実行中の会話（Pi のセッション、agy の会話）の ID。Pi と agy が設定する。
                      設定してあれば、--conversation を付けない検索の結果から除く。両方あれば両方除く。
  意味検索に使う埋め込み設定は、インデックスの設定から読む。
`;

class UsageError extends Error {}
const usage = (message: string): never => { throw new UsageError(message + "。--help を参照してください。"); };
const report = (message: string) => process.stderr.write("session-search: " + message + "\n");
const oneLine = (text: string) => text.replace(/[\u0000-\u001f\u007f]+/g, " ");
const target = targetFromEnv();

function header(doc: Doc, position?: number): string {
  let time = "日時不明";
  if (typeof doc.timestamp === "number") {
    const d = new Date(doc.timestamp);
    const pad = (n: number) => String(n).padStart(2, "0");
    time = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate())
      + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  return [doc.id, ...(position === undefined ? [] : ["[" + position + "]"]), time, doc.source,
    ...(doc.title ? ["「" + oneLine(doc.title) + "」"] : []),
    ...[doc.project, doc.cwd].filter((value): value is string => !!value).map(oneLine)].join("  ");
}

function integer(text: string, min: number, option: string): number {
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n < min) usage(option + " は " + min + " 以上の整数です");
  return n;
}

const EMPTY_MESSAGES = {
  duplicates: "この範囲は重複する結果のみです",
  end: "取得できる検索結果はここまでです",
  none: "該当するやり取りはありません",
};

type SearchOptions = { conversation?: string; since?: string; until?: string; sort?: string; limit: string; offset: string };

const SORTS = ["relevance", "newest", "oldest"] as const;
type Sort = (typeof SORTS)[number];

async function searchCommand(options: SearchOptions, queries: string[]): Promise<void> {
  if (options.sort !== undefined && !(SORTS as readonly string[]).includes(options.sort))
    usage("--sort は relevance、newest、oldest のいずれかです");
  const sort = options.sort as Sort | undefined;
  const outcome = await search(target, {
    queries, conversation: options.conversation, since: options.since, until: options.until, sort,
    limit: integer(options.limit, 1, "--limit"), offset: integer(options.offset, 0, "--offset"),
    // 実行中の会話は文脈に既にあるので結果から除く。両方あるときはどちらが実行中の会話か区別できないので、両方除く。
    exclude: [process.env.PI_SESSION_ID, process.env.ANTIGRAVITY_CONVERSATION_ID].filter((id): id is string => !!id),
  });
  process.stdout.write(outcome.entries.map(({ hit, queries: matched }, i) => header(hit, i + 1)
    + (outcome.multiple ? "\n  検索: " + oneLine(JSON.stringify(matched)) : "")
    + "\n  Q: " + oneLine(hit._formatted?.question ?? "")
    + "\n  A: " + oneLine(hit._formatted?.reply ?? "") + "\n").join(""));
  if (outcome.empty) report(EMPTY_MESSAGES[outcome.empty]);
}

type ShowOptions = { full?: boolean; pick?: string; context?: string; before?: string; after?: string };

async function showCommand(options: ShowOptions, args: string[]): Promise<void> {
  if (options.pick !== undefined && args.length) usage("--pick と ID 引数は併用できません");
  if (options.pick !== undefined && !/^[1-9]\d*(,[1-9]\d*)*$/.test(options.pick))
    usage("--pick は1始まりの整数をカンマで区切って指定してください");
  if (options.context && (options.before || options.after)) usage("--context と --before・--after は併用できません");
  const range = {
    context: options.context ? integer(options.context, 0, "--context") : undefined,
    before: options.before ? integer(options.before, 0, "--before") : undefined,
    after: options.after ? integer(options.after, 0, "--after") : undefined,
  };
  let ids = args.length ? args : readFileSync(0, "utf8").split(/\r?\n/)
    .filter((line) => /^\S/.test(line)).map((line) => line.split(/\s/)[0]);
  if (options.pick !== undefined) {
    const positions = [...new Set(options.pick.split(",").map(Number))];
    if (positions.some((position) => !Number.isSafeInteger(position) || position > ids.length))
      usage("--pick の番号が標準入力の一覧（" + ids.length + "件）の範囲外です");
    ids = positions.map((position) => ids[position - 1]);
  }
  const cut = (text: string, n: number) => {
    if (options.full) return text;
    const chars = Array.from(text);
    return chars.length <= n ? text : chars.slice(0, n).join("")
      + "\n…（以下 " + (chars.length - n) + " 字を省略。全文は --full）";
  };
  const fields = "id,source,conversation_id,message_id,timestamp,title,cwd,project,question,reply,source_path,source_member";
  let separator = "";
  for (const id of ids) {
    try {
      const center = await getDocument(target, id, fields);
      const { before, after } = await surrounding(target, center, range);
      for (const doc of [...before, center, ...after]) {
        process.stdout.write(separator + [
          "===== " + header(doc),
          "元ログ: " + doc.source_path + (doc.source_member ? " の " + doc.source_member : "")
            + "（発言 ID " + doc.message_id + "）",
          "--- Q", cut(doc.question ?? "", 2000), "--- A", cut(doc.reply ?? "", 4000),
        ].join("\n") + "\n");
        separator = "\n";
      }
    } catch (error) {
      // 「見つかりません」は id を含む。それ以外は、どの id で失敗したかを前に付ける。
      report(error instanceof NotFoundError ? error.message : id + ": " + (error instanceof Error ? error.message : String(error)));
      process.exitCode = 1;
    }
  }
}

const SEARCH_OPTIONS = {
  conversation: { type: "string" }, since: { type: "string" }, until: { type: "string" }, sort: { type: "string" },
  limit: { type: "string", default: "5" }, offset: { type: "string", default: "0" },
} as const;
const SHOW_OPTIONS = { context: { type: "string" }, before: { type: "string" }, after: { type: "string" }, full: { type: "boolean" }, pick: { type: "string" } } as const;

function parseCommand(args: string[], options: typeof SEARCH_OPTIONS | typeof SHOW_OPTIONS) {
  try {
    return parseArgs({ args, options: { ...options, help: { type: "boolean", short: "h" } }, allowPositionals: true });
  } catch (error) {
    return usage((error as Error).message);
  }
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "--help" || command === "-h") {
    process.stdout.write(help);
    return;
  }
  if (command !== "search" && command !== "show") usage("search か show を指定してください");
  const { values, positionals } = parseCommand(args, command === "search" ? SEARCH_OPTIONS : SHOW_OPTIONS);
  if (values.help) {
    process.stdout.write(help);
    return;
  }
  for (const [name, value] of Object.entries(values)) {
    if (value === "") usage("--" + name + " に値が必要です");
  }
  if (command === "search") await searchCommand(values as SearchOptions, positionals);
  else await showCommand(values as ShowOptions, positionals);
}

main().catch((error) => {
  // 検索の指定の誤り（文書が無いことを除く）は、引数の誤りと同じく --help を案内して終了コード 2。それ以外は 1。
  if (error instanceof InputError && !(error instanceof NotFoundError)) error = new UsageError(error.message + "。--help を参照してください。");
  report(error instanceof Error ? error.message : String(error));
  process.exitCode = error instanceof UsageError ? 2 : 1;
});
