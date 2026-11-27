# 監査結果：確認済み衝突は 3 件だよ

`index.html` の監査が終わったよ。中心になってる実行順の説明はほぼ全部再現できた ✨ ただ「setTimeout(0) の 1ms」まわりで、実測とも資料自身の数値とも合わない箇所が見つかったのと、全称主張に資料内の反例が 1 つあったよ。

---

## 衝突 1：setTimeout(0) は 1ms 経つ前に発火することがある（条件 1：挙動の不一致）

**(a) 資料の該当箇所**
- 冒頭の回答ボックス：「`setTimeout` はループの timers フェーズまで進み、しかも **1 ミリ秒が経過していなければ実行されません**」
- 2 章：「つまり `setTimeout(fn, 0)` は『**1 ミリ秒以上たってから**、timers フェーズに来たときに実行する』という予約です」
- 7 章：「区切るたびに **1 ミリ秒以上のタイマー待ち**が入るので、総時間が延びます」

**(b) 再現コマンドと出力**
`audit_scripts/delay.cjs` では、`setTimeout(fn,0)` を予約してから発火するまでの実時間を `performance.now()` で 500 回連続して測った。
```
> node audit_scripts/delay.cjs
n=500 min=0.013 median=15.349 max=16.806  <1ms:12
```
`audit_scripts/yieldgap_io.cjs` は 7 章と同じ条件にしたもの。5ms の setInterval と readFile のループを並行させ、0.5ms の仕事を setTimeout(0) で 300 回区切って、区切りごとの待ちを測った。
```
> node audit_scripts/yieldgap_io.cjs   (3回)
yields=299 sumWait=149.2ms mean=0.499 min=0.340 median=0.498 under1ms=299
yields=299 sumWait=149.3ms mean=0.499 min=0.311 median=0.499 under1ms=299
yields=299 sumWait=149.1ms mean=0.499 min=0.226 median=0.498 under1ms=299
```
- 7 章と同じ条件だと、**299 回すべての区切りが 1ms 未満**（平均 0.5ms）だった。
- v26.7.0 のソースで原因も確認したよ：
  - 予約時刻は `lib/internal/timers.js:429` の `item._idleStart = start` で記録される。この値は `getLibuvNow()` から来ていて、`src/env.cc:1634` の `GetNowUint64()` がミリ秒整数の libuv 時刻として返している。
  - 発火判定は `:631-635` の `diff = now - timer._idleStart; if (diff < msecs)` で、これもミリ秒整数どうしの比較。
  - Windows の `uv_update_time` は `uv__hrtime(1000)`、つまりミリ秒への切り捨て。
  - 結果として「libuv の時計で 1 刻み進んだか」で判定されるので、実時間では 1ms 未満で発火しうる。
- 6 章には「（libuv の時計で）」という限定が付いているけど、上の 3 か所には付いていないよ。

**(c) 条件 1**

---

## 衝突 2：資料自身の実測値が「区切るたびに 1ms 以上の待ち」と合わない（条件 2・4：定量的矛盾／内部矛盾）

**(a) 資料の該当箇所**
- 7 章の主張：「区切るたびに 1 ミリ秒以上のタイマー待ちが入るので、総時間が延びます」
- 7 章の表：「一括で同期実行 … 157」「setTimeout(0) で区切る … 219」（100 回に分割）
- 7 章の本文：「同じ計算を 300 回に分けたところ、setImmediate では 166〜168 ミリ秒、setTimeout(0) では 383〜384 ミリ秒」
- 3 章の表：「`setImmediate` で次を予約 … setTimeout 0 の実行時刻 **0.7 ms**」

**(b) 検算**
- **100 回分割**：区切りは 99 回ある。主張どおり 1 回 1ms 以上待つなら、総時間は 157 + 99 = **256ms 以上**になるはず。ところが資料の実測は 219ms で、区切り 1 回あたり (219−157)/99 ≈ **0.63ms**。
- **300 回分割**：(383−168)/299 ≈ **0.72ms**/回。こっちも 1ms を下回ってる。
- **3 章の表**：setTimeout(0) を計測開始後に予約しているのに、開始から 0.7ms で発火している。
- 自分で再現した `audit_scripts/avoid.cjs` でも同じ向きだった：
```
sync      chunks 100 total 47  ...
timeout   chunks 100 total 100 ...   → (100-47)/99 ≈ 0.54ms/回
immediate chunks 300 total 54  ...
timeout   chunks 300 total 300 ...   → (300-54)/299 ≈ 0.82ms/回
```
資料が示した因果（1 回 1ms 以上）から出る下限を、資料自身の実測値が下回っているよ。

**(c) 条件 2・4**

---

## 衝突 3：「JS を実行するのはメインスレッドだけ」に資料内の反例がある（条件 4：内部矛盾）

**(a) 矛盾する 2 か所**
- 1 章：「Node.js で JavaScript のコードを実行するのは **1 本のメインスレッドだけ**です。」（限定なし）
- 7 章：「同じ計算（300 万要素の数値計算）を 5 つの方法で実行し」「**Worker スレッド**はメインスレッドを使わないので」「どの方法でも計算結果は完全に一致しました」

**(b) 再現**
`audit_scripts/avoid.cjs worker` で、JS で書いた計算を `worker_threads` の Worker 内で実行した。メインと同じ結果が返ってきたよ。
```
worker    chunks 100 total 135 maxGap 11.2 ticks 25 reads 912 result -86208.524
sync      chunks 100 total 47  maxGap 47.5 ticks 0  reads 0   result -86208.524
```
メインスレッド以外でも JS が動くことを、資料自身が 7 章の推奨策として使っているので、1 章の「だけ」と食い違ってる。

**(c) 条件 4**

---

## 衝突なしだった検証

- **一次資料との照合（v26.7.0）**：すべて記述どおりだった。
  - libuv 1.52.1 と V8 14.6.202.34-node.28
  - `uv_run()` のフェーズ順と、ループ前に timers を 1 回処理すること（unix 427〜492 行、win 701〜761 行）
  - `processTicksAndRejections` と `runNextTicks`
  - `InternalCallbackScope::Close`（133〜208 行）
  - `Timeout` コンストラクタ（215〜242 行：1 未満・NaN・上限超えを 1 に置き換え）
  - `ToggleImmediateRef` による idle ハンドルと、`uv_backend_timeout` が 0 を返すこと
  - `ModuleJob.run`（558〜575 行）
  - process.md の ESM に関する記述
- **冒頭コードの実行順**：CJS・ESM 各 30 回で順序が一致。timeout と immediate の前後だけが変わった。
- **タイマー内の排出**：`t1 n1 p1 t2 p2` を 10 回中 10 回再現。
- **await の段数**：相対差（+0, +0, +0, +1, +1, +2）が CJS・ESM で一致。
- **nextTick と then の置き場所の表**：5 行とも一致。
- **4 章の予測コード**：CJS 100 回、ESM 20 回すべて 1→9 の順。
- **setTimeout と setImmediate の順**：
  - 決定的になるケース（I/O 内、タイマー内、ESM で timer や fs/promises を await した後、2ms 待機後）はすべて記述どおりだった。
  - 非決定的になるケース（トップレベル、`await null` の後）も記述どおり。
- **.js の型判定**：`"type"` の無い package.json と `import` 文があると、`MODULE_TYPELESS_PACKAGE_JSON` の警告が出て then が先になることを確認。
- **3 章の実験**：
  - 200ms ブロック後の順は 3 回とも timer→pbkdf2→readFile。
  - pbkdf2 が約 200ms で終わり、300ms にならないこと。
  - 分割表の大小関係（queueMicrotask・nextTick は約 100ms、setImmediate だけ約 1ms）。
  - 以上すべて再現できた。
- **7 章の向き**：Promise で区切っても空白は縮まず、tick 0 回。setImmediate は空白が約 5ms。Worker の起動は 27〜29ms。
- **processChunked の敵対的差分テスト**（同期版と比較、21 ケース）：
  - 試したもの：空配列、割り切れない要素数、chunk=1、chunk が要素数より大、chunk=MAX_SAFE、負数・小数、NaN、−0、±Infinity、文字列の連結、型の混在、穴あき配列、TypedArray、文字列そのもの、array-like、BigInt、途中での throw、10 万要素
  - 結果：全ケースで `Object.is` またはエラー内容が一致した。
  - chunk に 0、−1、1.5、NaN、`'2'`、Infinity を渡すと RangeError になった。
  - 途中で配列を書き換えると 604 になる例も再現した。これは資料が述べている「意味が変わる 3 条件」の範囲内だよ。
- **描画**：check-page の結果は問題 0 件。1280px と 390px の画像 12 枚を目視して、横はみ出し、文字の重なりや切れは無かった。
- **図の値の検算**：図 3 と図 5 の座標・バー長を逆算すると、本文の値と一致した。
