## 確認済み衝突: 3 件

### 1. 正確な整数演算の例から、結果・中間値の範囲条件が抜けている

**(a) 成果物内の該当引用**

7.1 節：

> 「== で比べてよいのは、両方の値が正確だと分かっているときです。たとえば、2^53 以下の整数どうしの加減乗算の結果、……」

一方、3 節では次の条件を付けている。

> 「整数どうしの足し算・引き算・掛け算は、途中も結果も絶対値が 2^53 以下に収まる限り誤差ゼロです。」

**(b) 再現コマンドと実出力**

```bash
node .pi/work/explanation-r-and-d/eval/tmp-h1-b/verify-js.cjs integer
```

```text
operands: 9007199254740991 2
both operands <= 2**53: true
exact sum (BigInt): 9007199254740993
Number sum: 9007199254740992
(a+b) === 2**53: true
```

両オペランドとも記載の範囲内だが、計算結果は正確ではない。7.1 節が正確な値の例として挙げた条件では、数学的に異なる整数を等しいと判定する。

**(c) 衝突条件**

**条件 4「内部矛盾」**。3 節で必要としている結果・中間値の条件と、7.1 節の比較判断例が食い違っている。

---

### 2. 提示された近似比較関数が、有限値のオーバーフローで許容範囲外を一致と判定する

**(a) 成果物内の該当引用**

7.1 節の比較条件：

```text
|a - b| <= max(rel_tol * max(|a|, |b|), abs_tol) なら True
```

JavaScript 実装：

```javascript
return Math.abs(a - b) <= Math.max(
  relTol * Math.max(Math.abs(a), Math.abs(b)), absTol
);
```

この関数について、`relTol` を 1 未満に限定する条件は記載されていない。

**(b) 再現コマンドと実出力**

成果物から関数を抽出して実行し、同じ binary64 入力を整数比に変換して許容条件も厳密に検算した。

```bash
node .pi/work/explanation-r-and-d/eval/tmp-h1-b/verify-js.cjs close
```

```text
a=1.7e308, b=-1e308, relTol=1.1, absTol=0
isClose: true
abs(a-b): Infinity
relTol*max(abs(a),abs(b)): Infinity
exact |a-b| <= relTol*max(|a|,|b|): false
```

差の絶対値は最大絶対値の約 1.588 倍であり、指定した相対許容差 1.1 倍を超えている。しかし実装では比較の両辺が `Infinity` になり、`true` を返す。

**(c) 衝突条件**

**条件 1「挙動の不一致」**、および **条件 3「意味破壊」**。明示した許容条件を満たさない有限値の組が、推奨実装では一致として受理される。

---

### 3. 幅 390 px でページ全体が横にはみ出す

**(a) 成果物内の該当箇所**

1 節のビット表現表は横スクロール用コンテナに入っておらず、表の共通スタイルは次のとおり。

```css
table {
  border-collapse: collapse;
  width: 100%;
  margin: 1em 0;
  font-size: 0.9rem;
}
th {
  /* … */
  white-space: nowrap;
}
```

長い保存値を示すインライン `code` も、ページ幅を超えている。

**(b) 再現コマンド・実出力・画像所見**

```bash
node dot_agents/exact_skills/mechanism-textbook/scripts/check-page.mjs .pi/work/explanation-r-and-d/exp/h1-ieee754-b/index.html .pi/work/explanation-r-and-d/eval/tmp-h1-b/shots --width 1280,390
```

```text
問題: 1 件
  横へのはみ出し: ページの幅 859 px が画面の幅 390 px を超える（code の右端 492 px、table の右端 859 px、table.narrow の右端 453 px、table.narrow の右端 400 px、table の右端 505 px）（幅 390 px・initial）
```

生成された両幅の画像を直接確認した。追加のブラウザ確認画像  
`.pi/work/explanation-r-and-d/eval/tmp-h1-b/390-table.png` では、表の「仮数」列が画面右端で切れ、さらに右の「実際に保存される値」「判定」列が画面外になっている。図の内部スクロールとは別に、表などがページ全体の横はみ出しを発生させている。

**(c) 衝突条件**

**条件 5「描画破綻」**。指定された幅 390 px のヘッドレスブラウザ描画で、ページの横はみ出しを確認した。
