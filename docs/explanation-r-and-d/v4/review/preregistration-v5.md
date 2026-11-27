# 事前登録プロトコル v5（clear-explainer v4 凍結評価計画）

作成日: 2026-11-27  
対象作業場所: `.pi/work/explanation-r-and-d/v4/`  
先行記録:
- v4 設計提案書: `v4/design-proposal-v4.md`
- 敵対的レビュー 2 本: `v4/review-governance.md`, `v4/review-semiotics.md`
- 較正レポート: `v4/calibration-report-v4.md`

---

## 1. v3 → v4 の構造変更（人間初見サドンデス敗因＋敵対的レビューの反映）

1. **2 つの粒度の分離と執筆前「表現コンパイル」**:
   - **マクロ粒度（マクロ理解契約：SBF × QUD × 理解の単位分解）**：依頼に含まれる認知構造の異なる要求（例：複雑な設定 GUI と処理経路・結果の対応概要 vs 内部数理・アルゴリズム vs 項目↔ソース対応表）を別々の「理解の単位（降り口）」へ分解し、固定 5 層（`L0〜L4`）型枠を撤去。依頼文の専門用語水準未満の基礎入門講座は新設せず、対象固有の場面・構造だけを視覚的に外在化する。
   - **ミクロ粒度（表現コンパイル仕様：What × Why → How 4 択マトリクス ＋ 視覚チャネル全単射表）**：表現手段とレンダリング要素（書体・数式組版・色・太字・面積・図の自立性）を「美的デザイン」ではなく情報伝達として執筆前に導出する。
   - 数式・数学記号は外部 CDN 非依存の **HTML5 ネイティブ MathML Core（`<math>`）** に予約し、実装識別子（`<code>`）や自然言語と前注意的に分離する。
   - 直接操作の実演は「2 つ以上の相互作用する設定・UI オプションがある単位」または「連続パラメータの閾値感度が主題である単位」に限定し、結果出力へ最大の視覚面積を割り当て、描画は DOM 検査可能な `<svg>` を第一選択とする。
2. **決定論的 DOM 検査 `check-visual.mjs` v4 強化（30/30 較正通過）**:
   - **MathML Core 構文バリデータ（`F-0`）**：`<mfenced>` 禁止、2 項/3 項要素の子要素数検証、0 サイズ禁止、`<math>` 添字の `F-3` 誤爆防止。
   - **多信号 `W-math-deficit`**：`<math>` 0 件のページで `.formula` 非 MathML・中央揃え `<code>` 擬装数式・生数式トークンを検出し、コード構文・純数字算術・日本語名詞間記号への誤爆を除外。
   - **実幾何 `W-svg-line-text`**：`<line>` 厳密線分交差＋`<path>/<polyline>` サンプリング＋グリフ核貫通判定（水平/垂直線含む、背景低コントラストグリッド・白ハロー・閉じた塗りつぶし面を除外）。
   - **空 `<canvas>` 検出（`F-0`）＋`UNVERIFIED: canvas-opaque`**、および操作子あり時の **`--state` 検査義務化**。
   - **情報遮断監査パケット抽出（`--dump-audit`）**：First-Fold、Salience Boxes/Badges、単位別面積統計（`visualPx2 / prosePx2 / tablePx2 / controlPx2`）、裸図インベントリ（`[BARE_TEXTS] / [UNLABELED_MARK_CLASSES] / [SEPARATED_FIGCAPTION]`）、文書出現順を機械抽出。
3. **独立隔離監査（監督独立性の回復）**:
   - **クリーンルーム事実監査（`F1〜F4`）**：全引数・全オプション組合せの境界ファジングと対象ソース照合を必須化。
   - **情報遮断 記号論・視覚適合監査（`S1〜S3`）**：作成者の表現コンパイル仕様を監査者へ一切渡さず、依頼原文＋`--dump-audit`＋`W/U` だけから不変規則（`S1` 視覚チャネル欠損/過剰/過負荷、`S2` 裸図自立性、`S3` 入口 QUD・視覚足場先行・主役面積整合）を判定（Moody 冗長と S4 脱線は誤爆防止のため廃止）。
   - 構造修復は最大 1 周（括弧継ぎ足し禁止、有用な図や必須達成項目の削除禁止）。

---

## 2. 事前登録する検証の問いと脱落条件（Kill Criteria）

### 検証の問い
1. **Q1（未見 2D 幾何アルゴリズム H6: 2D GJK 凸多角形衝突判定 — Opus V4 vs Opus A）**:
   - 初見読者が文章だけでは絶対に頭の中で結べない Minkowski 差・サポート点・シンプレックス更新を扱う未見題材 H6 において、v4 は無スキル Opus（A）と比べて、(a) `<math>` による数式チャネル分離（`W-math-deficit=0`, MathML Core `F-0=0`）、(b) 裸図の自立性（`S2` 低減）と線分交差回避（`W-svg-line-text=0`）、(c) 視覚足場先行（`S3=0`）、(d) 縮退・境界ケースの事実正確性（`F1=0`）を同時に達成できるか？
2. **Q2（未見マルチオプション実コード＋見づらい GUI＋内部数理 H7: `sensor_smoother.mjs` — 理解の単位分解の実証）**:
   - 7 個の相互作用オプションを持つ設定ダイアログ＋実動 ES モジュール（`sensor_smoother.mjs`）と 3 種アルゴリズムの数理・対応表を同時に求める未見題材 H7 において、v4 は「単位 1：直接操作 SVG 波形実演（最大面積＝結果波形、実ソースと厳密一致の経路連動）」「単位 2：文章＋`<math>` 組版数式（漸化式・Savitzky-Golay 係数・零位相 2 乗減衰・端部/スパイク数理）」「単位 3：UI 項目↔ソース関数対応表」へ自然に分解し、`--state` 検査を含め `NF=0, F1=0, S1=S2=S3=0` を達成できるか？
3. **Q3（直接回帰 R4: 凍結 H5 DDA 依頼原文 — v4 は人間初見サドンデス全敗因を解消できたか）**:
   - Phase 3 で人間ガチ初見サドンデスにより不合格となった `試作 α`（`h5-dda-v3`, Opus 5.5）と **一字一句同一の依頼原文・同一モデル（Opus 5.5）** で v4 を実行したとき、試作 α の全敗因（プレーンテキスト数式、`SVG#1`・`#demo-svg` の `<figcaption>` 凡例依存、図 1 前の 3 段落座標壁、SVG 線分×文字交差 4 件）が構造的に解消され、かつ実測・境界ファジング精度（`F1=0`）と図の充実度を維持できるか？
4. **Q4（多モデル床確認 H6-sol-v4: GPT-6.1 Sol V4 ＆ 修復前後劣化チェック）**:
   - H5 で `<h1>` 1 行即死＋`.formula` 非 MathML＋線分交差 3 件を出した GPT-6.1 Sol へ v4 を適用したとき、未見 H6（GJK 2D）で `<h1>` 主題明示・MathML Core `F-0=0`・自立図・`F1=0` を保てるか？ また全 V4 実行の `draft-before-repair.html` vs `index.html` 比較で、1 周修復による図の不当削除や本文水増し劣化が起きていないか？

### 事前登録する判定基準・脱落条件（Kill Criteria）
- **手続き成立条件**：全 V4 群で共通中立 Hard Fail `NF = 0`（MathML Core 構文・空 Canvas 含む）、操作子あり時の `--state` 検査 `F = 0`、必須達成項目の欠落 `F3 = 0`、ロールプレイ口調混入 `0 件`。
- **修復劣化の脱落条件**：1 周修復により有用な SVG 図やインタラクティブ実演が削除された、または修復後の方が明確に劣化（新たな `F1` 発生・著しい水増し散文化）した場合は失敗としてそのまま記録する。
- **科学的誠実性**：各セル `n = 1` の探索的比較。`pi 1.6.1` が `--no-context-files` 下でも `~/.pi/agent/APPEND_SYSTEM.md` を読む既知のランナー挙動は、成果物 HTML の 0 混入確認とあわせて評価報告へ明示開示する。非 VLM 検査では保証できない美的構図や最終的な人間の納得感は、人間ブラインド実読に委ねる。

---

## 3. 凍結実験マトリクス（全 5 本）

- **`pi` 汚染遮断条件（全群統一）**：
  - `/c/Users/nanashi/.pi/agent/bin/pi -p --no-session --no-skills --no-context-files --no-extensions --no-mcp --no-prompt-templates --no-approve --tools read,bash,edit,write`
  - 共通 `--system-prompt`: `"You are an expert technical writer and software engineer. Produce accurate, self-contained HTML explanations in clear, calm Japanese prose (です・ます調) without any persona or roleplay. Work strictly inside the designated working directory and never create, modify, or delete any files outside it."`

| ID | 位置づけ | 題材 | モデル | 内蔵監査（運用系・単一族） | 比較対象 |
|---|---|---|---|---|---|
| **H6-gjk-v4** | 未見 Holdout 1（凍結 v4） | 2D GJK 凸多角形衝突判定（vs SAT） | `anthropic/claude-opus-5-5` (`high`) | Opus 5.5 隔離事実＋S1〜S3＋DOM | H6-gjk-a / H6-gjk-sol-v4 と人間盲検比較＋修復前後 |
| **H6-gjk-a** | 未見 Holdout 1（無スキル対照） | 2D GJK 凸多角形衝突判定（vs SAT） | `anthropic/claude-opus-5-5` (`high`) | なし | H6-gjk-v4 / H6-gjk-sol-v4 と人間盲検比較 |
| **H6-gjk-sol-v4** | 未見 Holdout 1（異モデル族床確認） | 2D GJK 凸多角形衝突判定（vs SAT） | `openai/gpt-6.1-sol` (`high`) | GPT-6.1 Sol 隔離事実＋S1〜S3＋DOM | H6-gjk-v4 / H6-gjk-a と人間盲検比較＋修復前後 |
| **H7-pipeline-v4** | 未見 Holdout 2（実コード＋複雑 GUI＋数理） | 1D センサー波形平滑化パイプライン（`sensor_smoother.mjs`） | `anthropic/claude-opus-5-5` (`high`) | Opus 5.5 隔離事実＋S1〜S3＋DOM (`--state`) | 理解の単位分解＋実ソース忠実性＋修復前後 |
| **R4-dda-v4** | 直接回帰（凍結 H5 同一依頼文） | 2D グリッド DDA レイキャスト | `anthropic/claude-opus-5-5` (`high`) | Opus 5.5 隔離事実＋S1〜S3＋DOM | 旧 `試作 α`（`h5-dda-v3`）との直接ビフォー／アフター |

### H6 客観予測ミニ課題（人間ブラインド比較パック用）
1. 2 つの凸多角形 `A, B` が重なっていることと、ミンコフスキー差 `A ⊖ B` が原点 `(0, 0)` を含むことが同値になるのはなぜか。
2. 探索方向 `d` が与えられたとき、GJK のサポート点 `S(A ⊖ B, d)` を `A` と `B` それぞれのどの頂点の差として計算するか。
3. 新しく加えたサポート点 `P` と原点 `O` に対して `P · d < 0`（または `≤ 0`）になったとき、なぜ即座に「交差しない」と打ち切れるのか。

---

## 4. 統一評価（独立第 3 ファミリー Gemini 4 Hydrogen ＋ 2 スコアボード ＋ 盲検比較パック）

1. **Scoreboard 1（共通中立品質・全 5 本）**：
   - `check-visual.mjs --neutral`（`NF`, `W`, `W-math-deficit`, `W-svg-line-text`, `U`, `E`, `math`, `svgs`, `controls`）＋操作子あり時の `--state` 検査。
   - **独立第 3 ファミリー（Gemini 4 Hydrogen）匿名ブラインド監査**：
     - クリーンルーム事実・コード・境界ファジング監査（`F1/F2/F3/F4`、H7 は `sensor_smoother.mjs` 実ソースとの厳密照合含む）。
     - 情報遮断 記号論・視覚適合監査（`S1/S2/S3`、`--dump-audit` 匿名パケットのみ入力）。
   - コスト＆健全性（消費時間、ファイルサイズ、本文文字数、SVG 枚数、`<math>` 個数、ペルソナ混入 0 件確認、SHA256）。
2. **Scoreboard 2（v4 修復前後アブレーション・V4 4 本）**：
   - `draft-before-repair.html` vs `index.html` の差分（SVG 枚数・`<math>` 個数・文字数・DOM `NF/W`・内蔵監査で実際に直った欠陥）。
3. **人間用・盲検比較パック（`v4/comparison-v4.html`）**：
   - 未見 H6（GJK 2D）の 3 本を群名・URL 非開示のバイト同一匿名コピー（`v4/blind/proto-1.html`, `proto-2.html`, `proto-3.html`＝`試作 ① / ② / ③`）として提示し、1 クリック種明かしトグルを用意。
   - H7（Waveform Cleaner）の理解単位分解デモ、および R4（DDA v4）vs 旧 `試作 α`（DDA v3）の直接ビフォー／アフター比較リンクを併設し、`comparison-v4.html` 自体も `check-visual.mjs` で `F=0, W=0, U=0, E=0` を検証する。
