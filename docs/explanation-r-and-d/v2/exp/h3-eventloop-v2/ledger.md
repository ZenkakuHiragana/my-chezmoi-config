# 根拠の台帳

## 1. 実物と一次資料

- 実物：Node.js v26.7.0（Windows 11 / MINGW64, x86_64）、libuv 1.52.1、V8 14.6.202.34-node.28
- 一次資料：
  - 実行中バイナリに埋め込まれた lib ソース（process.binding('natives') からダンプ → src/）
    - src/internal__process__task_queues.js（processTicksAndRejections, runNextTicks, nextTick, queueMicrotask）
    - src/internal__timers.js（processTimers, listOnTimeout, processImmediate, TIMEOUT_MAX, after<1→1）
    - src/internal__modules__run_main.js（ESM エントリは async 関数内の await 後に評価）
    - src/internal__modules__esm__module_job.js（module.evaluate）
  - 公式文書（nodejs.org から取得 → docs/）
    - docs/eventloop.html（The Node.js Event Loop）
    - docs/nexttick.html（Understanding process.nextTick()）
    - docs/process.html, docs/timers.html（API 文書）
- 直接観測できない内部量：libuv のフェーズ遷移そのもの、poll の待機時間、V8 マイクロタスクキューの長さ。→ コールバックの実行順と時刻（performance.now）から間接観測する。

## 2. 操作モデル（実測前に固定）

状態変数：
- S: 実行中の JS（コールスタック）。1 つのコールバックは最後まで走り切る（割り込みなし）。
- T: nextTick キュー（Node の JS 側 FixedQueue）
- M: マイクロタスクキュー（V8。Promise の反応ジョブ、await の再開、queueMicrotask）
- libuv ループのフェーズ：timers → pending → idle/prepare → poll(I/O 完了の受け取り・待機) → check(setImmediate) → close → (timers へ)
- タイマー：期限（登録時刻 + 遅延）。遅延 0 は 1ms に丸め。

遷移規則：
- R1 走り切り：JS 実行中はループは次へ進めない。期限が来たタイマーも、完了した I/O も「待ち」に積まれるだけ。
- R2 マクロタスク後の排出：Node が JS コールバック（メインスクリプト本体、各タイマー、各 immediate、各 I/O コールバック）を 1 つ呼び終えるたびに、T を全部 → M を全部 → まだ T があれば繰り返す。
- R3 マイクロタスク実行中の追加：M の排出中に追加された M は同じ排出の中で続けて実行される。T は M の排出が終わってから。
- R4 ESM：ESM のエントリは async 関数の await 後（＝マイクロタスクの中）で評価される → トップレベルで登録した Promise.then は nextTick より先（R3 の帰結）。
- R5 タイマー：期限は「最短の実行時刻」。実際は「期限を過ぎた後、ループが timers フェーズに来たとき」。
- R6 setTimeout0 vs setImmediate：メインからは、ループ開始時に 1ms 経過済みかで変わる（非決定）。I/O コールバック内からは poll → check が先に来るので常に immediate が先。
- R7 I/O：完了検知はバックグラウンド（OS/スレッドプール）でも、JS コールバックは poll フェーズでメインスレッドが呼ぶ。R1 によりブロック中は呼ばれない。
- R8 async/await：最初の await までは同期。await の後続は M に積まれる。await 非 Promise / ネイティブ Promise は 1 段。async 関数が Promise を return すると呼び出し側の then は追加 2 段遅れる。
- R9 飢餓：M や T を再帰的に積み続けるとループは進まずタイマーも I/O も止まる。チャンク分割はマクロタスク（setImmediate / setTimeout）で区切らないと効かない。

## 3. 区別格子と事前予測（実測前に固定）

| ID | 条件 | 予測 |
|---|---|---|
| G1 | CJS 同期: log, setTimeout0, setImmediate, Promise.then, nextTick, log | sync1 sync2 nextTick promise → (timeout/immediate 順は非決定) |
| G2 | G1 を ESM(.mjs) で | sync1 sync2 promise nextTick → (timeout/immediate 非決定) |
| G3 | メインから setTimeout0 vs setImmediate を 200 回 (CJS / ESM) | 両順序が出る（比率は環境依存） |
| G4 | fs コールバック内で setTimeout0 vs setImmediate を 200 回 | 常に immediate 先 |
| G5 | setTimeout コールバック内で setTimeout0 vs setImmediate | 常に immediate 先（timers→check が同一周回） |
| G6 | 同期ループ 200ms 中に setTimeout10 / fs.stat 完了 / setInterval10 | timeout は約 200ms 遅れ、stat cb もブロック終了後。timeout が先、stat 後。interval はブロック中 0 回 |
| G7 | ブロック量 0/50/100/200ms で timeout10 の実行時刻 | ≈ max(10, block) |
| G8 | 2 つの setTimeout0 それぞれで Promise.then | t1 p1 t2 p2 |
| G9 | async 関数: s, a1, await null, a2; Promise.then p; e | s a1 e a2 p |
| G10 | async 関数が Promise を return vs 値を return と then チェーンの競争 | return Promise は 2 段遅れ |
| G11 | Promise.then 内で nextTick と Promise.then | 内側 Promise が nextTick より先 (CJS でも) |
| G12 | ESM の setTimeout コールバック内で nextTick vs Promise | nextTick 先 |
| G13 | 再帰マイクロタスク 200ms vs setTimeout0 | timeout は再帰終了まで走らない |
| G14 | 介入：200ms 仕事を (a)一括 (b)await Promise.resolve() 分割 (c)setImmediate 分割 (d)Worker で、setInterval10 の発火数・最大遅延 | (a)(b) ほぼ 0 回・大遅延、(c)(d) 発火数多い・遅延小 |
| G15 | 差分テスト：分割版の結果＝一括版（空配列、1 要素、チャンク境界、非整除、負数/NaN 混入） | 一致 |
| G16 | TLA：.mjs で TLA 可、.cjs で SyntaxError、未解決 TLA は終了コード 13 | 予測通り |
| G17 | setTimeout(A,1); setTimeout(B,0) | A B（0→1 丸め・同一リスト挿入順） |
| G18 | ESM トップレベル await 後の nextTick vs Promise | await 後もマイクロタスク内 → promise 先 |

## 4. 実測結果

| ID | 実測（Node v26.7.0 / Windows） | 判定 | 根拠区分 |
|---|---|---|---|
| G1 | sync 1, sync 2, nextTick, promise.then（20/20 回同順）→ timeout/immediate | 一致 | 実物観測 |
| G2 | sync 1, sync 2, promise.then, nextTick（20/20） | 一致 | 実物観測＋一次資料（process 文書 "queueMicrotask() vs. process.nextTick()"） |
| G3 | CJS: timeout先 4 / immediate先 96（n=100）; ESM: 3 / 97 | 一致（両順序が出る） | 実物観測＋一次資料（event loop 文書 "non-deterministic"） |
| G4 | fs.stat 内: immediate 先 100/100 | 一致 | 実物観測＋一次資料 |
| G5 | setTimeout 内: immediate 先 100/100。setImmediate 内（G5b）: timeout 先 5 / immediate 先 95（非決定） | 一致 | 実物観測 |
| G6 | block=200: ループ終了 200.1ms → timeout(10ms) 202.7〜203.1ms → fs.stat 202.8〜203.2ms。interval はブロック中 0 回、終了後 1 回目 ≈202.8ms（5 回反復）。block=0 では stat 3.2ms, timeout 20.7ms | 一致 | 実物観測 |
| G7 | block 0/50/100/200 → timeout 20.7/53.1/103.2/203.0ms | 一致 | 実物観測 |
| G8 | timeout 1, promise in 1, timeout 2, promise in 2 | 一致 | 実物観測＋一次資料（listOnTimeout） |
| G9 | start, before await, end, after await, then | 一致 | 実物観測 |
| G10 | A, tick1, C, tick2, B, tick3, tick4 → B は A より 2 段遅れ、C は 1 段遅れ | 一致 | 実物観測 |
| G11 | promise (from then), nextTick (from then) | 一致 | 実物観測＋一次資料（processTicksAndRejections） |
| G12 | ESM の setTimeout 内: nextTick, promise | 一致。公式文書の「ESM では常に」はトップレベル評価の文脈 | 実物観測 |
| G13 | 再帰 Promise 2,460,237 回・200.0ms → timeout0 は 202.7ms。nextTick 再帰 1,638,104 回・timeout 202.7ms | 一致 | 実物観測 |
| G14 | 一括 maxGap 166〜174ms・発火 0; Promise 分割 166〜170ms・0; setImmediate 分割 13〜16ms・13 回; Worker 19〜21ms・11 回 | 一致 | 実物観測（exp/g14_results.jsonl） |
| G15 | 8 入力 × 4 チャンク幅、反例 0 | 一致 | 実物観測 |
| G15b | 分割途中の書き換えで結果が変わる | 条件として明示 | 実物観測 |
| G16 | .mjs TLA 可 / .cjs TLA SyntaxError exit 1 / 未解決 TLA exit 13 | 一致 | 実物観測 |
| G16b | package.json なし .js：ESM 構文なし→CJS 順、import や TLA を含む→ESM 順。type:module 下 .js→ESM 順 | 追加観測 | 実物観測 |
| G17 | A(1ms), B(0ms), C(-5ms, 警告, 1ms) | 一致 | 実物観測＋一次資料（timers 文書） |
| G18 | ESM TLA 後: promise.then, nextTick | 一致 | 実物観測 |
| G19 | stat 1, promise in stat 1, stat 2, promise in stat 2（3/3） | 一致 | 実物観測 |
| G20 | TCP write 20ms → 200ms ブロック → 受信 cb 220.4〜221.3ms | 一致 | 実物観測 |
| quiz1 | CJS: 1,3,7,6,4,5,2 / ESM: 1,3,7,4,5,6,2 | 一致 | 実物観測 |
| quiz2 | outer 開始, inner 開始, 同期の最後, inner 終了, then A, outer 終了, then B, then C | 一致 | 実物観測 |

### モデル改訂 1（libuv フェーズ順）
- 一次資料（libuv v1.52.1 uv_run、event loop 文書）：ループ前に timers を 1 回、各周回は pending → idle/prepare → poll → check → closing → timers。
- G6 のブロック後 timeout→stat の順はループ前 timers で説明。G3 の immediate 先多数はループ前 timers 時点で 1ms 未経過が多いため（環境依存）。
- 未解消の不一致：なし。

### 成果物での制約
- setTimeout0/setImmediate の比率は環境依存。「決まらない」とだけ書く。
- 10ms タイマーが約 20ms で発火した原因は未確認。「遅延は最短値」とだけ書く。
- 公式文書の「ESM では常に」はトップレベル評価に限定（G12）。
- 分割処理は途中で共有状態が書き換わると結果が変わる（G15b）。

## 5. ロール色対応表

| ロール ID | 呼称 | CSS 変数 | 補助手がかり |
|---|---|---|---|
| sync | 同期実行 | --role-sync-* | 実線枠 |
| tick | nextTick キュー | --role-tick-* | 左太線 |
| micro | マイクロタスク | --role-micro-* | 二重下線 |
| loop | イベントループのフェーズ | --role-loop-* | 破線枠 |


## 6. 追加計測（執筆中・監査対応）

| ID | 実測 | 根拠区分 |
|---|---|---|
| G21 | pbkdf2Sync: ループ遅延最大 145.8〜153.4ms・発火 3 回 / pbkdf2: 17〜18ms・12〜13 回 | 実物観測＋一次資料（Don't Block the Event Loop: crypto.pbkdf2 は threadpool） |
| article/s0〜s12 | 本文掲載コードをそのまま実行し、掲載出力と一致（s2: 200/203/203, s10: 200, s12: 149.7） | 実物観測 |
| fix/fsp | fs.promises.stat を await 後: immediate 先 100/100 | 実物観測 |
| fix/statthen | fs.stat cb 内の then 内: immediate 先 100/100 | 実物観測 |
| fix/req,stat,dyn | require(esm): nextTick 先 / static import: then 先 / import(): then 先 | 実物観測 |
| fix/chunk_guarded | 有効幅 40 通り一致、不正幅 8 種すべて RangeError | 実物観測 |
| libuv uv__backend_timeout | poll の待機は次のタイマーまで。idle ハンドル等があれば 0 | 一次資料（libuv v1.52.1 src/unix/core.c） |
| GitHub v26.7.0 task_queues.js | 埋め込みソースと改行差以外一致 | 一次資料 |

## 7. 照合済み模型
- gen/sim_quiz1.mjs：quiz1 のキュー状態を 1 手ずつ記録する模型。CJS・ESM とも出力順が実物と一致（MATCH）。表 1 はこの模型の出力から生成。簡略化：pending/check/close 段と nextTick の非同期 ID 等は表現しない。

## 8. 隔離監査と構造修復

### 事実監査（audit/fact、汚染遮断フラグ付き別プロセス）
- 票1 F2：規則 4 が Promise を return する async 関数の遅延を含まず、L1 で await の段数を予測できない → 規則 4 の骨格を「async 関数自身の Promise がいつ確定するか」まで書き直し（3.1 手順 3 も 2 回と明記）。
- 票2 F2：3.1 手順 4 が fs.promises の await 後（I/O 完了直後の③）を「決まらない」側に分類 → L1 に「登録時点でループがどの段にいるか」という判断軸と「直後の②③も含む」を明記、2.3 に fs.promises の実測行を表 2 に追加、3.1 手順 4 を書き直し。
- 票3 F4：require() で読み込んだ ESM は nextTick 先 → L1・L2 の主語を「直接実行・import で読み込んだ ESM」に限定、L2 に require(esm) の実測を独立段落で追加。
- 票4 F4：sumChunked の chunk が 0・負・小数・NaN で無限ループ／NaN → コードにガードを追加、差分テストを不正幅込みで再実行。
- F1・F3：なし。

### 冷読者監査 1 回目（audit/cold）
- L1 予測：問 A（CJS a,e,d,c,b / ESM a,e,c,d,b）、問 B（≈300ms 強、setImmediate 先）→ 実物（quiz1 系・g5）と一致。
- 指摘対応：L0 で「ループ」が while ループと混同 → イベントループを L0 で導入。規則 2 の繰り返し条件の曖昧さ → 「③は追加分も含め空になるまで」に書き換え。ESM 例外の推論連鎖を明示。規則 3 の「ループ前に 1 回」と巡回順の関係 → L1 では「timers の段から始まる」に統一し、実装詳細は L2 注記へ。setTimeout/setImmediate の因果を段ごとに明示。pending の説明を公式文書どおりに。setInterval 再開後の間隔を明記。作業用スレッドと①の関係を明示。

### 冷読者監査 2 回目（audit/cold2、修正後の L0/L1）
- L1 予測：再び実物と一致。
- 対応：図 1 の「ループ前に 1 回」表記を規則 3 と統一、1.3 の出力（203ms）と図 2（200.2ms）が別計測であることを明記、③処理中に登録した nextTick の位置関係を明示、規則 2 から「段」の先取りを除去、L0 でブロッキングを言い換え、poll の待機上限を一次資料に基づき追記、15ms 間隔は環境依存と明記（原因は未確認のため断定しない）。
- 対応しなかった指摘：L0 で setImmediate・待ち行列の個数を未定義で使う点（L0 は章構成の予告であり、L1 冒頭で定義）、規則 4 の 2 回の内部理由（L2 2.1 で説明）、ESM 評価が③内である根拠（L2 2.2 で一次資料を提示）。

### 再検証
- quiz1 模型照合 MATCH、g5 immediate 先 5/5、fix/* 再実行で記載どおり、chunk_guarded 40/40 一致。
- 幾何検査：F=0, W=0, UNVERIFIED=0, EXEMPTIONS=0（1280/768/390px）。

## 9. 検証コスト（概算）
- 実測スクリプト実行：setTimeout/setImmediate 順序計測 100 回 × 7 条件（約 700 プロセス起動）、回避策比較 4 方式 × 3〜6 回、その他単発 40 本程度。壁時計でおよそ 10〜15 分。
- 隔離監査：事実監査 1 回、冷読者監査 2 回。
