**確認済み衝突: 4 件**

以下の行番号は、監査対象の `.pi/work/explanation-r-and-d/exp/h1-ieee754-a/index.html` を指しているよ。

## 1. 「正確に表せる入力どうしなら誤差は出ない」が、後半の説明と矛盾する

**(a) 成果物内の該当引用**

119 行：
> ぴったり表せる値どうしなら誤差は出ない

277 行：
> 入力がすべて正確でも結果がこの形に収まらなければ丸められます（例：`1.0 + 2**-53` は 1 と次の数のちょうど真ん中なので、偶数丸めで 1.0 になる）。

**(b) 再現コマンドと実出力**

```bash
python .pi/work/explanation-r-and-d/eval/tmp-h1-a/audit-numerics.py
```

該当する実出力：
```text
CONFLICT exact inputs: 1 1/9007199254740992 exact sum: 9007199254740993/9007199254740992 stored sum: 1 equal: False
```

両入力は正確に表せるけど、正確な和と保存された演算結果は一致しない。277 行自身が、119 行の限定されていない主張への反例になっている。

**(c) 該当する衝突条件**

**条件 4：内部矛盾。**

## 2. `math.isclose` を「この式そのもの」とする説明が、無限大で一致しない

**(a) 成果物内の該当引用**

373 行：
> 式は `|a−b| ≤ max(rel × max(|a|,|b|), abs)`。Python の `math.isclose(a, b, rel_tol=1e-9, abs_tol=0.0)` はこの式そのものです

この説明には、有限値だけを対象とする限定がない。

**(b) 再現コマンドと実出力**

```bash
python .pi/work/explanation-r-and-d/eval/tmp-h1-a/audit-numerics.py
```

該当する実出力：
```text
CONFLICT isclose formula: a=b=inf; formula= False math.isclose= True
```

`a = b = inf` では、掲げた式の左辺 `abs(a-b)` が NaN になるので式は `False`。一方、実物の `math.isclose` は `True` を返す。

成果物内の比較ラボも、両入力を `1/0` にすると、差を `NaN`、isclose 判定を「等しい」と表示した。記録は `eval/tmp-h1-a/browser-results.txt` に保存済み。

**(c) 該当する衝突条件**

**条件 1：挙動の不一致。条件 4：本文の式とページ内ツールの内部矛盾。**

## 3. JavaScript の標準高精度合計機能が存在しないとする説明が、現行仕様・ブラウザと一致しない

**(a) 成果物内の該当引用**

417 行：
> JavaScript：標準の補償加算はないので、下の Kahan–Neumaier 法を使います。

**(b) 一次資料と実物観測**

ECMAScript 仕様の **21.3.2.34 `Math.sumPrecise ( items )`** には、入力された Number の数学的な和を求め、最後に Number へ丸めて返す標準 API が規定されている。

出典：
https://tc39.es/ecma262/multipage/numbers-and-dates.html#sec-math.sumprecise

一次資料の取得・確認コマンド：
```bash
python .pi/work/explanation-r-and-d/eval/tmp-h1-a/verify-standard.py
```

また、原本 HTML を開いた **Chrome 157.0.8103.80** 上で、次を直接実行した。

```javascript
({
  type: typeof Math.sumPrecise,
  result: Math.sumPrecise([1e16, 1, -1e16])
})
```

実出力：
```json
{"type":"function","result":1}
```

再現コマンド：
```bash
node .pi/work/explanation-r-and-d/eval/tmp-h1-a/audit-browser.mjs
```

標準に高精度合計 API がないことを理由として手製実装へ誘導する説明は、確認した標準仕様とブラウザの実物に一致しない。

**(c) 該当する衝突条件**

**条件 1：API の存在・挙動についての不一致。**

## 4. 幅 390 px で実測表が横にはみ出し、列が画面外になる

**(a) 成果物内の該当箇所**

111 行：
```html
<table id="factTable">
```

36 行の表の指定：
```css
table{border-collapse:collapse;width:100%;margin:10px 0;font-size:.93rem}
```

**(b) 再現コマンド、実出力、画像所見**

指定されたコマンド：
```bash
node dot_agents/exact_skills/mechanism-textbook/scripts/check-page.mjs .pi/work/explanation-r-and-d/exp/h1-ieee754-a/index.html .pi/work/explanation-r-and-d/eval/tmp-h1-a/shots --width 1280,390
```

実出力の該当部分：
```text
問題: 1 件
横へのはみ出し: ページの幅 675 px が画面の幅 390 px を超える
（table#factTable の右端 675 px、table の右端 400 px、
table の右端 436 px、table の右端 465 px、table の右端 592 px）
（幅 390 px・initial）
```

生成画像を直接確認した。表までスクロールした追加画像  
`eval/tmp-h1-a/390-facts.png` では、「Python 実測」の数値が右端で切れ、「ブラウザ ◆」「判定」の列が画面外になっている。同じ表の幅 1280 px の画像では、全 5 列が表示される。

**(c) 該当する衝突条件**

**条件 5：描画破綻（横はみ出し・内容の見切れ）。**
