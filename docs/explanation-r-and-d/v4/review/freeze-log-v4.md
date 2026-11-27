# clear-explainer v4 実験前凍結ログ（Freeze Log v4）

凍結日時: 2026-11-27  
状態: **FROZEN（事前登録 v5 の 5 本の実験完了まで変更禁止）**

## 凍結対象ファイルの SHA256 ハッシュ

| SHA256 | ファイル |
|---|---|
| `D2C9E11DDA8C59176B75C0803FBF241B720A45514E5576A094695023460CC093` | `v4/skill/clear-explainer/SKILL.md` |
| `F65A917F70B5FDE7F4680AAC60909D227E4D5915CE346F693226272F9162D481` | `v4/skill/clear-explainer/references/representation-compile.md` |
| `A0D6D6F5C7DEA7AACDB453DE7743C6D9CC4F0D18EF470E3F04AAFB154E66D144` | `v4/skill/clear-explainer/references/audit.md` |
| `1088B0D12D1F5A4996B83C2493C066AB1DD85448167C4964BF57C13A37DD3C4C` | `v4/skill/clear-explainer/scripts/check-visual.mjs` |
| `15CEED875AB57D7C57B0577B8FB0DB972E57E06EFB5225C5DD81436F82717639` | `v4/fixtures/sensor-pipeline/dialog-spec.md` |
| `CBA3B4E2CCCFB7FC9CD37764A1AA99562FB81D5E7CAA2FEAE2B8DBE792D7F415` | `v4/fixtures/sensor-pipeline/sensor_smoother.mjs` |
| `8695261FCC38FEE2721234F76FF83DA2751FD3978053D71BC37D1B414C36628` | `v4/prompts/h6-gjk-v4.txt` |
| `0561B7AE0371284884BB160E4DCA26609CC8825F4EE080A9F1DB738E33CB386F` | `v4/prompts/h6-gjk-a.txt` |
| `4E5DEF4F25D63A02E08E411EAD12076A6C989871671BFD854521F37650A009DC` | `v4/prompts/h6-gjk-sol-v4.txt` |
| `ECD9952CF9479079C256E7EA8FD42D506E5095F718BF4AAB0D7FB7B1D2F0E932` | `v4/prompts/h7-pipeline-v4.txt` |
| `290F13AD71BE0A449BB6EC82A8A03505CF7BDDBBDE907E452878E5A9CFE6B445` | `v4/prompts/r4-dda-v4.txt` |
| `E796A53C894F326A09FB241E88582B4B55416922CCA565BB9541122EA9C215E2` | `v4/review/preregistration-v5.md` |

## 事前検証済みゲート
- `check_pystyle.py`: 違反 0 件
- トピックリーク検査: 0 件
- `check-visual.mjs` v4 較正: 合成フィクスチャ 20/20 的中、実物コーパス 10/10 誤爆 0
- `audit.md` S1〜S3 匿名ブラインド較正: 良作 Z `0/0/0`、試作 α `1/6/1`、試作 β `2/0/1`、試作 γ `1/8/1`、SLOP Q `4/0/0`
- H7 `sensor_smoother.mjs` 全 162 組合せ＋境界テスト通過
