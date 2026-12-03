# explanation-r-and-d アーカイブ

このディレクトリは、`.pi/work/explanation-r-and-d/` で進めている解説生成スキル（`clear-explainer`）の試行錯誤（第 1 世代〜第 4 世代）から、設計記録・評価レポート・スキル定義・比較パック・最終成果物・各実験の台帳および監査メモだけを抜き出して保存したものである。ベンチマーク用の SQLite データベース（約 3.3 GB）、中間テストデータ、スクリーンショット、外部仕様書のコピー、ビルドキャッシュなどは除外している。

経緯のまとめは [良い説明とは何なのか Part 6](../diary/2026-11-27-better-explanation-6.md) を参照。

## 主な入口

- 作業の進め方と守るべきルール：[POLICY.md](POLICY.md)
- 解説の設計方針・第 4 世代の理論ベースライン・運用メモ：[CONTEXT.md](CONTEXT.md)
- 比較パック（ブラウザで開く）
  - 第 1 世代：[comparison-index.html](comparison-index.html)（[報告書](dogfood-report/index.html)）
  - 第 2 世代：[v2/comparison-v2.html](v2/comparison-v2.html)（[報告書](v2/dogfood-report-v2/index.html)）
  - 第 3 世代：[v3/comparison-v3.html](v3/comparison-v3.html)（[評価レポート](v3/review/eval-report-v3.md)）
  - 第 4 世代：[v4/comparison-v4.html](v4/comparison-v4.html)（[評価レポート](v4/review/eval-report-v4.md) ／ [人間実読の原文記録](v4/review/human-coldread-v4.md)）

## 2026-12-02 に足したもの

[良い説明とは何なのか Part 8](../diary/2026-12-02-better-explanation-8.md) が参照する記録と、その記録を読むのに要るものだけを足した。

- 読者の状態をモデルにして、ページをたどって事象を検出する案の記録：[model/reader-model.md](model/reader-model.md)
- その手順の案の最後の版：[model/walk-procedure-v2.md](model/walk-procedure-v2.md)
- 別の文脈によるレビュー 3 件：[A](model/review/A.md)、[B](model/review/B.md)、[C](model/review/C.md)
- 文献を原典で確かめた結果：[L1](model/refs-check/result-L1.md)、[L2](model/refs-check/result-L2.md)、[L3](model/refs-check/result-L3.md)

たどらせた結果の生の記録、手順の案の前の版、画面の画像は入れていない。記録の中に出てくるパスは、作業したときの場所（`.pi/work/explanation-r-and-d/`）のままである。

## 説明スキルの検証に再利用するもの

- [集計の対照と、保存済みの図・掲載コードを使う確認例](clear-explanation-cases.md)
