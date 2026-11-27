# 根拠の台帳

## 1. 使える実物と一次資料

- 実物: Node.js v26.7.0（libuv 1.52.1, V8 14.6.202.34-node.28）, Windows 11 (MINGW64), 16 論理 CPU
- 一次資料（v26.7.0 タグから取得、work/src/ に保存）:
  - lib/internal/process/task_queues.js … runNextTicks / processTicksAndRejections / nextTick / queueMicrotask
  - src/api/callback.cc … InternalCallbackScope::Close（C++→JS コールバック後に microtask checkpoint と tick callback を走らせる）
  - lib/internal/timers.js … setTimeout の 1ms 丸め（L220-242）、processTimers / listOnTimeout / processImmediate の各コールバック間 runNextTicks
  - deps/uv/src/win/core.c L701-761, deps/uv/src/unix/core.c L427-492 … uv_run のフェーズ順
  - src/api/embed_helpers.cc … SpinEventLoopInternal（uv_run(UV_RUN_DEFAULT) → beforeExit）
  - doc/api/process.md, doc/api/timers.md, nodejs/learn event-loop-timers-and-nexttick.md
- 直接観測できない内部量: 各キューの瞬間の長さ、現在のフェーズ、スレッドプールのワーカー内での完了時刻（コールバック到着時刻からしか推定できない）

## 2. 操作モデル（v0、実行前に固定）

状態変数:
- S: JS の呼び出しスタック（単一スレッド、横取りなし）
- T: nextTick キュー（Node 側 JS の FixedQueue）
- M: V8 マイクロタスクキュー（Promise 反応、await の続き、queueMicrotask）
- L: libuv ループのフェーズと各フェーズの待ち行列
  - timers: 期限付きタイマー（setTimeout の 0 は 1ms に丸め）
  - pending: 前周回で持ち越された一部 I/O コールバック
  - idle/prepare: 内部用
  - poll: I/O 完了の取り出しと待機。待機上限 = 最も近いタイマー期限まで。setImmediate があれば待たない
  - check: setImmediate
  - close: close コールバック
  - uv_run(DEFAULT) は開始時に一度 timers を処理し、その後 [pending → idle/prepare → poll → check → close → timers] を回る

遷移規則:
- R1 実行は完了まで: S が空にならない限りループはどのフェーズにも進まない。
- R2 区切りごとの排出: 「1 個のマクロタスク」（メインスクリプト、各タイマーコールバック、各 immediate、各 I/O コールバック）の後、Node は T と M を空になるまで排出する。順序は T をすべて → M をすべて → T に新規があれば繰り返し（processTicksAndRejections）。ただし T が空なら M の checkpoint のみ。
- R3 マイクロタスク中に積まれたマイクロタスクも同じ排出で実行される（M が空になるまで）。よって M/T を無限に積むとループに戻れない（飢餓）。
- R4 ESM: モジュール本体の評価は V8 のモジュール評価（Promise ベース）の中で走るため、トップレベル終了後、まず M が排出され、その後 T。→ トップレベルの nextTick と then の順が CJS と逆転する。
- R5 setTimeout(0) と setImmediate の順:
  - メインスクリプトから: ループ開始時の timers 処理時点で 1ms 経過していればタイマー先、そうでなければ immediate 先 → 非決定的。
  - I/O コールバック内から: poll の直後が check → immediate が常に先。
  - タイマーコールバック内から: 次は pending→poll(待たない)→check → immediate が先。
- R6 async/await: async 関数は最初の await まで同期実行。`await v` は v が解決済みでも続きを M に積む（最低 1 ティック）。ネイティブ Promise を await すると 1 ティック、thenable なら追加 1 ティック、async 関数から Promise を return すると呼び出し側の解決が 2 ティック遅れる。
- R7 ブロッキング: 同期処理中も OS / スレッドプールの仕事（fs, crypto.pbkdf2 など）は並行に進むが、コールバックは S が空になってからしか実行されない。ブロック解除後の最初の周回では timers が poll より先なので、期限切れタイマーが I/O コールバックより先に走る。
- R8 回避策: 処理を分割して setImmediate で区切ると、区切りごとにループが一周し、タイマーや I/O が割り込める。Promise / queueMicrotask で区切っても R3 によりループに戻らないので効果がない。Worker スレッドは別スレッドで計算するのでメインのループは止まらない。

## 3. 区別格子と事前予測（実行前に固定）

| ID | ケース | 予測 |
|---|---|---|
| E1 | CJS: sync, setTimeout0, setImmediate, then, nextTick, queueMicrotask | sync → nextTick → then → queueMicrotask → (timeout/immediate は非決定) |
| E2 | E1 を ESM で | sync → then → queueMicrotask → nextTick → (非決定) |
| E3 | setTimeout0 vs setImmediate をメインから 200 回 (CJS/ESM) | 両方の順が観測される（比率は環境依存） |
| E4 | fs.readFile コールバック内で setTimeout0 vs setImmediate 200 回 | immediate 先が 200/200 |
| E5 | setTimeout コールバック内で同上 200 回 | immediate 先が 200/200 |
| E6 | 2 つの setTimeout0 それぞれの中で then | t1, p1, t2, p2（タイマー間で排出） |
| E7 | then の中で nextTick, then の中で then | 既に積まれた M を全部終えた後に nextTick |
| E8 | async/await 順序（最初の await まで同期、await 値 1 ティック、thenable 2 ティック、return promise 遅延） | R6 のとおり |
| E9 | 10ms タイマー + fs.readFile + pbkdf2(約100ms) を開始し、同期 200ms ブロック | タイマー/IO コールバックとも ~200ms 以降、順は timer → fs/pbkdf2。pbkdf2 は 300ms でなく ~200ms 付近 |
| E10 | ブロック時間 0/50/100/200ms でタイマー 10ms の遅れ | 遅れ ≈ max(10, ブロック時間) |
| E11 | マイクロタスク再帰 100ms / nextTick 再帰 100ms でタイマー 0 の遅れ | ~100ms 遅れる（同期ブロックと同じ） |
| E12 | 回避策: 一括 / setImmediate 分割 / Promise 分割 / Worker で、5ms 周期タイマーの最大遅延と結果の一致 | 一括と Promise 分割は大遅延、setImmediate 分割と Worker は小さい。合計値は全手法で一致 |
| E13 | 差分テスト: 分割合計の意味保存（空配列、要素数がチャンクで割り切れない、チャンク 1、負数・小数、NaN 混入） | 全一致（NaN 混入も NaN で一致） |
| E14 | ESM トップレベル await 後の setTimeout0 vs setImmediate（await が setTimeout 由来 / fs 由来） | どちらもマクロタスクのコールバックの中なので immediate 先 |

## 4. 実測結果と照合（すべて実物観測、Node v26.7.0 / Windows）

| ID | 観測 | 予測との一致 |
|---|---|---|
| E1 | CJS: ["sync","nextTick","then","queueMicrotask","timeout","immediate"]（timeout/immediate の順は回により変化） | 一致 |
| E2 | ESM: ["sync","then","queueMicrotask","nextTick","immediate","timeout"] | 一致（then/queueMicrotask が nextTick より先） |
| E2b | ESM でもタイマー/I/O コールバック内では nextTick → then | 一致（R4 の範囲はトップレベル） |
| E2c | ESM: トップレベル await の後（タイマー由来でも）then → nextTick | 模型改訂: 「マイクロタスクの中で走るコードから積んだ場合は M が先」に一般化（下記 R4'） |
| E2d | CJS: then コールバックの中で then と nextTick を積む → then → nextTick | R4' と一致 |
| detect | type 指定なしの .js: import 文なし → nextTick 先、import 文あり → ESM として再解析され then 先（MODULE_TYPELESS_PACKAGE_JSON 警告） | R4' と一致 |
| E3 | メインから setTimeout0 vs setImmediate を各 100 回: CJS timeout 先 7 / immediate 先 93, ESM 7/93, ESM で `await null` 後 6/94 | 一致（両順あり） |
| E3b | 介入: スケジュール後 2ms / 5ms 同期待ち → timeout 先 50/50 | 一致（1ms 経過が判断条件） |
| E4 | readFile コールバック内: immediate 先 200/200 | 一致 |
| E5 | setTimeout コールバック内: immediate 先 200/200 | 一致 |
| E14 | ESM: setTimeout 由来の TLA 後 0/100（immediate 先 100）, fs/promises 由来の TLA 後 0/100 | 一致 |
| E6 | ["i1","ip1","i2","t1","n1","p1","t2","p2"]（タイマー同士、immediate 同士の間でも排出。この回は immediate が先） | 一致 |
| E7 | ["tick X","tick from X","then A","then B","then from X","then from A","tick from A"] | 一致 |
| E8 | await 1 / await Promise / await async(return 値): 1 ティック、thenable: 2、return await promise: 2、return promise: 3（CJS/ESM 同じ） | 一致 |
| quiz | readFile コールバック内の 9 行の順序が 100/100 回同一、ESM でも同一 | 一致 |
| E9 | pbkdf2(600000) 単独 104.0/110.5/103.4ms。200ms ブロック中に開始: timer10=200.2, pbkdf2=200.3, readFile=200.7（3 回とも同傾向）。50ms ブロック: timer 50.2, readFile 50.7, pbkdf2 107.5 | 一致（スレッドプールの仕事は並行、コールバックは解除後。解除直後はタイマーが先） |
| E10 | ブロックなしの setTimeout(10) 実測 15.0〜21.2ms（Windows のタイマー粒度） | 環境要因として記録。成果物で「10ms ちょうど」とは書かない |
| E11 | 100ms の仕事を sync / queueMicrotask 再帰 / Promise 再帰 / nextTick 再帰で行うと timer0 と readFile は 100.2〜100.9ms。setImmediate 再帰なら timer0=0.9ms, readFile=1.4ms | 一致（R3, R8） |
| E12 | N=3e6, chunk=3e4, 3 回: sync total 154-158 / maxGap=total / ticks 0 / io 0; promise 同様; immediate total 155-162, maxGap 6.7-7.1, ticks 28; timeout0 total 215-240, maxGap 7.2-12.9; worker total 188-191, maxGap 5.3-5.4。chunk=1e4: immediate 166-168ms, timeout0 383-384ms。結果は全手法 4.0253452755648595 で一致 | 一致。追加知見: setTimeout(0) 区切りは区切りごとに待ちが入り総時間が伸びる |
| E13 | 純粋関数なら 14 ケース（空、端数、chunk1、chunk>len、NaN、-0、Infinity、文字列連結、型混在、疎配列、大規模）すべて Object.is 一致。chunk 0/-1/1.5/NaN は RangeError。反例: 処理中に別コードが配列を書き換えると sync=10 に対し chunked=604。例外は同期 throw から Promise の reject に変わる | 意味が変わる条件を成果物に明記する |

### 模型の改訂（1 回目）
- R4' : 新しく積まれた nextTick と then のどちらが先かは「積んだコードが何の中で走っているか」で決まる。
  - マクロタスク（CJS のトップレベル、タイマー/immediate/I/O コールバック）の中から積んだ → T が先（Node は T を全部 → M を全部 の順で排出）。
  - マイクロタスク（then コールバック、await の続き、ESM のトップレベル評価）の中から積んだ → M が先（V8 のマイクロタスク排出は M が空になるまで続き、その後に T へ戻る）。
  - 一次資料: ESM エントリは runEntryPointWithESMLoader → ModuleJob.run() 内で `await this.#instantiate()` の後に `this.module.evaluate()` を呼ぶ（module_job.js L558-569）。
- 未解消の不一致: なし。
- 成立範囲の限界: 比率（7/93 など）とミリ秒値はこの Windows 環境の観測で、他環境で同じ比率になるとは主張しない。setTimeout(0)/setImmediate の順は「非決定」とだけ主張する。
| quiz-esm | quiz_io.mjs 20 回すべて CJS と同一順 | 一致 |
| e1_console | console.log 版でも CJS: sync nextTick then queueMicrotask timeout immediate / ESM: sync then queueMicrotask nextTick timeout immediate | 一致 |
| E15 | 空の Worker の起動〜最初のメッセージ: 26.3 / 25.1 / 25.8ms | Worker 版の総時間差（185-157=28ms）の大半と整合 |
| src | env.cc ToggleImmediateRef: "Idle handle is needed only to stop the event loop from blocking in poll."; unix/core.c uv__backend_timeout: idle_handles 非空なら 0 | 一次資料確認 |

## 5. 独立監査（1 回目）で確認された衝突と対応
- C1（挙動の不一致）: 「setTimeout(0) は 1ms 経過しなければ実行されない／1ms 以上たってから」は誤り。libuv の時計は整数ミリ秒の切り捨てで、判定は now - _idleStart < msecs。自分でも再現: e16（I/O コールバック内から 300 回）min=0.016ms, median=15.003ms, under1ms=4。監査者 delay.cjs: min 0.028 / median 15.366 / <1ms 10/500, yieldgap_io: 299 回すべて <1ms（平均 0.495ms）。
- C2（定量的・内部矛盾）: 7 章「区切るたびに 1ms 以上」と自分の実測（(219-158)/99≈0.62ms, (383.6-167)/299≈0.72ms）が矛盾。追加測定: 並行 I/O なしだと timeout0 区切り 1505.9/1469.1/1478.1ms、immediate 162.2/161.4/162.2ms。
- C3（内部矛盾）: 「JS を実行するのは 1 本のメインスレッドだけ」と Worker の記述が矛盾。worker_threads.md L1472「The Worker class represents an independent JavaScript execution thread.」で 1 イベントループ 1 スレッドへ限定。
- 対応: 中心モデルは破綻していないため、該当文言のみ修正（冒頭回答、1 章、2 章に時計の説明と実測を追加、6 章、7 章の setTimeout(0) 項目と判断リスト、注記に一次資料追加）。
- 再検証: 監査者の delay.cjs / yieldgap_io.cjs / avoid.cjs / chunked_diff.cjs を再実行し修正後の記述と矛盾なし。修正後 index.html に「1 ミリ秒以上」「1 ミリ秒が経過していなければ」「メインスレッドだけ」の文言 0 件。check-page 1280/390 で問題 0 件、図 3 のラベルはみ出しを修正して再描画確認。
- 残存する確認済み衝突: なし。
