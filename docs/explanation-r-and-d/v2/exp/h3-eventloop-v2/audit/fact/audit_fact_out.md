監査終わったよ～！✌️ 確認できた欠陥は 4 件（F2 が 2 件、F4 が 2 件）。F1 と F3 は 0 件だったよ。

---

## 欠陥票

### 票 1
**(a) 分類**：F2（L1 の結論をひっくり返す条件が L2 にしか書かれてない）

**(b) 成果物内の引用**
- L1 の規則 4：「`await` より後ろの続きは、待っている値が確定したときに③へ積まれます。」
- L1 の停止点：「ここまでの 4 つの規則で、CommonJS のコードに並んだ同期処理、nextTick、Promise、async/await、setTimeout の実行順を予測できます。……実務での判断だけが必要であれば、第 3 章へ進んでも構いません。」
- 打ち消す条件が出てくるのは L2（2.1 節）だけ：「Promise をそのまま返す B は 2 回多く通ってから then が動きました」

**(c) 反証コマンドと実出力**

`scratch/t/l1pred.cjs`：
```js
async function f() { return Promise.resolve(1); }
async function g() { await f(); console.log('g: await f() の後'); }
g();
Promise.resolve().then(()=>console.log('t1')).then(()=>console.log('t2')).then(()=>console.log('t3'));
```
`node l1pred.cjs` の出力 → `t1|t2|g: await f() の後|t3|`

**(d) 予測が変わる場面**
- 例：`async function f(){ return 別のPromise; }` を `await f()` して、then の連鎖と比べる課題。
- L1 だけ読んで第 3 章に飛んだ読者は、こう考えるはず：
  - f は解決済みの Promise を返すから、f の結果はすぐ確定する
  - だから続き g は t1 より先に動く
- 実際は t2 の後になる。マイクロタスク 2 回ぶん遅れる。
- 第 3 章の手順 3 は「遅れて確定します」と書いてるだけで、何回遅れるかが分からない。だから段数を数える予測はできない。

### 票 2
**(a) 分類**：F2（条件付きでしか真じゃない主張を、無条件で言い切ってる）

**(b) 成果物内の引用**
3.1 節の手順 4：「I/O やタイマーのコールバックの中から登録した setImmediate は、setTimeout(0) より先に動きます。それ以外の場所での setTimeout(0) と setImmediate の前後は決まりません。」

**(c) 反証コマンドと実出力**
`scratch/t/race.js` で、setTimeout(0) と setImmediate を登録して先に動いた方を記録。場所ごとに各 100 回実行した。

| 登録した場所 | setImmediate が先 | setTimeout が先 |
|---|---|---|
| `main`（メインスクリプト） | 97 | 3 |
| `fsp`（`await fsp.stat(__filename)` の後） | 100 | 0 |
| `statthen`（`fs.stat` のコールバック内の `then` の中） | 100 | 0 |
| `immediate`（setImmediate の中） | 93 | 7 |

一次資料（libuv v1.52.1 の `src/win/core.c` と `src/unix/core.c` の `uv_run`）：
- 1 周の順番は `uv__poll` / `uv__io_poll` → `uv__check_invoke` / `uv__run_check` → `uv__run_timers`。
- fs.promises の Promise は poll 段の I/O 完了処理の中で解決される。その直後にマイクロタスクがまとめて処理される。
- だから await の続きの中で登録すると、setImmediate が毎回先になる。

**(d) 予測が変わる場面**
- `await fs.promises.readFile(...)` の後に `setTimeout(…,0)` と `setImmediate(…)` を並べたら、どっちが先か予測する課題。
- 手順 4 に従うと「決まらない」と答えることになる。
- 実際は setImmediate が必ず先。
- コールバックを使わない async/await 型の I/O は、いまの書き方の主流。なのに手順の中で「I/O の内か外か」の区別が抜けてる。

### 票 3
**(a) 分類**：F4（周辺の例外）

**(b) 成果物内の引用**
- L1：「ESM として読み込まれたファイルの本体（トップレベル）は、Node.js の内部で③の処理の途中として実行されます。そのため、ESM のトップレベルで登録した Promise のコールバックは、同じ場所で登録した nextTick より先に動きます。」
- L2：「ESM のトップレベルは、その条件に常に当てはまる場所だと言えます。」

**(c) 反証コマンドと実出力**
`scratch/t/esmdep.mjs` のトップレベルで nextTick と then を登録して、読み込み方を変えて実行した。

| 実行したファイル | 読み込み方 | 出力 |
|---|---|---|
| `reqesm.cjs` | `require('./esmdep.mjs')` | `dep nextTick` → `dep then`（nextTick が先） |
| `importesm.mjs` | 静的 `import` | `dep then` → `dep nextTick` |
| `dynimp.cjs` | `import()` | `dep then` → `dep nextTick` |

一次資料（v26.7.0 の `doc/api/modules.md`「Loading ECMAScript modules using `require()`」）：
- v25.4.0 で「This feature is no longer experimental」になってる。
- つまり v26 では require(esm) は普通に使える機能。

**(d) 予測が変わる場面**
- CommonJS のアプリから ESM のライブラリを `require()` で読み込むと、そのモジュールのトップレベルでは CommonJS と同じく nextTick が先になる。
- エントリーポイントとして実行する ESM の予測は変わらない。

### 票 4
**(a) 分類**：F4（推奨コードの引数が境界外のときの例外）

**(b) 成果物内の引用**
- 「`async function sumChunked(arr, chunk = 1000) { … for (let i = 0; i < arr.length; i += chunk) …`」
- 「8 種類の入力を、チャンク幅 1、7、1000、5000 で一括版と比べました。32 通りすべてで結果は完全に一致しました。」

**(c) 反証コマンドと実出力**

`scratch/t/diff.cjs`（`heavy = x => x*1.5+0.1` で、本文と同じ関数を一括版と比較）：
- 正常なチャンク幅：10 種類の入力 × 幅 1/7/1000/5000 で `normal chunks: ok 40 ng 0`
- 境界外のチャンク幅（一括版の結果はどれも 23）：

| チャンク幅 | sumChunked の結果 |
|---|---|
| 0 | 300ms 以内に終わらない |
| -1 | 300ms 以内に終わらない |
| 0.5 | NaN |
| 1.5 | NaN |
| NaN | 0 |
| "2" | NaN |
| undefined | 23（一致） |
| Infinity | 23（一致） |

- チャンク幅 0 と -1 のケースでは、プロセス全体が 120 秒のコマンドタイムアウトまで終わらなかった。setImmediate で無限に回り続けるから。

`scratch/t/frac.cjs`（1005 要素の配列で `chunk = arr.length/10`）：
- 出力 → `chunk = 100.5 → NaN | 一括 = 756865.499999992`

**(d) 判断が変わる場面**
- チャンク幅を「要素数 ÷ 分割数」で計算したり、設定値から渡したりすると起きる。
- 小数だとエラーも出ないまま NaN が返る。0 以下だと永遠に終わらず、CPU を使い続ける。
- 「この書き換えで結果は変わらない」という本文の安心材料が成り立たなくなる。
- 正の整数を渡す限りは結果が一致するから、「setImmediate で分割する」という判断そのものは変わらない。

---

## 達成項目
- A1：確認済み・問題なし
- A2：確認済み・問題なし
- A3：確認済み・問題なし
- A4：確認済み・問題なし
- A5：確認済み・問題なし
- A6：確認済み・問題なし
- A7：確認済み・問題なし

## 実行した検証の一覧
- **環境**：`process.versions` は node 26.7.0、uv 1.52.1、V8 14.6.202.34、win32 x64。L4 の記載と一致。
- **冒頭の 3 行の例と表 1**：CommonJS の出力は `1,3,7,6,4,5,2`、ESM は `1,3,7,4,5,6,2`。本文と一致。
- **2.1 節**：入れ子の async の例と、return する値の違い（A/tick1/C/tick2/B/tick3）。どちらも本文と一致。
- **2.2 節**：
  - CJS と ESM を各 20 回実行して、nextTick と then の順番は 20/20 で本文どおり。
  - ESM のタイマー内では nextTick が先、CJS の then 内では then が先。一致。
  - トップレベル await の後では then が先。一致。
  - `.cjs` でトップレベル await を書くと SyntaxError（exit 1）。一致。
  - 決して確定しない Promise をトップレベル await すると「Detected unsettled top-level await」で exit 13。一致。
  - 型指定のない場所の `.js` は、import 文かトップレベル await があると ESM として扱われる。`"type":"module"` でも ESM になる。一致。
  - 一次資料：`process.md` の該当記述、`run_main.js` の `asyncRunEntryPointWithESMLoader`（await を経てエントリを評価する）。一致。
  - require(esm) では順番が逆になる → 票 3。
- **表 2（各 100 回）**：
  - メイン CJS 97/3、メイン ESM 96/4、fs.stat 内 100/0、setTimeout 内 100/0、setImmediate 内 93/7（いずれも setImmediate が先 / setTimeout が先）。決まる・決まらないの区別は本文と一致。
  - fs.promises を await した後と、I/O コールバック内の then の中は 100/0 → 票 2。close コールバックの中は 97/3。
- **libuv の uv_run（unix と win の core.c v1.52.1）**：ループ前に timers を 1 回、周回の最後に timers。2.3 節の注記と nodejs.org の公式文書の記述どおり。
- **1.3 節**：
  - 3 回とも `ループ終了 200 / timeout 203 / stat 203`。本文と一致。
  - ブロックしないときの stat は 0.5〜0.6ms。図 2 と一致。
  - setInterval はループ後に 1 回発火して、それから約 15ms 間隔。取り戻し発火は無し。本文と同じ傾向。
  - TCP の受信は、ループ終了の 1ms 後（240〜246ms）。ブロックが終わるまで遅れるという向きは同じ。
- **2.4 節**：
  - Promise の自己再帰でも nextTick の自己再帰でも、タイマーは 200ms 待たされた。
  - 連鎖の回数は約 201 万回。本文の約 246 万回と同じ桁。
  - 負の値と NaN は 1ms 扱いで、警告も出る。
  - `setTimeout(A,1)` と `setTimeout(B,0)` は A→B の順。
  - ブロックなしの 10ms タイマーは 11.5〜19ms で発火。
  - いずれも本文と同じ傾向。
- **図 3**：同じ方式で再測定した（一括、await で分割、setImmediate で分割、Worker）。

  | 方式 | 計算中の発火 | 最大間隔 |
  |---|---|---|
  | 一括 | 0 回 | 120ms 台 |
  | await で分割 | 0 回 | 120ms 台 |
  | setImmediate で分割 | 12 回 | 約 13ms |
  | Worker | 10〜11 回 | 16〜20ms |

  向きも桁も本文と同じ。SVG の棒の長さも、本文の数値から検算して一致（163.7ms → 318.3px など）。図 2 の座標も検算して一致。
- **pbkdf2Sync と pbkdf2**：最大遅延は Sync 版が 135〜151ms、非同期版が 16〜24ms。本文と一致。
- **monitorEventLoopDelay のコード**：165ms（本文は 149.7）。桁も向きも同じだから、環境差の範囲。
- **sumChunked の差分テスト**：正常なチャンク幅では 40/40 一致。境界外のチャンク幅では終わらないか NaN → 票 4。例外を投げたときは、同期の try を素通りして後で reject される。async 関数としては想定どおりの動きで、欠陥扱いはしてない。
- **一次資料の確認**：
  - `task_queues.js` の `processTicksAndRejections`（nextTick → microtask の繰り返し）。
  - `timers.js` の `runNextTicks`（タイマー 1 つごとに後片付け）。
  - nodejs.org の Event Loop 文書（libuv 1.45 / Node.js 20 の記述、I/O 内なら setImmediate が常に先）。
  - いずれも本文の記述と一致。
