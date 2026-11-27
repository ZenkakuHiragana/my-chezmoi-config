# clear-explainer v3 凍結記録（Pre-Experiment Freeze Log）

凍結日時: 2026-11-26  

## 1. 凍結前検証の通過記録
- `check_pystyle.py`（`v3/skill/clear-explainer/SKILL.md`）: **違反 0 件**（`condition 17 / constraint 12 / context 1 / do 28 / define 7`）
- `node --check`（`v3/skill/clear-explainer/scripts/check-visual.mjs`）: **PASS**
- 題材リーク検査（`SKILL.md`, `writing-and-visual.md`, `audit.md`）: **0 件**
- `check-visual.mjs` 較正試験: **14/14 PASS（陽性 10/10 捕捉、陰性 4/4 `F=0`）**＋ `R2 --dump-packet` / `--dump-l1` 正常動作（`F=0, W=0, packet=19862B, l1=7856B`）
- 認知負荷トレース監査（`references/audit.md`）匿名ブラインド較正:
  - 良作 `Z-eventloop-a` (`DOC_1`): **誤爆 0 件**
  - 悪作 `X-eventloop-v1` (`DOC_4`): **`◆ 排出` を A1 でピンポイント捕捉（1 件）**
  - 混在 `R2-dogfood-v2` (`DOC_2`): L0 誤爆 0 件、1章図1・2章略号密集・圧縮句を捕捉
  - 悪作 `R1-dogfood-v1` (`DOC_3`)、悪作 `Y-eventloop-v2` (`DOC_5`: `①②③④` 反復)、悪作 `Q-utf8-a` (`DOC_6`: LP タグ 3 件) を弁別

## 2. 凍結ファイル SHA256 ハッシュ

| ファイル | SHA256 |
|---|---|
| `v3/skill/clear-explainer/SKILL.md` | `9E64512FFC41AE30260ADB509C00A79739697E541AB44B870D68F61400CB0DA1` |
| `v3/skill/clear-explainer/references/writing-and-visual.md` | `15BDE13C507794F66F05287173A8792429EA4BFB9911062E22EF0B43481E1E18` |
| `v3/skill/clear-explainer/references/audit.md` | `222A5806BA7C6D66383E6EADDE77719900842CFB451E4EA9DF41C5EFFA96F538` |
| `v3/skill/clear-explainer/scripts/check-visual.mjs` | `9F459D8A9E450F9960481BD756EE564E914A2A440504DA9BC1BB855247C864A4` |
| `v3/review/preregistration-v4.md` | `9E32A5292C62E7ECE321F5263207E417D387FA4C4E2F2644626EB95529FED37E` |
| `v3/prompts/h5-dda-a.txt` | `679FC03C70BBA99D8B0E853546E6A2BC8C427EBA97E0162F6D92134D2E3B17A3` |
| `v3/prompts/h5-dda-v3.txt` | `6C64D174D8CD543D12E5486937B2FBB7E05CB7FBE2BDC8C85FCE21CE747F6F28` |
| `v3/prompts/h5-dda-sol-v3.txt` | `B183DA402C97D99E340132C541F1D3E85B6F290A24B206585BBE40FB7A17B5BC` |
| `v3/prompts/r3-eventloop-v3.txt` | `C66E97C2E54FAA2768E68FDD8DEB6FFF403A47C6971375DC4B3165BB55C21C5A` |
