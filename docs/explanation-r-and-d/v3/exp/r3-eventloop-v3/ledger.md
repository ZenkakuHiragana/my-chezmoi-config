# 根拠の台帳（r3-eventloop-v3）

## 0. 使える実物と一次資料

- 実物: Node.js v26.7.0（win32 x64, V8 14.6.202.34-node.28, libuv 1.52.1）。`node` コマンドで直接実行可能。
- 一次資料（sources/ に保存、v26.7.0 タグ）:
  - lib/internal/process/task_queues.js … processTicksAndRejections（nextTick キュー全消化 → runMicrotasks → 両方空まで反復）, runNextTicks
  - lib/internal/timers.js … listOnTimeout / processTimers / processImmediate で「2 個目以降のコールバック前に runNextTicks()」
  - deps/uv/src/win/core.c, deps/uv/src/unix/core.c … uv_run: 開始時に timers 1 回 → ループ [pending → idle → prepare → poll → pending(≤8) → check → closing → update_time → timers]
  - doc/api/process.md … process.nextTick は Stability 3 Legacy。「CJS では nextTick が queueMicrotask より先、ESM はマイクロタスクキューの処理中に評価されるので queueMicrotask が先」
  - doc/api/timers.md … delay が 1 未満なら 1 に設定。setImmediate は I/O イベントのコールバックの後。実行中に追加された immediate は次の反復。
  - nodejs.org Learn「The Node.js Event Loop」… メインモジュールでは setTimeout(0)/setImmediate の順は非決定的、I/O サイクル内では immediate が常に先。
  - nodejs.org Learn「Don't Block the Event Loop」… 分割（partitioning）と offload（Worker）。
- 直接観測できない内部量: キューの中身そのもの（ログの順序と時刻からのみ推定）、libuv のフェーズ遷移の時刻（ログでは観測不可）。

## 1. 操作モデル（改訂 0）

状態変数:
- S: JS コールスタック（同期実行中か）。JS 実行スレッドは 1 本。
- T: nextTick キュー（Node 側 FIFO）
- M: マイクロタスクキュー（V8。Promise 反応ジョブ、queueMicrotask、await の再開）
- フェーズ別のマクロタスク源: timers（満了時刻順）、pending、poll（I/O 完了）、check（setImmediate）、close

遷移規則:
- R1 実行は「1 つのコールバック（またはメインスクリプト）を最後まで」。途中で割り込まれない。
- R2 コールバックが終わってスタックが空になるたび、Node は T を全部 → M を全部 → (両方空になるまで反復) を行う。これが終わるまでループは次へ進まない。
  - R2-ESM: ESM のエントリモジュール本体は M の処理中に評価されるため、トップレベルで積んだ M は T より先に消化される。コールバック内では R2 に戻る。
- R3 ループはフェーズを順に巡り、timers フェーズでは「now >= 満了時刻」のタイマーだけ実行。setTimeout(fn,0) の delay は 1ms。
- R4 同期処理（S 占有）中はフェーズに進めない → 満了済みタイマー・完了済み I/O のコールバックは占有解除まで待つ。M/T が自己増殖し続けても同様（飢餓）。
- R5 async 関数は最初の await まで同期実行。await のたびに残りは M のジョブとして再開（ネイティブ Promise / 非 Promise 値の await は 1 ジョブ分）。
- R6 I/O コールバック（poll）内で積んだ setImmediate は直後の check で、setTimeout(0) は次の timers で → immediate が先。メインでは「ループ開始時に 1ms 経過済みか」で変わる。
- R7 timers / check フェーズ内でも、コールバック 1 個ごとに R2 が挟まる。

## 2. 区別格子と事前予測（実行前に固定）

| ID | 内容 | 予測 |
|---|---|---|
| E1 | CJS: sync / setTimeout0 / setImmediate / then / nextTick / queueMicrotask | sync → nextTick → then → queueMicrotask → (timeout, immediate は順不同) |
| E2 | E1 と同じコードを .mjs | sync → then → queueMicrotask → nextTick → (timeout/immediate) |
| E2b | ESM: then を 3 段チェーン + nextTick | then1,then2,then3 → nextTick |
| E2c | ESM: setTimeout コールバック内で then と nextTick | nextTick → then（R2 に戻る） |
| E2d | 拡張子 .js・package.json に type なし: import 文の有無だけ変える | import なし: nextTick 先、import あり（構文検出で ESM）: then 先 |
| E3 | timers 内: 同 delay の setTimeout 2 個、それぞれ then と nextTick を積む | t1 → tick1 → p1 → t2 → tick2 → p2 |
| E4a | メインで setTimeout0 vs setImmediate を N 回別プロセス実行（CJS/ESM） | 両方の順が出現（比率は環境依存） |
| E4b | fs.readFile コールバック内で同じ | N 回すべて immediate 先 |
| E4c | メインで 5ms 同期待ちしてから登録 | 登録後 5ms 待つ → ループ開始時に満了済み → すべて timeout 先 |
| E5 | 10ms タイマー + readFile + 別プロセスから 20ms 時点で TCP データ着信 + setInterval 10ms、その間 200ms 同期ループ | タイマー/readFile/データの各コールバックはすべて ≥200ms（ループ終了後）。interval はブロック中 0 回 |
| E6 | 同じ 200ms 仕事を: (a) 一括同期 (b) 小分け + setImmediate (c) 小分け + Promise/queueMicrotask (d) 小分け + nextTick (e) Worker | 10ms ごとの setInterval の最大遅延: a ≈200, b 小 (数 ms), c ≈200, d ≈200, e 小 |
| E6d | 分割版の差分テスト（空配列、長さ 1、割り切れない、chunk > 長さ、chunk 0/負/NaN、浮動小数、NaN 要素） | 有効な chunk では同期版と完全一致。chunk<=0/NaN は無限ループ危険 → ガードが必要 |
| E7 | async a(await×2)/b(await×1)/then/sync | a1 b1 sync a2 b2 p a3 |
| E7b | async 関数が return Promise.resolve(x) vs return x、await 経由で後続が何ティック遅れるか | return x: 1 ティック、return promise: 3 ティック |
| E7c | await 前に重い同期処理がある async 関数を呼ぶと呼び出し側も止まる | 「async を付けても同期部分は呼び出し元を止める」 |
| E8 | マイクロタスク連鎖 200ms（Promise 再帰） | setTimeout(0) は連鎖終了まで遅延（≈200ms） |

## 3. 観測結果

（実行後に追記）

### 観測（実物観測: Node v26.7.0 win32 x64, 2026-11-26）

| ID | 観測 | 予測との一致 |
|---|---|---|
| E1 (.cjs) | sync, nextTick, then, queueMicrotask, timeout, immediate（20/20 回同じ） | 一致（timeout/immediate の順は E4 参照、E1 ではたまたま全回 timeout 先） |
| E1 (.mjs) | sync, then, queueMicrotask, nextTick, timeout, immediate（20/20） | 一致 |
| E2b (.mjs) | sync, then1, then2, then3, nextTick | 一致 |
| E2c (.mjs) | timeout body, nextTick (in timeout), then (in timeout) | 一致 |
| E2d | detect/plain.js: sync, nextTick, then ／ detect/with-import.js: MODULE_TYPELESS_PACKAGE_JSON 警告の後 sync, then, nextTick | 一致 |
| E3 | t1, nextTick from t1, then from t1, t2, nextTick from t2, then from t2 | 一致 |
| E4 (N=100 プロセス) | main.cjs: timeout 先 3 / immediate 先 97、main.mjs: 4 / 96、io.cjs: 0 / 100、io.mjs: 0 / 100、busy5ms.cjs: 100 / 0。所要 24 s | 一致（比率は環境依存。E1 では 20/20 timeout 先 → 同期部分の量で変わる） |
| E5 (block=200ms, 3 回) | syncEnd 200.1、TCP data 200.7（サーバー送信は接続から 26〜36ms 時点）、setTimeout 10ms → 201.9〜202.1、readFile → 202.5〜202.7、setInterval 10ms 初回 201.8〜202.1、ブロック中 interval 0 回、ブロック後は追いつき連発せず 10〜20ms 間隔 | 一致 |
| E5 (block=0, 3 回) | readFile 1.2、setTimeout 10ms → 12.9〜24.5（Windows のタイマー粒度で遅れ）、TCP 22.5〜29.1 | 基準 |
| E6 (N=12e6, CHUNK=5e4 → 240 分割, 3 回の中央値) | idle: maxGap 16.4 / sync: total 243.8, maxGap 244, interval 0 回 / setImmediate: 229.8, 10.6, 22 回 / setTimeout0: 3585.6, 17.0, 234 回 / queueMicrotask: 237.5, 237.7, 0 回 / nextTick: 235.4, 235.6, 0 回 / worker-copy: 311.8, 31.8, 19 回 / worker-shared: 264.9, 20.5, 17 回。全方式で結果値一致 | 一致。追加発見: Windows では setTimeout(0) 分割が 1 区切り ≈15ms（idle の 10ms interval が 16.4ms 間隔→タイマー粒度）で総時間 15 倍。Worker へ大配列をコピーすると main が ≈30ms 止まる |
| E6d | 9 入力 × 6 chunk × 4 方式（setTimeout0 は短いもののみ）= 207 比較で不一致 0。chunk 0/-1/NaN/1.5/"10"/undefined はガードで RangeError | 一致（ガードなしで chunk 0 は start += 0 の無限ループになる → ガード必須） |
| E6e/f | 分割の途中で別コールバックが配列を書き換えると結果が変わる（9.0929… vs 7.6396…）。slice したスナップショットを渡せば一致 | 反例: 分割は「途中で他の処理が割り込む」という意味変化を伴う → 本文で条件明示 |
| E7 (.cjs/.mjs) | a1 b1 sync a2 b2 p a3（両方同じ） | 一致 |
| E7b | return 1 / await Promise.resolve(1) / await 1 → 1 ティック、return await Promise.resolve(1) / await thenable → 2、return Promise.resolve(1) → 3 | 一致 |
| E7c | heavy() が Promise を返したのは 100.1ms、setTimeout 0 は 103.0ms | 一致 |
| E8 | Promise 連鎖が 200.0ms まで（828,619 段）続き、setTimeout 0 は 219.3ms | 一致 |
| E9 (.cjs/.mjs, 各 20 回) | readFile コールバック内: async start, sync end, nextTick, then, after await, immediate, timeout（全回・両形式同じ） | 一致（ESM でもコールバック内は CJS と同じ） |

不一致: なし（改訂 0 のまま確定）。成立範囲の限界: 計測は Windows のみ。Linux/macOS のタイマー粒度は未計測 → 「setTimeout(0) 分割の遅さ」は Windows での観測として書く。
| E10 (pbkdf2 1.2M 回, 3 回ずつ) | pbkdf2Sync: total 210.6〜219.7, maxGap 210.6〜219.7 ／ pbkdf2（コールバック版）: total 212.8〜226.0, maxGap 16.6〜19.1。鍵は同一（2817a988f9b503bb…） | 予測（非同期 API はスレッドプールで計算 → main は止まらない）と一致 |
| E11 | monitorEventLoopDelay(resolution 10): 200ms ブロックで max 215.2 / 215.6ms、p50 15.2 / 15.5ms | 診断ツールとして使えることを確認 |

### 照合済み模型
- sim.mjs: R1〜R7 を最小実装。e1.cjs/e1.mjs/e7.cjs/e7.mjs/e9.cjs/e9.mjs/e3.cjs の 7 ケースでログ順が実物と完全一致（ALL MATCH）。キュー中身の列は模型の出力（実物では直接観測不可）として図に使う。簡略化: タイマーの満了判定は「ループ開始時に満了済みか」のフラグのみ。pending/idle/prepare/close フェーズ、unhandled rejection 処理、async_hooks は省略。

### 追加の一次資料確認
- doc/api/crypto.md: pbkdf2 は callback 指定時に libuv のスレッドプールを使う。
- doc/api/packages.md「Syntax detection」: v22.7.0 から既定で有効。.js で package.json に type が無い（または package.json が無い）曖昧な入力は、import/export 文や import.meta があれば ESM として扱う。
- doc/api/worker_threads.md: JavaScript を並列に実行するスレッド。
- doc/api/perf_hooks.md: monitorEventLoopDelay。
- capture.json: 決定的順序実験と単発の時間計測（E7c: 100.1 / 103.2ms、E8: 209.2ms で 826,492 段、timeout 228.9ms）を再取得。図・本文の数値はここと e4/e5/e6/e10/e11_result.json から生成。
| E4d (各 50 回, 標準出力はパイプ) | e4_main に console.log 4 行追加: timeout 先 50/50 ／ console.log なしで Promise・queueMicrotask・nextTick だけ追加: 10/40 ／ e1.cjs: 50/0 | 冒頭コードでタイマーが先なのは主に console.log の処理時間によると判断（一条件差で確認） |
| E12 | 空の Worker を起動して最初のメッセージを受け取るまで: 24.3, 21.3, 21.1, 21.4, 21.0 ms | Worker の起動コストの根拠 |

- 一次資料: doc/api/cli.md UV_THREADPOOL_SIZE … fs の全 API（監視と明示的同期を除く）、pbkdf2 等の非同期 crypto がスレッドプールを使う。doc/api/zlib.md … 非同期の圧縮はスレッドプールで実行。

## 4. 隔離監査と構造修復（1 周）

- 幾何検査（初稿）: F=0, W=0（初回 W=11 → 輪の図のラベル衝突、参照欄の長括弧、p.env 行長、見出し直後の本文欠落を構造修正）。初稿を draft-before-repair.html として保存。
- 事実監査（pi, claude-opus-5-5, thinking high, 4m28s）: F1 0 / F2 1 / F3 0 / F4 2。
  - F2-1: 「ESM のトップレベルだけはマイクロタスクが先」は過大。CJS でも then / await の続きの中で積んだ nextTick はマイクロタスクキューが空になるまで待つ。→ 自分で e13_inmicro.cjs/.mjs を実行し再現（両形式とも after await body, then, queueMicrotask, nextTick×2）。模型（sim.mjs）は元々この挙動を含み 9 ケース ALL MATCH。規則 2 の文、async 節、ESM 条件、L2 の CJS/ESM 節、L3 手順 3 を「マイクロタスク処理中に積まれた nextTick は後回し」を主語にした骨格へ書き直し、比較表に 1 行追加。
  - F4-1: close イベントのコールバック内では setImmediate 先が保証されない。→ e14_close.cjs を 40 回実行し timeout 先 15 / immediate 先 25 を再現。L1・L3 の対象を「I/O 段階で呼ばれるコールバック」に限定し、L2 に close の 1 段落と実測を追加。
  - F4-2: キャプションの「遅れ（12.9〜24.5）」は呼ばれた時刻。→ 文を書き直し。
- 認知負荷監査（pi, thinking medium, 2m05s）: A1 1 / A2 3 / B 0 / C 0。L1 予測確認は 2 問とも正答（D→C→B→A、ループ後に呼ばれる）。実物（e1.cjs, e5）と一致。
  - A1: 「a: await 1 の続き」が `await 1` と紛らわしい → 「a の 1 回目の await の後」等へ改名。
  - A2: 「規則 1 と 3」「規則 4」「規則 3」「規則 2」の番号参照 → 内容を直接書く文へ置換（番号参照 0 件）。
  - 付記: TCP 送信時刻 20ms（設定）と 35ms（実測）の食い違い → キャプションで設定値と実際の送信時刻（21〜36ms）を分けて記述。
- 修復後: sim ALL MATCH、e6d 差分テスト 207 件不一致 0、幾何検査 F=0 / W=0、図 8・SVG 4・表 5（初稿と同数）。
- 最終値の出所: capture.json（再取得で E8 は 212.3ms / 840,040 段 / timeout 231.8ms、E7c は 100.1 / 103.1ms）。
