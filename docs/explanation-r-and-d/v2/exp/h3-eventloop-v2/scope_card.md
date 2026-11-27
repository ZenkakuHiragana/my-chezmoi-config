# 射程カード

## 公開契約部分（監査者へ渡してよい）

- 解説の対象：Node.js v26.7.0 におけるイベントループと各キュー（同期実行・process.nextTick キュー・Promise マイクロタスクキュー・libuv のフェーズ：timers / poll(I/O) / check(setImmediate) / close）の仕組みと、それによって決まるコールバックの実行順、およびブロッキング。
- 対象読者と既知の前提：JavaScript の Promise・async/await・setTimeout・コールバックを日常的に書いている開発者。イベントループの内部構造（フェーズ、マイクロタスク）は名前を聞いたことがある程度。
- 入口の問い：
  1. なぜ `setTimeout(fn, 0)` より `Promise.then` のほうが先に実行されるのか。
  2. なぜ重い同期ループが走ると、タイマーも非同期 I/O のコールバックも止まってしまうのか。
- 読後の到達目標：実務上の判断・対策まで（実行順の予測、ブロッキングの回避判断）。
- 削除不可の達成項目：
  A1. `setTimeout(...,0)` より `Promise.then` が先に実行される理由を、キューの仕組みから説明する。
  A2. 重い同期ループでタイマーと非同期 I/O コールバックが止まる理由を説明し、Node.js での実測で示す。
  A3. `async/await` を含むコードの実行順の決まり方（await の前後でどこが同期か、await 後がマイクロタスクになること）を説明し、具体例で予測できるようにする。
  A4. CommonJS と ESM で挙動に差が出る場面（特に process.nextTick と Promise の順序、トップレベル await）を実測付きで示す。
  A5. I/O コールバックの内外で挙動に差が出る場面（setTimeout 0 と setImmediate の順序）を実測付きで示す。
  A6. 実行順を予測する手順と、ブロッキング回避の判断基準（分割、setImmediate による譲渡、Worker への移譲など）を、モデルのどこが変わるから効くのかと結び付けて示す。
  A7. Node.js（v26.7.0）での実測と具体例を交える。単一の自己完結 HTML（外部 CDN 非依存）。
- 含める層：L0, L1, L2, L3, L4
- 明示的な非対象：
  - ブラウザのイベントループ（レンダリング、requestAnimationFrame）との詳細比較
  - libuv スレッドプールのサイズ調整や OS 別 I/O 多重化（epoll/kqueue/IOCP）の内部
  - async_hooks / AsyncLocalStorage の内部
- 第 1 停止点（L1 末尾）で読者が正しく答えられる予測・問い：
  - CommonJS の同期コードで setTimeout(0)、Promise.resolve().then、process.nextTick、console.log を並べたときの出力順。
  - 同期ループが 200ms 走っている間に期限が来た setTimeout(…, 10) がいつ実行されるか。
- 出力形式・作業場所：単一 HTML（index.html）、作業場所 C:\Users\nanashi\.local\share\chezmoi\.pi\work\explanation-r-and-d\v2\exp\h3-eventloop-v2
