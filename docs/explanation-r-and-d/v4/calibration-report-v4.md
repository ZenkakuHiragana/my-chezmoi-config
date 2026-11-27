# clear-explainer v4 凍結前較正レポート（DOM 検査 30 本 ＋ ブラインド S1〜S3 監査 6 本）

作成日: 2026-11-27  
対象資産:
- `v4/skill/clear-explainer/scripts/check-visual.mjs`
- `v4/skill/clear-explainer/references/audit.md`

---

## 1. 決定論的 DOM 検査（`check-visual.mjs` v4）の較正結果

ヘッドレス Chrome（`Chrome/157.0.8103.80`、幅 `1280 / 768 / 390`）で、合成フィクスチャ 20 本（既存 v2/v3 継承 14 本 ＋ v4 新設 6 本）と Phase 1〜3 実物コーパス 10 本（計 30 本）を検証した。

### 1.1 合成フィクスチャ 20 本（20 / 20 的中、偽陽性 0 件）

| フィクスチャ | 期待挙動 | 実測結果 | 判定 |
|---|---|---|---|
| `c01_sr_only_and_katex.html` | クリーン（`F=0, W=0`） | `F=0, W=0, U=0` | PASS |
| `c02_flex_tags_and_tall_cell.html` | 狭幅タグ折返し警告のみ（`F=0, W-wrap`） | `F=0, W=2(W-wrap)` | PASS |
| `c03_svg_rotated_and_dark_rect.html` | 回転 SVG・暗背景クリーン（`F=0, W=0`） | `F=0, W=0, U=0` | PASS |
| `c04_tech_prose_clean.html` | 通常日本語技術記事クリーン（`F=0, W=0`） | `F=0, W=0, U=0` | PASS |
| `m01`〜`m08`（viewport・溢れ・clip・rigid折返し・SVG極小/枠外・低コントラスト） | 各 `F-0`〜`F-4` 発火 | 全 8 本で該当 `F` コード発火 | PASS |
| `m09_undeclared_wrap_and_path.html` | `W-wrap`, `W-path` 発火 | `F=0, W=4(W-wrap,W-path)` | PASS |
| `m10_paren_and_heading.html` | `W-paren`, `W-heading` 発火 | `F=0, W=2(W-paren,W-heading)` | PASS |
| `v4_c05_svg_grid_and_halo_clean.html` | 薄グリッド線＋白ハロー保護テキスト免除 | `F=0, W=0, U=0` | PASS |
| `v4_c06_valid_mathml_nested_clean.html` | 入れ子 `<math>`（`<msub>` 2 段＋`<mfrac>`）免除 | `F=0, W=0, U=0` | PASS |
| `v4_m11_broken_mathml.html` | `<mfenced>` 禁止＋`<msup>` 3 子要素違反（`F-0 ×2`） | `exit=1, F=2(F-0)` | PASS |
| `v4_m12_empty_canvas.html` | 空 `<canvas>`（`F-0`）＋`canvas-opaque`（`U=1`） | `exit=1, F=1(F-0), U=1(canvas-opaque)` | PASS |
| `v4_m13_drawn_canvas_unverified.html` | 描画済 `<canvas>`（`F=0`）＋`canvas-opaque`（`U=1`） | `exit=0, F=0, U=1(canvas-opaque)` | PASS |
| `v4_m14_svg_line_text_hit.html` | 水平赤線の前面上描き貫通（`W-svg-line-text`） | `exit=0, F=0, W=1(W-svg-line-text)` | PASS |

※較正中に発見・修正したバグ：水平・垂直 `<line>`（片側 bbox 寸法が 0px）が共通 `isSrOnlyOrHidden` の `r.width < 0.5 || r.height < 0.5` で誤除外されていた欠陥を `v4_m14` で捕捉し、SVG ストローク線分用の可視性判定（`r.width < 0.5 && r.height < 0.5` のみ除外）へ修正して再検証済み。

### 1.2 実物コーパス 10 本（偽陽性 0 件・H5 全 3 本の敗因を機械検出）

| コーパス ID | 正体 | `F` | `W-math-deficit` | `W-svg-line-text` | `U` | 所見 |
|---|---|---:|---:|---:|---:|---|
| `GOOD_Z` | H3 Event Loop Opus A（良作） | 4（低コントラスト） | **0** | **0** | 0 | 日本語 `×`・コード・円環図への誤爆 0 |
| `BAD_Y` | H3 Event Loop Opus V2 | 0 | **0** | **0** | 0 | 誤爆 0 |
| `R3_V3` | H3 Event Loop Opus V3 | 0 | **0** | **0** | 0 | 誤爆 0 |
| `SLOP_Q` | H4 UTF-8 Sol A | 0 | **0** | **0** | 0 | 純数字算術・ビット列への誤爆 0 |
| `SLOP_P` | H4 UTF-8 Sol V2 | 0 | **0** | **0** | 0 | 誤爆 0 |
| `FAIL_ALPHA` | H5 DDA Opus V3（試作 α） | 0 | **1（5 箇所）** | **4（SVG#2,#4 前面上描き）** | 0 | 生数式 5 箇所＋光線が数字 `1`/`5` を貫通する実バグ 4 件を捕捉 |
| `FAIL_BETA` | H5 DDA Sol V3（試作 β） | 0 | **1（4 箇所, `.formula`×3）** | **3（SVG#2 背面貫通）** | 0 | 非 MathML `.formula` 3 枠＋SVG#2 線分貫通 3 件を捕捉 |
| `FAIL_GAMMA` | H5 DDA Opus A（試作 γ） | 2 | **1（4 箇所, 中央 `<code>` 擬装含む）** | 0 | **1（canvas-opaque）** | 中央揃え `<code>` 擬装数式と `<canvas>` 不透明を捕捉 |
| `BROKEN_MATHML` | 構文破壊 MathML テスト | **2（F-0）** | 0 | 0 | 0 | `<mfenced>` と 4 子 `<msup>` を捕捉 |
| `VALID_NESTED_MATHML` | 入れ子 MathML テスト | **0** | 0 | 0 | 0 | 2 段添字 `F-3` 誤爆 0 |

---

## 2. 情報遮断 記号論・視覚適合監査（S1〜S3）の匿名ブラインド較正

作成者の設計書・群名・モデル名を完全に隠した匿名パケット `CAL_1`〜`CAL_6`（依頼原文 ＋ `--dump-audit` ＋ `W/U` サマリのみ）を、独立サブエージェント（Gemini 4 Hydrogen）へ渡してブラインド監査を実施した。

### 2.1 第 1 ラウンド（全 6 本・匿名）

| 匿名 ID | 正体 | S1（チャネル） | S2（裸図自立） | S3（入口/足場/面積） | 合計 | 的中した実欠陥・保護確認 |
|---|---|---:|---:|---:|---:|---|
| `CAL_1` | `FAIL_ALPHA`（試作 α） | **1** | **5** | 0（注1） | **6** | 生数式、`SVG#1,#2,#4,#5(demo svgTexts=0),#6` の `<figcaption>` 依存を捕捉 |
| `CAL_2` | `GOOD_Z`（良作 Z） | **0** | **0** | **0** | **0** | `.env` 環境表示・キュー色タグ・`SVG#1` 円環図・冒頭要約すべて誤爆 0 |
| `CAL_3` | `SLOP_Q`（H4 Sol A） | **4** | 0 | 0 | **4** | 英語アイブロー、宣伝タグ×3、英語章ラベル×8、`.callout.warn` 過剰警告を捕捉 |
| `CAL_4` | `FAIL_BETA`（試作 β） | **2** | 0 | **1** | **3** | `<h1>` 主題隠蔽＆説教対比（S3）、`.formula` 非 MathML＆赤茶 `.note` 過剰警告を捕捉 |
| `CAL_5` | `SLOP_P`（H4 Sol V2） | 0 | 0 | 0 | 0 | 日本語小見出しと正当な破損警告への過剰誤爆なし |
| `CAL_6` | `FAIL_GAMMA`（試作 γ） | **1** | **8** | **1** | **10** | 中央揃え `<code>` 擬装数式、8 図の凡例依存、図前 13 段落 1,152 字の形式壁を捕捉 |

### 2.2 S3-② 原理精緻化後のブラインド再確認（`CAL_1` vs `CAL_2`）
- 注1：第 1 ラウンドで `CAL_1` の図 1 前 3 段落（未表示の図 1 の座標 `(i, j)`, `(4, 2)`, `(8, 3)` と 2 手法比較を文章だけで先に展開）が S3-② に掛からなかったため、文字数制限は一切入れず、S3-② に「具体的な座標点の挙動・未表示の図の配置を最初の図より前に語っている場合」を原理として明記した。
- 独立再確認サブエージェントによるブラインド再監査結果：
  - **`CAL_1`（試作 α）**: **`S1=1, S2=6, S3=1`（合計 8 件）** — 人間初見サドンデスで指摘された全敗因（数式欠損・裸図凡例依存・図 1 前 3 段落の座標想像強要）を完全捕捉しつつ、図内直接ラベルを持つ `SVG#3` は正確に除外。
  - **`CAL_2`（良作 Z）**: **`S1=0, S2=0, S3=0`（合計 0 件）** — 完全 0 誤爆を維持。

---

## 3. スキル形式・汚染検査結果

- `check_pystyle.py`（`v4/skill/clear-explainer/SKILL.md`）: **違反 0 件**（`condition 18 / constraint 14 / context 1 / do 31 / define 8`）
- トピックリーク検査（`SKILL.md` および `references/*.md` への DDA / Event Loop / UTF-8 / IEEE 754 / 円当てはめ / GJK / sensor_smoother 関連語混入）: **0 件**
- H7 題材 `v4/fixtures/sensor-pipeline/sensor_smoother.mjs`: 全 162 オプション組合せ＋長さ 0〜3 エッジケース＋不正設定 7 パターン拒否の単体テスト **100% 通過**
