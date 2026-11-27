# 依頼の約束

- 対象: Node.js v26.7.0 のイベントループと各キュー（nextTick キュー、V8 マイクロタスクキュー、libuv の各フェーズ: timers / pending / poll / check / close）
- 答えるべき問い:
  1. なぜ `setTimeout(fn, 0)` より `Promise.then` が先に実行されるのか
  2. なぜ重い同期ループが走るとタイマーも非同期 I/O コールバックも止まるのか
  3. `async/await` を含むコードの実行順はどう決まるのか
  4. CommonJS と ESM、I/O コールバックの内外で挙動に差が出る場面はあるか
- 読者の目的: 実行順を予測できるようになること、ブロッキング回避の判断ができるようになること
- 出力形式: 単一で自己完結した HTML（外部 CDN なし）、日本語・です・ます調、ロールプレイ口調なし。Node.js での実測と具体例を含める
- 作業場所: C:\Users\nanashi\.local\share\chezmoi\.pi\work\explanation-r-and-d\v2\exp\h3-eventloop-v1（成果物は index.html）
- 依頼に含まれないもの（義務へ昇格させない）: ブラウザのイベントループ詳細、Worker の詳細 API 解説、async_hooks / AsyncLocalStorage、libuv の内部実装の網羅
