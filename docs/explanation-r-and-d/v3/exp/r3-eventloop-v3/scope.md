# 射程カード（r3-eventloop-v3）

## 公開契約部分（事実監査者へ渡す）

- 解説の対象：Node.js v26.7.0 のイベントループ（libuv のフェーズ）と、process.nextTick キュー・Promise マイクロタスクキューの処理順。async/await の再開順。CommonJS と ESM のエントリ実行の違い。I/O コールバック内外での setTimeout / setImmediate の順序。同期処理によるブロッキングと回避。
- 対象読者と既知の前提：JavaScript の Promise / async/await / setTimeout を日常的に書いている Node.js 開発者。イベントループのフェーズ名や microtask の仕様は詳しく知らない。
- 入口の問い：
  1. なぜ `setTimeout(fn, 0)` より `Promise.resolve().then(fn)` が先に走るのか。
  2. なぜ重い同期ループが走ると、タイマーも I/O コールバックも止まるのか。
- 読後の到達目標：仕組み理解に加えて、実務上の判断（実行順の予測、ブロッキング回避策の選択）まで。
- 削除不可の達成項目：
  1. setTimeout(0) より Promise.then が先に実行される理由を、マクロタスク（イベントループのフェーズ）とマイクロタスクの区別から説明する。
  2. 重い同期ループがタイマーと非同期 I/O コールバックの両方を止める理由を説明し、Node.js での実測で示す。
  3. async/await を含むコードの実行順の決まり方（await 前の同期実行、await ごとの再開がマイクロタスクになること）を説明し、具体例で予測できるようにする。
  4. process.nextTick とマイクロタスクの関係を扱う。
  5. CommonJS と ESM で挙動に差が出る場面を、実測付きで示す。
  6. I/O コールバックの内側と外側で setTimeout(0) / setImmediate の順序が変わる場面を、実測付きで示す。
  7. イベントループのフェーズと各キュー（タイマー、ポーリング（I/O）、チェック（setImmediate）、クローズ、nextTick、マイクロタスク）の仕組みを図で示す。
  8. 実行順の予測手順と、ブロッキング回避の判断基準（分割 + setImmediate、Worker スレッド、非同期 API の選択など）を、モデルのどこが変わるから効くのかに結び付けて示す。マイクロタスクの連鎖でも止まる（飢餓）ことを含める。
  9. 単一 HTML ファイル、外部 CDN 非依存。
- 含める層：L0、L1、L2、L3、L4
- 明示的な非対象：
  - ブラウザのイベントループ（レンダリングのステップなど）との詳細比較
  - libuv スレッドプール（UV_THREADPOOL_SIZE）の内部チューニングや OS ごとの I/O 多重化の詳細
  - Worker スレッド間通信や Atomics の詳細 API

## 内部設計部分（監査者へ渡さない）

- 第 1 停止点（L1 末尾）で読者が正しく答えられる予測・問い：
  - Q1: `setTimeout(A,0); Promise.resolve().then(B); process.nextTick(C); console.log(D)` を CommonJS で実行した順（D, C, B, A）。
  - Q2: 200ms の同期ループ中に満了した 10ms タイマーはいつ走るか（ループ終了後、マイクロタスク処理の後）。
- 出力形式：単一 HTML（index.html）。外部 CDN 依存なし。
- 作業場所：C:\Users\nanashi\.local\share\chezmoi\.pi\work\explanation-r-and-d\v3\exp\r3-eventloop-v3（中間記録・スクリプト・一時ファイルはすべてこの中）
