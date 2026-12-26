# 会話検索の索引を使う側のコード

Pi・agy・ChatGPT の会話を Meilisearch の1つのインデックス（既定 `conversations`）に取り込み、検索の CLI（`session-search`）と MCP サーバーで検索する。インデックスの設定は1つ上の `meilisearch-settings.json` で、compose が当てる（「インデックスの設定」）。

| フォルダ | 中身 | 誰がどう使うか |
|---|---|---|
| `lib/` | Meilisearch への接続（`meilisearch.ts`）、検索の手順（`search.ts`）、一括送信の報告（`batches.ts`） | `chatgpt/` 以外のフォルダのコードが読み込む |
| `search/` | 検索の CLI `cli.ts`（`session-search` の本体） | Pi と agy が PATH の `session-search` で呼ぶ。入口は `~/.local/bin/session-search`（bash 用）と、Windows の `session-search.ps1`（PowerShell 用）。正本は `dot_local/bin/` |
| `mcp/` | 読み取り専用の MCP サーバー | Meilisearch と同じホストの compose（`compose.mcp.yaml`）。`containers/session-search/README.md` の「MCP サーバー」 |
| `pi/` | Pi の取り込み（拡張 `index.ts` と一括送信 `cli.ts`） | Pi が自動検出（下記） |
| `kishutsu/` | 過去に済んだ話を新しい考えや案として出した回答を見つける Pi 拡張 | `/kishutsu` で直前の回答を調べる。`/kishutsu on` で長い回答の後に自動で動く |
| `agy/` | agy の取り込み（フック `hook.ts` と一括送信 `cli.ts`） | agy の全体設定のフック（`dot_gemini/config/hooks.json.tmpl`） |
| `chatgpt/` | ChatGPT の取り込み（Python）。入力は `scripts/chatgpt-local-backup-v0.4.0.user.js` が出す ZIP か、それを展開したフォルダ | 手で実行する（「ChatGPT」） |

動かし方の決まり:

- chezmoi は `containers/` を配置しない。ここのコードはリポジトリの中で直接動かすので、コミット前の変更もすぐ効く。
- TypeScript は Node の型除去でそのまま動かす。Node 22.18 以降か 23.6 以降が要る。
- ChatGPT の取り込みだけは Python で、Meilisearch への接続も自分で持つ。
- Meilisearch への要求は1つにつき60秒で打ち切る。3xx の転送は追わない。

送る側は埋め込みを知らない。文書を送ると、Meilisearch が設定に従って Ollama に埋め込みを計算させる。

接続先の環境変数（MCP サーバー以外が共通で読む。MCP サーバーは compose から受け取り、鍵はファイルで読む）:

- `MEILISEARCH_URL`（既定 `http://127.0.0.1:7700`）と `MEILISEARCH_INDEX`（既定 `conversations`）。
- 鍵をかけた Meilisearch には `MEILISEARCH_API_KEY` に鍵を設定する。
- compose の `.env` はこれらのプロセスには渡らない。インデックス名を変えるときは、compose 側（`.env` か、compose を起動するシェル）と、Pi などを起動する環境の両方で `MEILISEARCH_INDEX` を設定する。

Meilisearch・Ollama の構成は `containers/session-search/README.md` を参照。

## 最近の会話と前後のやり取りを読む

| 目的 | CLI（`session-search` に続ける引数） | MCP のツールと引数 |
|---|---|---|
| 最近の会話を新しい順に、会話ごとに1件見る | `search` | `search {}` |
| 指定した会話を古い順に読む | `search --conversation ID` | `search {"conversation":"ID"}` |
| 会話の末尾から読む | `search --conversation ID --sort newest` | `search {"conversation":"ID","sort":"newest"}` |
| 指定したやり取りと前後2件ずつを読む | `show ID --context 2` | `fetch {"id":"ID","context":2}` |

検索語があるときは関連度順（`relevance`）が既定。`newest`（新しい順）か `oldest`（古い順）を指定すると、検索サービスの取得上限内で、関連度で選ばれた候補を統合してから日時順に並べる。全履歴を日時順にたどるには検索語を省略する。

前後の件数を別々に指定するには `context` の代わりに `before` と `after` を使う。片方だけならその側だけを取得する。MCP の `fetch` は指定時だけ対象の本文に加えて `before` と `after` の配列を古い順で返す。

## Pi 拡張の読み込み

chezmoi は `~/.pi/agent/extensions/session-search` からこの `client/` へのシンボリックリンクを配置する。Pi はリンク先の `package.json` の `pi.extensions` から取り込みと既出の確認の両方を読み込む。拡張を追加するときもここに入口を列挙する。実装の変更は再展開せずに `/reload` で反映できる。

旧方式からの移行時は `~/.pi/agent/settings.json` の `extensions` に残っているこのリポジトリの `client/pi` と `client/tsuzuki` の個別登録を取り除く。

## 既出の話を見つける（`/kishutsu`）

直前の回答を、別の推論が裏で過去の会話と照合する。似た考えや案が見つかると、当時の引用と結末を表示し、回答した AI に、それを踏まえて元の発言へ答え直させる。

```text
/kishutsu        直前の回答を今すぐ調べる
/kishutsu on     このセッションで、600文字以上の回答を終えるたびに自動で調べる。off で戻す
```

普段は動かない。検査を待たずに次の発言をしてもよく、検査中に次の回答が終われば順番に調べる。答え直した回答は自動では調べない。

- **調べる範囲**：索引にある全部の会話（Pi・agy・ChatGPT、全フォルダ）。今のセッションと、フォークで引き継いだ発言は除く。並行する別のセッションの話は対象になる。
- **モデル・送信先・費用**：今の会話で使っているモデルを、推論強度 `low` で使う。回答、その前の3往復、過去の会話の抜粋をそのモデルに送る。考えや案のある回答で1回40秒前後、累計3〜10万トークン（`gpt-6.3-astra` での実測）。なければ数秒で終わる。
- **誤報を減らす仕組み**：引用が原文と一致しない項目は捨てる。作業報告、操作説明、進行中の作業の手順は調べない。本人が続きとして持ち出した話や貼った文章を受けて話しているだけなら知らせない。
- 画面のない実行（サブエージェント、`pi -p`）では動かない。

### 確かめたこと（2026-12-26）

回答した時点より前の記録だけを使い、`gpt-6.3-astra` で調べた。

- 本人が「前にもやった」と指摘した回答5件：4件は計12回のうち10回で過去の記録を示した。残る1件は6回とも示さなかった。
- 普通の作業の回答5件（計7回）：知らせなし。
- 本人が続きとして始めた会話の回答8件：2件は知らせなし。6件では知らせが出て、続きを受けて話しただけの内容も混じった。続きへの指示を外すと8件すべてで出た。

当たり方はモデルで変わる。上の4件を2回ずつ調べると、`claude-opus-5-6` は8回中7回、`gpt-6.1-terra` は8回中4回で過去の記録を示した。普通の作業の回答5件では、どちらも知らせなし。

「なし」は、過去にないことの保証ではない。抽象的な話では、中心の主張ではなく一部だけが見つかることがある。

検索語を一度だけ決めて判定する方式では、同じ例の多くを見逃した。見つけた記録の言葉で探し直させることが効いている。

## インデックスの設定

設定の正本は `containers/session-search/meilisearch-settings.json`。`docker compose up -d` のたびに、サービス `meilisearch-settings` が次を行って終わる。

1. 実験機能 `multimodal` と `compositeEmbedders` を有効にする。
2. 設定を JSON の内容で上書きし、反映を待つ。インデックスがなければ、このとき作られる。

失敗すると、このサービスは 0 以外の終了コードで終わり、理由をログに出す（`docker compose logs meilisearch-settings`）。設定が同じなら埋め込みは作り直されないので、毎回当ててよい。Meilisearch 側で同じ項目を手で変えても、次の `docker compose up` で戻る。

主キーは、文書を送る側（拡張・CLI・agy のフックと CLI・ChatGPT の取り込み）が送信の URL に `?primaryKey=id` を付けて決める。インデックスに主キーがまだないときだけ効く。文書には `id` を含む項目が3つ（`id`、`conversation_id`、`message_id`）あり、主キーの推定に任せると失敗する。設定より先に文書が届いてインデックスができた場合も、後から設定を当てるときに埋め込みが作られる。ただし、そのときモデルが登録されていないと、設定のタスクが失敗する。モデルを登録してから `docker compose up meilisearch-settings` で当て直す。

### 埋め込み

Ruri v3 の使い方に合わせ、文書は「検索文書: 」、検索クエリは「検索クエリ: 」を先頭に付けて埋め込む。Meilisearch の通常の `documentTemplate` ではクエリに接頭辞を付けられないため、実験機能 `multimodal` の `indexingFragments` と `searchFragments` を使う。文書と検索文で別の Ollama を呼ぶために、実験機能 `compositeEmbedders` の `composite` も使う。検索では組み込みの hybrid 検索をそのまま使える。検索の CLI と MCP サーバーは、使う埋め込み設定の名前（今は `ruri`）をインデックスの設定から読む。

埋め込むのは返答の先頭12,000字と、質問の先頭2,000字。返答が長くても質問が埋め込みから消えないよう、別々に切り詰める。合計14,000字は、Ruri の上限8,192トークンに収めるための値である。測定したコードや記号の多い文章は1文字あたり約0.50〜0.54トークンで、14,000字なら約7,600トークンになる。base64 のようにこれより密な文字列が多いと上限を超えることがあり、その場合はその会話の文書がすべて失敗する。切り詰めは埋め込みだけで、文字検索は全文が対象になる。

`indexingEmbedder` の `url`、`request`、`response` を変えると全文書の、`indexingFragments` を変えると出力が変わる文書の埋め込みを作り直す。CPU では数時間以上かかる。`searchEmbedder` は変えても作り直さない（`containers/session-search/README.md` の「埋め込み設定を変えるとき」）。別のモデルに替えるときは、両方の `request.model` と `dimensions`、両方の接頭辞、切り詰める字数と、`containers/session-search/compose.yaml` の `embed-search` の `entrypoint` の最後の引数（起動時に読み込むモデル名）をまとめて書き換える。

## Pi

Pi の拡張（`client/pi/`）が、Pi の応答が終わるたび（`agent_settled`）に、今のセッションファイルの文書をすべて送る。内容の変わらない文書は埋め込みを作り直さない。

- 今のセッションファイルの場所を問わず送る。サブエージェントはセッションを保存せず、この拡張も読み込まない。
- 作業は止めない。送信は裏で行い、失敗したらフッターの状態表示に「索引: 失敗 <理由>」を出す。次に成功すると消える。
- 前に送った分を Meilisearch が処理している間も、次の応答の分はすぐ送る。Meilisearch は受け付けた順に処理する。
- セッションを終えるとき（終了、切り替え、再読み込み）は、送信中と送信待ちの分を最大3秒待ってから終える。Meilisearch の処理の完了は待たない。待ちきれなかった分は、そのセッションで次に応答が終わったときか、CLI で送られる。

### まとめて送る

```text
node containers/session-search/client/pi/cli.ts [セッション.jsonl ...]
```

- 引数を省くと `<Pi のフォルダ>/sessions/<作業フォルダ>/<セッション>.jsonl` をすべて読む。Pi のフォルダは環境変数 `PI_CODING_AGENT_DIR`、なければ `~/.pi/agent`。引数には任意の場所のセッションファイルを指定できる。セッションの見出し行がないファイルは、失敗ではなくスキップとして数える。
- セッションごとに送信し、失敗しても次を続ける。送信後、最後のタスクが終わるのを待って全タスクの状態を調べ、成功以外は失敗として報告する。未完了のタスクを待ち直すことはしない。
- `sent <会話> task=<番号> docs=<件数>`、`wait task=<番号> conversations=<件数>`、`ok <会話> docs=<件数>` を標準出力に、失敗は `failed <会話> [task=<番号>]: <理由>` を標準エラーに出す。最後に要約の JSON（`conversations`、`documents`、`skipped`、`failed`）を出す。失敗がなければ終了コード 0、あれば 1。

## agy

agy の会話一覧 `~/.gemini/antigravity-cli/conversation_summaries.db` の `conversation_summaries` 表と、会話ごとの記録 `~/.gemini/antigravity-cli/brain/<会話ID>/.system_generated/logs/transcript_full.jsonl` を読む。

- 会話の本体は `conversations/<会話ID>.db` で、agy はこれで会話を再開する。中身は protobuf なので読まず、agy が本体から書き出す記録を読む。その代わり、記録が本体のステップの一部を欠くことと、巻き戻した枝の古い行を残していることを受け入れる（「文書」節）。
- 同じフォルダの `transcript.jsonl` は、長い項目を切り詰めた版なので読まない。
- 送るのは、agy CLI のメインの会話でステップのあるものだけ。次の会話は送らず、`skipped` に数える。
  - サブエージェントの会話（会話一覧の `parent_conversation_id` が空でない）
  - Antigravity のデスクトップ版の会話（同じ一覧に載る。`app_data_dir` が `antigravity-cli` でない）
  - ステップの無い会話（`step_count` が 0。記録も作られない）
- 送るはずの会話に記録が無いことと、会話一覧に無い会話 ID は失敗にする。agy が記録や一覧の書き方を変えたことを知らせるため。ただし、一覧の値の意味（`app_data_dir` の値など）が変わると、失敗にならずに全部が `skipped` になる。
- `title` と `cwd` は会話一覧から取る（`cwd` は `workspace_uris` の先頭。file URI ならパスにする）。
- 検索の CLI は、agy がコマンドの環境に設定する `ANTIGRAVITY_CONVERSATION_ID`（実行中の会話の ID）の会話を結果から除く（Pi の `PI_SESSION_ID` と同じ）。MCP サーバーには除く仕組みが無い。
- 会話一覧は WAL 形式の SQLite なので、agy が動いていないときに読むと、読むだけでも `conversation_summaries.db-shm` と `-wal` が残る。agy 自身が開いても作るファイルで、害は無い。

### ループが終わるたびに送る

agy の全体設定のフック（`~/.gemini/config/hooks.json`）が、agy のループが終わるたび（`Stop`）にリポジトリの `containers/session-search/client/agy/hook.ts` を起動する。止めるときは、`dot_gemini/config/hooks.json.tmpl` の `session-search` に `"enabled": false` を足して `chezmoi apply` する（`hooks.md` の Hook Spec Fields）。

- フックは agy のループを止めるので、`hook.ts` は会話 ID を受け取ると、送信を切り離した子プロセスに任せてすぐ `{}` を返す。
- 子プロセスはその会話の文書をすべて送り、Meilisearch の処理が終わるのを最大60秒待つ。それでも処理中なら、何も書かずに待つのをやめる。そのため、60秒を過ぎてから失敗したタスクは記録されない。子プロセスは送信と60秒の待ちを合わせた時間より長くは残らないが、同時に動く子プロセスの数は抑えない。
- `Stop` は、バックグラウンドのタスクを待つ間など、1つのユーザー発言の途中でも起きる（観測）。そのときはその時点までの返答を送り、次の `Stop` で置き換わる。
- サブエージェントのループが終わったときも起動されるが、何も送らない。
- 失敗は画面に出せない（agy の `Stop` フックの出力では表示できない）。代わりに `~/.gemini/antigravity-cli/session-search-hook.log` へ「時刻 failed <会話 ID、または会話一覧のパス> [task=<番号>]: <理由>」を1行追記する。成功しても前の失敗の行は消えず、ファイルを消す仕組みも無いので、要らなくなったら手で消す。成功や待機中であることは書かないので、ログが空でもフックが動いているとは限らない。
- フック自身の失敗（入力が読めない、子プロセスを起動できない）は、標準エラーに理由を出して終了コード 1 で終わる。agy はこれを記録して続ける（`hooks.md` の Error Handling）。agy がフックを読み込んだかは、agy のログ（`~/.gemini/antigravity-cli/log/cli-*.log`）の `loaded <件数> named hooks from <件数> hooks.json file(s)` の行で分かる。
- 毎回会話全体を送るので、失敗した分は、その会話で次にループが終わったときか、まとめて送るときに送られる。
- 同じ会話の送信が重なると、先に読んだ内容が後から届いて上書きすることがある。その会話で次にループが終わったときか、まとめて送るときに直る。

### まとめて送る

```text
node containers/session-search/client/agy/cli.ts
```

- 会話一覧の会話をすべて調べ、上の条件に当たる会話を送る。引数は取らない。
- リポジトリの作業ディレクトリで実行する（どこからでも絶対パスで実行できる）。
- 出力、報告、終了コードは Pi の `cli.ts` と同じ（どちらも `lib/batches.ts` が出す。ラベルは会話 ID）。会話一覧が読めなければ、その失敗を1件報告する。

## ChatGPT

```text
python -B containers/session-search/client/chatgpt/import_chatgpt_meilisearch.py <バックアップのZIP> <展開済みフォルダ>
```

Python 3.10 以上の標準ライブラリだけを使う。リポジトリの作業ディレクトリで実行する。`<バックアップのZIP>` は抽出スクリプトが保存した ZIP、`<展開済みフォルダ>` はそれを展開したフォルダのパスに置き換える。どちらか一方だけでもよい。

- `chatgpt_export.py`: ZIP・展開済みフォルダから会話を読む独立モジュール。検索サービスに依存しない。
- `meilisearch_conversations.py`: 送信と報告を決める部品。
- ZIP とフォルダを複数指定できる。フォルダは任意の深さの `conversation.json` を読む。同じ会話が複数あれば、`update_time`（ない、0、または日時として読めなければ `create_time`）が新しい方を使う。同じなら `__local_exported_at` が新しい方、それも同じなら先に見つけた方（入力の指定順、同じ入力の中ではパスの名前順）を使う。`conversation.json` が1つもない入力は失敗として報告する。
- 読めないフォルダ（権限がないなど）や ZIP は、その入力を失敗として報告し、他の入力の処理を続ける。ZIP の `backup-manifest.json` だけが読めない場合は、それを失敗として報告したうえで、`project` なしで会話を取り込む。
- `--meili-url` と `--index` で接続先を変えられる。省くと環境変数 `MEILISEARCH_URL` と `MEILISEARCH_INDEX`、それもなければ `http://127.0.0.1:7700` と `conversations`。

## ChatGPT の送信と報告

`--dry-run` は Meilisearch に接続せず、変換だけを行う。各会話について `converted <会話> docs=<件数>` を出し、読めなかった会話は通常と同じく `failed` として出す。

会話ごとに文書を送り、Meilisearch が処理を終えるまで待ってから次へ進む。出力は次のとおり。

- 標準出力 `wait <会話> task=<番号> docs=<件数>`: 送信して処理を待っている。埋め込みを CPU で計算すると、長い会話では数分かかる。番号は Meilisearch のタスク番号で、`GET /tasks/<番号>` で状態を見られる。
- 標準出力 `ok <会話> docs=<件数>`: 取り込んだ。
- 標準エラー `failed <会話> [task=<番号>]: <理由>`: その会話は失敗した。
- 標準エラー `aborted during <処理中の会話> [task=<番号>]: <理由>`: 中止した。タスクの状態を取得できなくなった場合も、そのタスクの成否が分からないので中止する。
- 最後に要約の JSON（`dry_run`、`conversations`、`documents`、`skipped`、`failed`）を標準出力に出す。ChatGPT の取り込みでは、標準出力が UTF-8 でなければ、JSON 内の非 ASCII 文字は `\uXXXX` で出す。それ以外の行で出力先の文字コードにない文字は `\xXX` などに置き換えて表示する。

| 終了コード | 意味 |
|---|---|
| 0 | 失敗した会話がない |
| 1 | 失敗した会話がある。他の会話は処理を続けたが、成功した会話が1つもないこともある |
| 2 | Meilisearch に接続できなくなった、または送信が受け付けられたか・タスクがどうなったかが分からなくなった（送信への 5xx 応答、タスク状態の取得失敗など）ので中止した |

`--dry-run` でも同じ終了コードを返すが、この場合の成功は変換できたことだけを意味する。

失敗した会話の文書は、その回には1件も追加されない。前の実行で入った文書は残る。原因を直して同じコマンドを再実行すれば、全文書を送り直す。送信と待機は全会話について繰り返すが、内容の変わらない文書は埋め込みを作り直さないので、時間のかかる埋め込みの計算は変わった文書の分だけになる。送信中に中断した場合も同じく再実行すればよい。中断の直前に受け付けられたタスクは Meilisearch 側で処理が続くことがある。

## 文書

1文書は、ユーザー発言1つと、それに答える AI の本文を連結したもの。Pi の文書の形は `client/pi/documents.ts` だけが、agy の文書の形は `client/agy/documents.ts` だけが決める。ツール出力、思考、ツール呼び出し、拡張機能が差し込んだ発言（Pi の `custom_message`）、agy のシステムの発言と圧縮の要約は含めない。

| 項目 | 内容 |
|---|---|
| `id` | `pi_<セッションID>_<発言ID>`、`agy_<会話ID>_<step 番号>`、または `chatgpt_<会話ID>_<発言ID>` |
| `source` | `pi`、`agy`、または `chatgpt` |
| `conversation_id`, `message_id` | セッションまたは会話の ID と、ユーザー発言の ID。agy の発言には ID が無いので `<会話ID>_<step 番号>` とする。検索側は `source`・`message_id`・`timestamp` が同じ文書を同じ発言のコピーとみなすが、step 番号は会話をまたぐと重なるので、会話 ID を含める |
| `timestamp` | ユーザー発言の時刻（Unix エポックからのミリ秒）。記録がなければ省く |
| `question`, `reply` | ユーザー発言と、AI の本文（複数の応答を空行で連結） |
| `title` | Pi はセッション名、agy は会話一覧の題名、ChatGPT は会話タイトル。なければ省く |
| `cwd` | Pi の作業フォルダ（記録された文字列のまま）。agy は会話一覧の先頭の作業フォルダ（file URI ならパスにしたもの） |
| `project` | ChatGPT の ZIP に記録されたプロジェクト名。展開済みフォルダでは省く |
| `source_path`, `source_member` | 元のファイルの絶対パスと、ZIP 内のパス（ZIP のときだけ） |

- Pi の返答は、各 AI 発言から親をたどって最も近いユーザー発言のものとする。分岐して使われなかった枝の返答も同じ文書に入る。
- agy の返答は、記録を `step_index` 順に並べたとき、直前にあるユーザー発言（`USER_INPUT`）のものとする。記録の行は `step_index` 順に書かれるとは限らない（前後の行の入れ替わりが複数の会話にある）。巻き戻すと、同じ `step_index` が別の種類の行で書き直されることもある（観測は1会話）。そこで、種類を問わず `step_index` ごとに後に書かれた行を使う。巻き戻した後にまだ書き直されていない古い行は残り、その位置の直前のユーザー発言の返答に入る。古い行にユーザー発言があれば、それも返答付きの別の文書として残る。質問は `<USER_REQUEST>` の中身だけで、スラッシュコマンドの展開などは含めない。
- ChatGPT は抽出スクリプトの Markdown と同じ規則で、表示中の分岐を選び、本文を取り出す。`current_node` がないか `mapping` に見つからなければ、`create_time` が最も新しい末端の発言を使う。`create_time` が数値でない場合（これまでのエクスポートでは見つかっていない）は、選ぶ末端が抽出スクリプトと異なることがある。ツール宛ての発言、ツールの出力、思考は読取モジュールの `visible()` で除く。画像は含めない。
- Pi のセッションファイルと agy の記録は、改行で終わっていない最後の行（書き込み中の行）だけは読めなくてもよい。それ以外の行が読めなければ、そのセッションを失敗にする。
- agy の記録で、ユーザー発言が `<USER_REQUEST>` で包まれていない、ユーザー発言が1つも無い、文書に使う種類（`USER_INPUT` と `PLANNER_RESPONSE`）の行の `step_index` が整数でない、のどれかに当たれば、その会話を失敗にする（agy の形式が変わったことを知らせる）。他の種類の行は読み飛ばす。
- agy の記録には、会話の本体にあるステップが欠けていることがある。欠けたまま文書にする。2026-12-10 の一括取り込みの時点では、メインの会話 28 件で、会話一覧のステップ数の合計 5,595 に対して、記録にある `step_index` は 5,427 種類。差のうち 145 は1会話（先頭の 144 と途中の 1。その会話の文書は2件しかできない）で、残りは 16 会話に数件ずつ散る。agy 1.5.22 で、取り消し・中断したステップが記録から漏れる不具合が直っている。
- ChatGPT の `mapping` がない会話は失敗にする（抽出スクリプトは空の Markdown を作る）。
- 返答のないユーザー発言は文書にしない。分岐の切り替えなどで消えた発言の文書は削除しない。
- Pi の分岐（fork）したセッションは親の発言をコピーして持つので、同じやり取りが別の `id` で二重に入る。
- 古い ChatGPT のエクスポートを後から取り込むと、同じ発言の文書が古い内容で上書きされる。

## 検査

```text
python -B -m unittest discover -s containers/session-search/client/chatgpt -p 'test_*.py' -v
python -B -m unittest discover -s containers/session-search/client/search -p 'test_session*.py' -v
node --test 'containers/session-search/client/*/*.test.ts'
(cd containers/session-search/client/mcp && npm test)
node --test scripts/test_chatgpt_backup.cjs
```

外部サーバーには接続しない。一時ファイルは Windows では `~/AppData/Local/Temp/pi/`、それ以外では `/tmp/pi/` 以下に置く。
