# 根拠の台帳

## 0. 実物・一次資料
- 処理系：Node.js v26.7.0（`node --version` で確認）。
- 対象コード：`src/sensor_smoother.mjs`（293 行、純 ES モジュール、依存なし）。読み取り専用で import して実行する。
- 一次資料：`src/dialog-spec.md`（UI 7 項目と引数の対応、既知の落とし穴 5 点）。
- 直接観測できない内部量：なし（全中間配列は runPipeline の戻り値 `preprocessed` / `smoothed` / `residual` / `trace` と、export 済みの単段関数で観測可能）。周波数応答は核の係数から解析的に計算する（照合済み模型扱い。インパルス応答は実コードで観測して係数と照合する）。

## 1. 操作モデル（実行前）
状態変数：raw[64]、cfg = {spikeFilter, method, alpha, window, edgeMode, zeroPhase, outputView}。
段階：
1. validateConfig：既定値とマージ、列挙・範囲検査（alpha・window は method に関係なく常に検査）。
2. 前処理 applySpikeFilter(raw, spikeFilter, edgeMode)
   - none：コピー。
   - median3：各点を (x[i-1], x[i], x[i+1]) の中央値に。端の外側は edgeMode で補う。
   - clamp3sigma：全体の平均 μ と母標準偏差 σ（n で割る）から [μ-3σ, μ+3σ] へクリップ。
3. 順方向 runSinglePass(pre, cfg)
   - ema：prev 初期値 = (edgeMode==="zero" ? 0 : x[0])。y[i] = α x[i] + (1-α) y[i-1]。sampleAt を使わないので reflect と clamp は区別されない。
   - sma：幅 W の対称一様核、外側は sampleAt(edgeMode)。
   - savgol5：[-3,12,17,12,-3]/35、外側は sampleAt(edgeMode)。
4. 逆方向（zeroPhase=true）：forward を反転して同じ runSinglePass、再反転。edgeMode も同じものが右端側に適用される。
5. residual = raw - smoothed（前処理後ではなく raw との差）、computeMetrics(raw, smoothed, ref)。
6. outputView：trace の最後の branch だけが変わる。数値は不変。

## 2. 区別格子と実行前予測（P）
基準：raw = makeBenchmarkSignal().raw、ref = clean。既定 cfg（ema, α=0.25, reflect, zeroPhase=false, none）。

| ID | 条件 | 予測 |
|---|---|---|
| P1 | outputView 3 種 | smoothed/residual/metrics は完全一致、trace 最後の branch のみ異なる |
| P2 | ema reflect vs clamp（spike none） | smoothed 完全一致 |
| P3 | ema reflect vs clamp（spike median3） | i=0 付近だけ異なる可能性（median3 の端処理が異なるため） |
| P4 | ema zero, α=0.25 | smoothed[0] = 0.25·raw[0] ≈ 0.5、edgeDropStart ≈ -1.5、回復は (0.75)^i |
| P5 | ema α=0.25 単発 | peakShift ≈ +3（DC 群遅延 (1-α)/α = 3） |
| P6 | ema α=0.25 zeroPhase | peakShift ≈ 0 |
| P7 | ema zero + zeroPhase | 右端も 0 側へ落ちる（逆パス初期値 0） edgeDropEnd が大きな負 |
| P8 | sma W=5 / savgol5 単発 | peakShift ≈ 0（±1 程度はリップル次第） |
| P9 | savgol5 zero 単発 | smoothed[0] ≈ (26/35)·x 付近で落下、smoothed[1] ≈ (38/35)·x で持ち上がる |
| P10 | sma W=5 zero 単発 | smoothed[0] ≈ 3/5 程度、smoothed[1] ≈ 4/5 程度 |
| P11 | savgol5 none、スパイク i=14 (+5.5) | i=12,16 が周囲より約 0.47 沈む（アンダーシュート）、i=46 (-4.2) では 44,48 が約 0.36 浮く |
| P12 | clamp3sigma | 2 点だけクリップ、i=14 は約 7 前後まで削られるだけで残る（マスク効果）。スパイクを除いた σ だと閾値はもっと低い |
| P13 | median3 | i=14・46 のスパイクは完全除去。ただしリップルも中央値化されて modifiedCount は 2 よりずっと多い（20 以上） |
| P14 | sma zeroPhase W=5 | 実効核 = 三角 [1..5..1]/25（9 点）。インパルス応答で確認できる |
| P15 | savgol5 zeroPhase | 実効核 = 自己畳み込み 9 点 /1225、中央 0 から ±2 で負、±4 で正 (+9/1225) |
| P16 | ema zeroPhase インパルス | 左右対称に近い（端を除き）両側指数 |
| P17 | α=1 | ema は恒等（zero でも y0 = x0） |
| P18 | 境界：n=0,1,2、window 偶数・1、alpha 0・>1・NaN、未知の列挙値 | n=0 は空配列、n=1 は reflect で arr[0]、不正値は RangeError |
| P19 | method=sma で alpha=0（UI 上は無効のスライダー） | validateConfig が RangeError を投げる |
| P20 | window=17（UI 範囲外）| コードは受け付ける |
| P21 | referenceClean なし | peakIndexRaw は raw の最大 = スパイク位置 14 になり peakShift が大きく見える |
| P22 | 周波数応答 | SG5 は ω=π で -13/35（符号反転して通す）。リップル 3.1 rad/sample は SG5 単発で約 -0.37、2 パスで約 0.14 |

## 3. 実測結果（実物観測：Node v26.7.0 で src/sensor_smoother.mjs を未改変 import。生出力 grid-out.txt / grid2-out.txt）
| ID | 結果 | 一致 |
|---|---|---|
| P1 | smoothed/residual/metrics 完全一致。trace 末尾 branch のみ smoothed/residual/metrics | 一致 |
| P2 | ema reflect と clamp は spike none / clamp3sigma で完全一致 | 一致 |
| P3 | median3 時だけ i=0 から差 0.0862 が 0.75 倍ずつ減衰（median3 の端処理差が EMA で右へ尾を引く） | 一致 |
| P4 | ema zero α=0.25：s0=0.548=0.25·raw0、edgeDropStart=-1.452。reflect との差 -1.645,-1.233,-0.925…（0.75 倍ずつ）＝ -(1-α)^{i+1}·x0 | 一致 |
| P5 | ema α=0.25 単発 peakShift=+2（予測 +3） | **不一致** → 改訂 1 |
| P6 | zp で peakShift=-1（リップルの影響で ±1） | ほぼ一致 |
| P7 | ema zero+zp：edgeDropEnd=-1.739、edgeDropStart=-0.747 | 一致 |
| P8 | sma 0。savgol5 none は peakIndexOut=14（スパイク）で peakShift=-14 | **不一致** → 改訂 1 |
| P9 | sg zero s0=1.616（落下）、s1=2.289（持ち上がり。reflect は 2.108） | 一致 |
| P10 | sma zero s0=1.259、s1=1.659 | 一致 |
| P11 | 平坦基線上のスパイク応答：SG5 は ±2 で -0.471（+5.5 スパイク）/ +0.360（-4.2）。基準波形で clean との差 -0.57（i=12）、-0.53（i=16）、+0.47（i=44）、+0.37（i=48） | 一致 |
| P12 | μ=2.711、σ=1.313、上限 6.651、下限 -1.229、クリップ 2 点のみ、raw[14]=8.152→6.651、raw[46]=-2.443→-1.229。スパイク 2 点除外時 σ=0.935、上限 5.512、下限 -0.099。スパイク以外の raw 最大は 5.256 | 一致（加えて「除外 σ でも 5.512 までしか削れない＝クリップは値を閾値に張り付けるだけ」を確認） |
| P13 | median3：スパイク 2 点は 2.330（i=14）、1.800（i=46）に置換。変更点数 reflect/zero 39、clamp 37 | 一致 |
| P14 | sma5 zp のインパルス応答 = [1,2,3,4,5,4,3,2,1]/25 | 一致 |
| P15 | sg zp = [9,-72,42,336,595,336,42,-72,9]/1225（負は ±3、±2 は +42） | **部分不一致**（予測は ±2 が負）→ 係数計算の誤り。実測が正 |
| P16 | ema 単発のインパルス重心 +2.95（窓 20 で打切り）、zp は重心 -0.017、ほぼ対称、総和 0.996 | 一致 |
| P17 | α=1 は zero でも恒等 | 一致 |
| P18 | n=0→[]、n=1 sma zero→[1]（5/5）、n=1 ema zero→[1.25]、window 4/1→RangeError、alpha 0/1.01/NaN→RangeError、未知列挙→RangeError、NaN 入力→RangeError、zeroPhase:"false"（文字列）→ Boolean で true 扱い | 一致（文字列 "false" が true になる点は追加知見） |
| P19 | method=sma でも alpha=0 は RangeError | 一致 |
| P20 | window=17 受理 | 一致 |
| P21 | referenceClean なし：peakIndexRaw=14（スパイク）、peakShift=16、edgeDropStart=0（raw[0] 基準） | 一致 |
| P22 | 周波数応答（係数から計算）を純正弦波を実コードに通した振幅で照合：全 12 ケースで 4 桁一致。SG5 は 3.1 rad で -0.370（符号反転）、2 パスで 0.137。SMA5 は 1.9 rad で -0.246 | 一致（照合済み模型） |

## 4. 操作モデル改訂 1（P5・P8 の不一致）
原因：「ピーク位置」を (a) 山の重心（群遅延）、(b) 山の頂点（argmax）、(c) コードの peakIndexOut（全区間 argmax）と区別していなかった。
- (a) 純ガウス（σ=5）で EMA 出力の重心ずれは (1-α)/α に厳密一致（α=0.25 で 3.000、0.1 で 9.000）。
- (b) 頂点ずれは重心ずれより小さい（α=0.25 で 2、0.1 で 4、0.05 で 6）。EMA が山を低く広く右へ裾引きさせるため。位相遅延は周波数依存：ω=0.05 で 2.97、0.5 で 1.62、1.9 で 0.27 標本。
- (c) computeMetrics の peakIndexOut は全区間 argmax なので、スパイクが平滑化後も山（約 5）より高く残ると i=14 を拾い peakShift=-14 になる。
  - spike none：EMA 単発 α≥0.45、EMA zp α≥0.65、savgol5（単発・zp とも）で発生。SMA は W=3〜15 のどれでも発生しない。
  - clamp3sigma：EMA 単発 α≥0.65、zp α≥0.8 で発生。
  - median3：発生しない。
- 改訂後予測で再実行（grid2.mjs）→ すべて一致。

## 5. 追加観測
- 区間 20〜40 の頂点（山頂）：sma5 28（4.907）、sma15 27（4.199）、savgol5 27（5.076）、sma5 zp 27（4.801）、savgol5 zp 27（5.040）、ema zp 27（4.326）、clean 頂点 28（5.025）。
- SMA 窓幅と山頂値：W=3 4.992、5 4.907、7 4.795、9 4.677、11 4.507、13 4.342、15 4.199。zp：W=3 4.939 … 15 3.918。
- rmseToRef（clean との RMSE）最小は sma reflect median3 単発 0.071、savgol5 reflect median3 zp 0.070。
- sma zero の左端 edgeDropStart：W=3 -0.567、5 -0.741、15 -0.841。zp で W=5 -0.985。

## 6. 未解消・制約
- 「ピークずれ = 群遅延 (1-α)/α」と無限定に書かない。重心と頂点を分けて書く。
- 周波数応答は係数からの解析計算（照合済み模型）。実コードの正弦波応答で一致を確認済み。

## 7. 追加の区別格子（grid3.mjs、実物観測）
- median3 は 2 連続スパイク [..,9,9,..] を除去できない（値はそのまま）。1 点スパイクは除去。
- SG5 は内部点で 2 次・3 次多項式を誤差 1e-14 で保存、4 次は保存しない（2.06e-2）。
- sma W=7 の zp 実効核 = (7−|k|)/49、13 点。→ 一般に (W−|k|)/W²、2W−1 点。
- residual は raw − smoothed（前処理後との差ではない）。median3 で消したスパイクは残差に 28 として現れる。

## 8. 隔離監査と構造修復（1 周）
- 修復前スナップショット：draft-before-repair.html（DOM 検査 F=0・W=0 を確認した直後）。
- 事実監査：F1 0、F2 2、F3 0、F4 2。記号論監査：S1 0、S2 1（拡大図の凡例依存）、S3 0。
- F2-1（EMA で reflect=clamp を冒頭で無条件に断言）→ 冒頭まとめを「前処理が 3 点中央値でなければ同じ」に骨格から書き換え、中央値時の差（64 点すべて、最大 0.153）を明示。実演の注記も分岐を分けた。数理節の文も「平滑化の段では」に限定。
- F2-2（EMA 山頂は右へずれる、が α≥0.4 で不成立）→ 実測で再確認（α=0.4,0.5 で 0、0.6〜1 で −1、raw 自体の山頂 i=27）。冒頭まとめ・実演注記・α 表（0.4 と 1 の行を追加）を修正。
- F4-1（zero は端を下げる）→「0 側へ引く。ベースラインが正なら下がる」に。
- F4-2（2 パス目の行）→ 再実行は runSinglePass のみ、前処理は再実行しないと明記。
- S2（拡大図）→ 図内凡例（出力・注目点・clean・raw・前処理後）を追加、別図への参照文を削除。
- 再検証：verify-embed（1512 組合せ一致）、verify-notes（α・プリセットごとの注記分岐）、DOM 検査 9 状態で F=0・W=0。
