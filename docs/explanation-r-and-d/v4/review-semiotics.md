# 敵対的レビュー 2：記号論・非 VLM DOM 検査・実物コーパス破壊テスト（v4 設計提案書）

独立サブエージェント `38ae7811-28b4-4622-b8a7-6c833232478e`（Gemini 4 Hydrogen）による、Phase 1〜3 実物 HTML 8 本および現行 `check-visual.mjs` への破壊テスト記録。

## 実物 HTML から暴かれた致命点（P0）と確定対処

1. **P0-1（MathML の `check-visual.mjs` 誤爆＆サイレント消失）**:
   - 現行 `check-visual.mjs` L690 (`F-3` `< 9px`) は `sup, sub` しか免除しておらず、Chrome 157 MathML Core の `0.71×` 縮小（2 段添字や表内分数＝8.0〜8.5px）で `F-3` 即死する。L719/L749 も `math` 未除外のため `W-paren`/`W-path` 誤爆。
   - さらに Chrome MathML Core は廃止要素 `<mfenced>` や `<msup>/<msub>/<mfrac>` の子要素 3 個以上を **`<merror>` を出さずにサイレント破壊** する。
   - **対処**: `check-visual.mjs` に **MathML Core 構文バリデータ（`F-0`：`mfenced` 禁止、2 項/3 項要素の子要素数検査、空要素・0 サイズ禁止）** を追加し、L690/L719/L749 を `<math>` 対応へ修正、`.formula` と `<math>` を分離集計する。
2. **P0-2（`W-math-deficit` の `<code>` 擬装すり抜け＆通常文誤爆）**:
   - `h5-dda-a`（試作 γ）は数式をほぼ全部 `<code>`（中央揃え `<code>p(t) = o + t·d</code>` 等）に隠し、`h5-dda-sol-v3`（試作 β）は `<div class="formula">` を使用。単純に `code` を除外すると試作 γ を 100% 見逃す。一方、`h3-eventloop-a`（良作 Z）L1008 `×` や `h4-utf8-a` L37 `5+6=11`・L195 JS 式へ誤爆しやすい。
   - **対処**: `<math>` / `.katex` が 0 件のページに対し、① `.formula` 非 MathML、② 中央揃え独立 `<code>` 内の数式、③ コード構文（`===`, `=>`, `&&`, `;` 等）と純数字算術・日本語名詞間 `×`/`≠` を除外した多信号数式トークン（2 ブロック以上）で `W-math-deficit` 発火。
3. **P0-3（SVG 線分×文字交差の 5 つの誤爆爆弾）**:
   - AABB 判定は斜め光線（`h5-dda-v3` L70）で全誤爆。背景の薄いグリッド線（`r3-eventloop-v3` L158 `#e5e7eb`、`h5-dda-v3` `#cbd5e1`）は大量誤爆。閉じた塗りつぶし `<path>`・`<marker>`・下線余白も誤爆。
   - **対処**: `<line>` 厳密線分交差＋`<path>/<polyline>` `getPointAtLength()`＋`getScreenCTM()` 実幾何サンプリング、`<defs>/<marker>` ＆閉じた塗りつぶし面除外、テキスト上下余白を詰めたグリフ核（`top+0.14h .. bottom-0.18h`）への `>= 2px` 貫通、および **「DOM 順で前面上描きは無条件警告／背面通過は不透明ハローなし かつ 低コントラスト補助グリッド以外（`contrast >= 2.2` または `sw >= 1.8`）のみ警告」** で実装。
4. **P0-4（全単射表の自己正当化封鎖・良作 Z `.env` 保護・単位別面積比）**:
   - 著者仕様を監査オラクルにせず上位不変規則（`<math>` 予約・宣伝メタ禁止・警告色比例性・実測環境バージョン保護）で判定し、`--dump-audit` に **単位別面積統計（`PROSE` vs `VISUAL/DEMO` vs `TABLE`）** と **SVG 未ラベル色×形状クラス集計** を追加する。
5. **P0-5（`<canvas>` 盲点と動的 SVG の `--state` 検査）**:
   - 原則 `<svg>` 統一（`h5-dda-v3` `#demo-svg` の `<text>` 0 個も露出）。真に `<canvas>` を使う場合のみ非空描画チェック（`F-0`）＋DOM/SVG ラベル層＋`UNVERIFIED: canvas-opaque` 強制出力。インタラクティブ UI がある場合は `--state` 検査を必須化する。
6. **P1-8（`check-visual.mjs` L426 `<figcaption>` 必須 `F-0` と S2 の整合）**:
   - `<figcaption>` は「1 行の図タイトル・要点」として維持し、色・形・番号の凡例解説を書かない契約へ統一する。
