# 監査結果：欠陥票

ぜんぶ実物で検算したよ✨ コード例の出力順・await の回数表・SVG 座標・一次資料はほぼ記載どおりだった👏 確認できた欠陥は 3 件（F2 が 1 件、F4 が 2 件）だよ。

---

## F1（中核誤り・意味破壊・不整合）：0 件

## F2（主要予測を変える過大主張・L1 閉包違反）：1 件

### F2-1：「nextTick より先にマイクロタスクが走る」のは ESM のトップレベル以外でも起きる

**(a) 分類**：F2

**(b) 逐語引用**
- L3「実行順を予測する手順」の手順 3：「実行中のコードが終わったら、nextTick を全部、続けてマイクロタスクを全部実行します。その途中で積まれた分も同じ回に実行します。ESM のトップレベルだけは、マイクロタスクが先です。」
- L3 の手順 5：「呼ばれたコールバック 1 つごとに、手順 1 から繰り返します。」
- L1 の図：「どの段階でも／コールバックごとに／右の手順を通る」（右の手順は「コールバックを 1 つ実行 → nextTick キューを全部処理 → マイクロタスクキューを全部処理」）
- L2 の見出し：「CommonJS と ESM：違いが出るのはトップレベルだけ」

**(c) 反証**
`audit_fact/work/inmicro.cjs`（CommonJS）：
```js
(async () => {
  await null;
  process.nextTick(() => console.log('nextTick'));
  Promise.resolve().then(() => console.log('then'));
  console.log('after await body');
})();
Promise.resolve().then(() => {
  process.nextTick(() => console.log('nextTick2'));
  queueMicrotask(() => console.log('qm2'));
});
```
`node inmicro.cjs` の実出力：
```
after await body|then|qm2|nextTick|nextTick2|
```
- 手順 3 と手順 5 をそのまま当てはめると「nextTick → then」と予測されるけど、実際は CommonJS でも then と qm2 が先に走ってる。
- 一次資料 `lib/internal/process/task_queues.js`（v26.7.0）の `processTicksAndRejections` を見ると、nextTick の while ループのあとに `runMicrotasks()` があって、マイクロタスクキューを空になるまで処理してから nextTick キューを確認しに戻る構造になってる。だから、マイクロタスクの中（`then` コールバックや `await` の続き）で積んだ nextTick は、モジュール形式に関係なく、マイクロタスクキューが空になったあとに回る。

**(d) 予測が変わる場面**
削除不可の達成項目 3（async/await の実行順）と 4（nextTick とマイクロタスクの関係）にかかわる。CommonJS の `async` 関数で、`await` のあとに `process.nextTick` と `then`/`queueMicrotask` を積むコード（EventEmitter やストリームの実装でよくある形）では、読者が成果物の手順で予測した順序と実際の順序が逆になる。成果物は「トップレベルかどうか」で区別してるけど、実際の分かれ目は「いまマイクロタスクを処理している最中かどうか」。直す方向としては、ESM のトップレベルはこの一般則の 1 ケースだと位置付けるのがよさそう。

---

## F3（削除不可の達成項目の欠落）：0 件

削除不可の達成項目 1〜9 はすべて本文にあることを確認したよ。
- 項目 7：図に段階の輪（タイマー、I/O、チェック、クローズ）と、nextTick・マイクロタスクの手順がある。
- 項目 9：`<script>`・`<link>`・`@import`・外部の `url()` はなし。
- 層構成：data-layer は L0〜L4 まで揃ってる。

## F4（主要判断を変えない周辺例外）：2 件

### F4-1：「I/O コールバック内なら必ず setImmediate が先」は close イベントのコールバックでは成り立たない

**(a) 分類**：F4

**(b) 逐語引用**
- L1：「I/O のコールバックの中で両方を登録した場合は、次がチェック段階なので必ず <code>setImmediate</code> が先です。」
- L3 の手順 4：「I/O のコールバックの中から登録したものなら、チェック段階の <code>setImmediate</code> が次のタイマー段階より先です。」

**(c) 反証**
`audit_fact/work/closecb.cjs`：TCP ソケットの `'close'` イベントの中で `setTimeout(…, 0)` と `setImmediate` を登録して、別プロセスとして繰り返し実行した。
- `node count.cjs 40 closecb.cjs` → `{"immediate":30,"timeout":10}`
- 先に 20 回だけ試したときも `{"immediate":18,"timeout":2}`

比較のため、`fs.readFile` のコールバックの中（`io2.cjs`）では `{"immediate":20}` で、記載どおりだった。

一次資料 `deps/uv/src/win/core.c` の `uv_run` を見ると、`uv__check_invoke` → `uv__process_endgames`（クローズ処理）→ `uv_update_time` → `uv__run_timers` の順になってる。つまり、クローズ段階の次はチェック段階じゃなくてタイマー段階。

**(d) 判断が変わる場面**
読者がソケットやストリームの `close` ハンドラーを「I/O のコールバック」と考えて、順序が確定すると判断した場合に外れる。ポーリング段階で呼ばれるコールバック（`readFile`、`data`）では成り立つので、主な判断は変わらない。直す方向としては、「ポーリング段階で呼ばれるコールバック」に限定する一言があるとよさそう。

### F4-2：同期ループなしのタイマーについて、呼ばれた時刻を「遅れ」と表記している

**(a) 分類**：F4

**(b) 逐語引用**：図のキャプション「同期ループなしの場合のタイマーの遅れ（12.9〜24.5 ミリ秒）は、Windows のタイマーの粒度によるものです。」

**(c) 検算**
- 同じ SVG の中で、白丸（満了時刻）は `cx=257.08`、黒丸（呼ばれた時刻）は `cx=264.94` にある。目盛りは 541.67px＝200ms なので、これを換算すると白丸は 10.0ms、黒丸は 12.9ms になる。
- つまり 12.9 は呼ばれた時刻で、遅れは 2.9ms。
- 成果物の再現コード（`e5.cjs`）を自分で再実行すると、ループなしで `timeout10: 24.8` だった。キャプションの範囲（12.9〜24.5）とほぼ同じ水準。

**(d) 判断が変わる場面**
「何もしなくても 10ms のタイマーが 12.9〜24.5ms 遅れる」と読むと、タイマー粒度の影響を約 10ms 大きく見積もってしまう。ただ、ブロッキングを避けるかどうかの判断には影響しない。

---

## 実行した検証の一覧

すべて `audit_fact/work/` の中で、Node.js v26.7.0（Windows x64）を使って実行したよ。

| # | コマンド | 結果の要約 |
|---|---|---|
| 1 | `node intro.cjs` / `node intro.mjs` | CJS は `sync, nextTick, then, queueMicrotask, timeout, immediate`、ESM は `sync, then, queueMicrotask, nextTick, timeout, immediate`。どちらも記載と一致 |
| 2 | `node asyncab.cjs` / `.mjs` | どちらも `a1, b1, sync, a2, b2, p, a3`。一致 |
| 3 | `node chain3.cjs` / `.mjs` | CJS は nextTick が先、ESM は then1〜3 が先。一致 |
| 4 | `node intimeout.cjs` / `.mjs` | どちらも `timeout body, nextTick, then`。一致 |
| 5 | `node twotimers.cjs` | t1 → t1 の nextTick → t1 の then → t2 … の順。一致 |
| 6 | `node ioall.cjs` / `.mjs` | どちらも `async start, sync end, nextTick, then, after await, immediate, timeout`。一致 |
| 7 | `node inmicro.cjs` / `node tla.mjs` | CJS でも、マイクロタスクの中ではマイクロタスクが nextTick より先（F2-1 の根拠）。ESM のトップレベル await のあとも then が先 |
| 8 | `detect/a.js`・`b.js`（type なしの package.json） | import なしは nextTick が先、`import 'node:process'` を足すと then が先になり、`MODULE_TYPELESS_PACKAGE_JSON` 警告も出た。一致 |
| 9 | `node awaitcount.cjs` | 回数は 1/1/1/2/2/3 で、表と完全に一致 |
| 10 | `node starve.cjs` / `starvetick.cjs` | Promise 連鎖を 200ms 続けるあいだ、setTimeout(0) は呼ばれなかった（呼ばれたのは 200.2ms）。nextTick の再帰でも同じく止まった。段数（202 万）は成果物の値（約 82 万）と違うけど実装依存なので欠陥にはしていない |
| 11 | `node interval.cjs` | ループ後は 200.1ms に 1 回呼ばれ、そのあとはほぼ通常の間隔に戻った。遅れた分の連続実行はなし。一致 |
| 12 | `node count.cjs 20 m2.cjs m2.mjs io2.cjs intro.cjs closecb.cjs` と `count5.cjs` | メインスクリプトの 2 行は CJS で immediate 先 17/20、ESM で 18/20。readFile の中は immediate 先 20/20。冒頭コードの 5 行目は timeout が 20/20。close の中は immediate 先 18/20、40 回の追試で 30/40（F4-1 の根拠） |
| 13 | `node chunkdiff.cjs`（独自の setImmediate 分割実装との差分テスト） | 対象は空配列、1 要素、負値、NaN、±Infinity、-0、文字列や null などの型差、疎配列、Float64Array、1e308、区切り幅 1〜2^60・MAX_VALUE。有効な 110 通りはすべて `Object.is` で一致。0、-1、NaN、1.5、Infinity、'3'、3n、null の 88 通りはすべて RangeError で拒否された。BigInt 要素は同期版が同期的に throw、分割版は reject。検査を外した区切り幅 0 では位置が進まず、打ち切るまで繰り返すことも確認した |
| 14 | `node yieldcmp.cjs`（成果物の `sumSqrtChunked` で 300 万要素を計算） | setImmediate で区切ると計算中に interval が 5 回呼ばれ、最大間隔は 10.6ms。queueMicrotask、nextTick、`Promise.resolve()` で区切ると計算中の呼び出しは 0 回。結果はすべて一致。境界値（空配列、1 要素、区切り＞長さ、0、NaN）も記載どおり |
| 15 | `node e5.cjs 200` / `node e5.cjs 0`（成果物の再現コード） | ループありでは tcpData 200.7、timeout10 201.9、readFile 202.5ms で、記載と一致 |
| 16 | SVG の座標の換算（node -e） | 時刻の図（541.67px＝200ms）と回避策の棒グラフ（380px＝260ms）の 8 本、順序の帯グラフ（3.4px＝1 回）が、どれも本文の数値と一致 |
| 17 | 一次資料を curl で取得（v26.7.0 タグ） | 次の記述を確認：process.md の nextTick（v22.7.0/v20.18.0 で Legacy、queueMicrotask 推奨）、packages.md の構文検出（v22.7.0 で既定有効）、version.h（libuv 1.52.1）、win/core.c の uv_run の順序、task_queues.js の処理、timers.md（delay が 1 未満なら 1） |
| 18 | grep（外部依存と層の確認） | script や link は 0 件、data-layer は L0〜L4 が揃っていて、details は 3 個 |
