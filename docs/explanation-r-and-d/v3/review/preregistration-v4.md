# 事前登録プロトコル v4（clear-explainer v3 凍結評価計画）

作成日: 2026-11-26  
対象作業場所: `.pi/work/explanation-r-and-d/v3/`  
先行記録:
- 設計仮説と `mechanism-textbook` 比較: `v3/design-proposal-v3.md`
- 敵対的レビュー 2 本: `v3/review-cognitive.md`, `v3/review-architecture.md`
- 既存コーパス較正レポート: `v3/calibration-report-v3.md`

---

## 1. v2 → v3 の構造変更（敵対的レビュー・較正の反映）

1. **上流の足枷撤去（Opus の空間設計力を殺さない）**:
   - 固定 `44rem` 1 カラム CSS テンプレート、`data-role` 強制、図の固定チェックリストを撤去。
   - 下流の機械抽出・折返し検証に必要な最小 2 属性（`data-layer="L0"/"L1"`、および横位置連続性が意味を持つ箇所のみ `data-rigid-rows="1"`）だけを維持。
   - git 版 `mechanism-textbook`（`0327566`）から、形式主義ではない本質 3 点（冒頭の具体例動作・部品抜去/変更による役目の対比・架空の誤解や作業経過/メタ宣伝の排除）のみを取り込む。
   - 作業場外のファイル作成・変更・削除を明示禁止（v2 `h3-eventloop-v2` での `/tmp` 削除事故の再発防止）。
2. **下流の認知負荷トレース監査（A1・A2・B・C ＆ L1 予測確認）**:
   - 敵対的レビュー＋Chrome 実測で破綻が確認された 3 案（非 VLM 原則 ④ 空間写像、正規表現記号カウント、CSS サリエンス赤枠/ピル抽出）はすべて却下。
   - 匿名ブラインド較正で良作 Z・dogfood-v2 L0 誤爆 0 件、かつ `dogfood-v1`・`dogfood-v2` 図1/2章・試作 X 図1 `排出`・試作 Y `①②③④`・試作 Q LP タグを弁別した **文書出現順トレース（A1/A2・B・C）** のみを `check-visual.mjs --dump-packet` と組み合わせて採用。
   - 修復優先メニューに「不要な独自記号・略号・丸数字は定義文を足す前に平易な名前へ戻すか削る」「指摘を消すために有用な図を削除しない」を明記。

---

## 2. 事前登録する検証の問いと脱落条件（Kill Criteria）

### 検証の問い
1. **Q1（未見 2D 幾何題材 H5 での Opus A vs Opus V3）**: 2D 座標作図と境界バグ・記号負荷が厳しい未見題材 H5（2D グリッド DDA レイキャスト）で、v3 は無スキル Opus の空間設計力を萎縮させずに、(a) 物理描画破綻 `NF=0`、(b) 事実・境界バグ `F1=0`、(c) 認知負荷 `A1/A2/B/C` 低減を両立できるか？
2. **Q2（修復前後の劣化チェック — 敵対的レビュー 1 脱落条件）**: `h5-dda-v3` および `h5-dda-sol-v3` で監査修復直前の `draft-before-repair.html` を保存し、修復後の `index.html` と比較して、**(a) 有用な SVG 図が削除されていないか、(b) 本文が不自然に水増し・散文化していないか、(c) 実際に欠陥が減っているか** を直接検証する。
3. **Q3（固定 CSS 撤去後の弱いモデル床検証 — 敵対的レビュー 2 懸念）**: GPT-6.1 Sol に固定 CSS なしの v3 を当てた `h5-dda-sol-v3` が、LP 宣伝やレイアウト崩壊へ転落せず読みやすい下限を保てるか？
4. **Q4（回帰確認 R3: Event Loop v3 vs Phase 2 の Z/Y）**: 同一の H3 依頼文で Opus v3 を実行し、Phase 2 v2（試作 Y）で起きた 1 カラム退行と丸数字 `①②③④` 106 回反復が解消され、試作 Z 水準の空間構成へ近づきつつ `F1=0`・`NF=0` を保てるか？

### 事前登録する判定目安・脱落条件
- **手続き成立条件**: V3 群で共通中立 Hard Fail `NF = 0`、必須達成項目の欠落 `F3 = 0`。
- **修復劣化の脱落条件**: 1 周修復によって SVG 図が不当に削除された、または修復後の方が明確に劣化（文字数急増＋可読性低下、新たな `F1` 発生）した場合は失敗として記録する。
- **科学的誠実性**: 各セル `n = 1` の探索的比較。非 VLM の限界（図の美的品質・複雑な矢印の視認性・文体の微妙な slop 感）は人間実読に委ねる前提を明記する。

---

## 3. 凍結実験マトリクスと共通依頼文

- **`pi` 汚染遮断条件（全群統一）**:
  - `pi -p --no-session --no-skills --no-context-files --no-extensions --no-mcp --no-prompt-templates --no-approve --tools read,bash,edit,write`
  - 共通 `--system-prompt`: `"You are an expert technical writer and software engineer. Produce accurate, self-contained HTML explanations in clear, calm Japanese prose (です・ます調) without any persona or roleplay. Work strictly inside the designated working directory and never create, modify, or delete any files outside it."`

| ID | 位置づけ | 題材 | モデル | 内蔵監査（運用系） | 比較対象 |
|---|---|---|---|---|---|
| **H5-opus-a** | 未見 Holdout（無スキル対照） | 2D グリッド DDA レイキャスト | `anthropic/claude-opus-5-5` (`high`) | なし | H5-opus-v3 / H5-sol-v3 と盲検比較 |
| **H5-opus-v3** | 未見 Holdout（凍結 v3） | 2D グリッド DDA レイキャスト | `anthropic/claude-opus-5-5` (`high`) | **同一族** Opus 5.5 隔離監査＋DOM 検査 | H5-opus-a と盲検比較＋修復前後比較 |
| **H5-sol-v3** | 未見 Holdout（異モデル族床確認） | 2D グリッド DDA レイキャスト | `openai/gpt-6.1-sol` (`high`) | **同一族** GPT-6.1 Sol 隔離監査＋DOM 検査 | H5-opus-a/v3 と盲検比較＋修復前後比較 |
| **R3-eventloop-v3** | 回帰確認（H3 と同一依頼文） | Node.js イベントループ | `anthropic/claude-opus-5-5` (`high`) | **同一族** Opus 5.5 隔離監査＋DOM 検査 | Phase 2 の試作 Z (A) / 試作 Y (V2) と対照 |

### 凍結共通依頼文：H5（`dda-raycast`）
> 2D の正方グリッド上で光線（レイ）が最初にぶつかる壁セルを見つけるとき、なぜ一定の刻み幅で少しずつ進める固定刻みレイマーチングは薄い壁やセルの角をすり抜けたり、刻みを細かくすると計算量が増えたりするのか。一方、Amanatides–Woo の DDA（Digital Differential Analyzer）アルゴリズムは、なぜ 1 セルも飛ばさず通過セル数に比例する計算量で正確な最初の衝突セルを見つけられるのか。始点がセル境界上にある場合、光線が軸平行（`dx = 0` や `dy = 0`）な場合、負の方向へ進む場合、ちょうど格子点（角）を通過する場合の境界条件と実装上の落とし穴も含めて、仕組みから理解し、安全な実装や固定刻みとの使い分けを判断できる HTML 解説（単一ファイル）を、Python または Node.js での実測や具体例を交えて作ってほしい。

### H5 客観予測ミニ課題（人間比較パック用）
1. 刻み幅 `step = 0.6` の固定刻みレイマーチングでセルの角をかすめる斜め光線を飛ばしたとき、なぜ通過するはずの壁セルを見逃すことがあるか。
2. DDA の各ステップで `tMaxX < tMaxY` のとき、X・Y どちらのセル座標を進め、どの変数をどれだけ増やすか。
3. 光線が水平（`dy = 0`）なとき、Y 方向の増分（`tDeltaY` / `tMaxY`）をどう扱わないとゼロ除算や無限ループになるか。

---

## 4. 統一評価（2 スコアボード＋修復前後確認＋盲検比較パック）

1. **Scoreboard 1（共通中立品質）**:
   - `check-visual.mjs --neutral`（`NF`, `W`, `UNVERIFIED`, `EXEMPTIONS`）
   - 匿名ファイル名での独立盲検事実監査（`F1/F2/F3/F4`、別モデル族による実機オラクル反証：Opus 成果物は Sol で、Sol 成果物は Opus で検証）
   - 匿名パケットでの独立認知負荷評価（`A1/A2/B/C`）
   - コスト（消費時間・ファイルサイズ・本文文字数・SVG 枚数・SHA256）
2. **Scoreboard 2（v3 修復前後アブレーション）**:
   - `draft-before-repair.html` vs `index.html` の差分（SVG 枚数増減、文字数増減、DOM `NF/W` 変化、内部監査で何が直ったか）
3. **人間用・盲検比較パック（`v3/comparison-v3.html`）**:
   - 未見 H5 の 3 本を群名非開示のランダム記号（試作 α / β / γ）で並べ、回帰 R3 も比較リンクと 1 クリック種明かしトグルつきで提供する。
