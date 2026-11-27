# clear-explainer v2 凍結ログ（2026-11-26）

本実験（H3 / H4 / R1 / R2）を実行する前に、較正を通過した v2 スキル一式・DOM 幾何検査器・事前登録プロトコル v3 を以下の SHA256 ハッシュで凍結する。本実験結果を見てこれらを改変し再採点することは行わない。

## 1. 凍結対象ファイルと SHA256

| ファイル | SHA256 |
|---|---|
| `v2/skill/clear-explainer/SKILL.md` | `2E9AF7699A6459C67A01158F3DF6B10A4466546888B5E9C8AE37B36EF98902F5` |
| `v2/skill/clear-explainer/references/visual-design.md` | `C70C2476981D3C6383CECA0487078F57B5333BBDA779AFB587948D6E6A79863C` |
| `v2/skill/clear-explainer/references/audit.md` | `E62A30127D05D4113D8A74542612DD5729671DDE50431C5871F16DADF91CEA3D` |
| `v2/skill/clear-explainer/scripts/check-visual.mjs` | `D0B058BBACA420BC23F834E10AF3BA084798A309DA7C8CAD663071EC9C355638` |
| `v2/review/preregistration-v3.md` | `BD7ED5697D56F7563A40CEE18AAAAAAAB0914FFD8D35CA41C56EA80A051F10A9` |

## 2. 凍結前の品質・較正検証結果

1. **Python 風規範検査（`check_pystyle.py`）**: `SKILL.md` — **違反: なし**（`condition 17 / constraint 13 / context 1 / do 29 / define 6`）。
2. **題材リーク検査**: `SKILL.md`, `references/visual-design.md`, `references/audit.md` — 対象題材語（`ieee754`, `utf-8`, `eventloop`, `setTimeout`, `Promise`, `sqlite`, `regex`, `64ビット`, `キャッシュライン`, `dogfood` 等）すべて **0 件**。
3. **汚染遮断スモークテスト**: `pi 1.6.1` に `--no-session --no-skills --no-context-files --no-extensions --no-mcp --no-prompt-templates --no-approve --no-tools --system-prompt "..."` + `< /dev/null` で実行 → ギャル口調なし（いいえ）、`subagent.sh` 言及なし（いいえ）、`mechanism-textbook` スキルなし（いいえ）。
4. **`check-visual.mjs` ミューテーション＆耐誤検知較正（全 14 フィクスチャ）**:
   - **陽性欠陥 10 本（狙った規則で 10/10 検出）**:
     - `m01` (`F-0` viewport 欠落), `m02` (`F-1` ページ横はみ出し 3 幅), `m03` (`F-1` 横 hidden 切れ), `m04` (`F-1` 縦 hidden 切れ — 1 回目の較正で `overflow-x:auto` 自動変換による `continue` スキップバグを発見・修正後 100% 検出), `m05` (`F-2` 明示 `data-rigid-rows="1"` 折返し), `m06` (`F-3` 90 度回転＋縮小極小 SVG 文字 3.5px), `m07` (`F-3` SVG 枠外はみ出し), `m08` (`F-4` HTML 1.48:1 ＆ SVG 濃色矩形上 1.41:1 低コントラスト), `m09` (`W-wrap` 未宣言 64bit 折返し＋`W-path` 生パス・ハッシュ、`F=0`), `m10` (`W-paren` 70 字 2 行括弧＋`W-heading` 近接逆転、`F=0`)。
   - **難しい陰性対照 4 本（4/4 で `F = 0`・誤検知 0 件）**:
     - `c01` (`.sr-only`, `.katex-mathml`, 閉じた `<details>`, `display:none`): `F=0, W=0`。
     - `c02` (14 個折返しタグ＋背高セル混在 `data-rigid-rows="1"`): `F=0`（`W-wrap` 診断のみ）。
     - `c03` (90 度回転 Y 軸ラベル＋濃色 `<rect>` 上の白文字): `F=0, W=0`。
     - `c04` (`9007199254740992`, `0x3FB...`, `Node.js`, `Call Stack / Microtask / Timer`, `2026/11/26`, `setTimeout(fn, 0)`, 局所横スクロール 64bit 列): `F=0, W=0`。
   - **既知 v1 ページ健全性確認（Sanity Check）**:
     - `h1-ieee754-a`: `W-wrap`（78 セル 2 行折返し）、`F-1`（390px 675px 溢れ）、`F-4`（白文字 on 黄/緑低コントラスト）を検出。
     - `h1-ieee754-c`: `W-overlap`（SVG#1 `10-4`×`10-20` 交差）、`W-wrap`（390px ビット折返し）、`F-4`（低コントラスト）を検出。
     - `dogfood-report` v1: `W-path`（`docs/diary/...`, `.pi/work/...` 実パスのみ検出し `D1/D2/H1` 誤検知は解消）、`W-paren`（冒頭 81 字 3 行括弧）、`W-heading`、`F-4`（3.04:1 オレンジ文字）を検出。
5. **冷読者監査較正（`gpt-6.1-sol --thinking low`）**:
   - 陽性対照（`dogfood-report` v1 冒頭）: `UNDEF`（「衝突 4 件」「凍結手順」「B：プラセボ」「描画 0 件」）および `DENSE`（「事前登録で凍結した同一の共通依頼文」「81 字括弧」「独立反証」）を的確に検出。
   - 陰性対照（平易導入クリーンサンプル）: `UNDEF: なし / DENSE: なし`（誤検知 0 件）。
