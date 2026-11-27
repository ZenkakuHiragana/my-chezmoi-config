**確認済み衝突: 1 件**。一次資料との不一致が確認できたよ。

## 1. JavaScript では高精度集計を自前実装する必要がある、という断定

### (a) 成果物内の該当引用

`index.html:440`

> JavaScript には標準の補償加算が無いので自前で書くことになりますが、素朴な Kahan 法はこの入力で 0 を返しました

### (b) 反証に使った再現コマンドと実出力

```sh
python .pi/work/explanation-r-and-d/eval/tmp-h1-c/spec-audit.py
```

ECMA-262 の該当節を直接取得した実出力（抜粋）：

```text
SOURCE https://tc39.es/ecma262/multipage/numbers-and-dates.html#sec-math.sumprecise
section found True
21.3.2.34 Math.sumPrecise ( items )
Given an iterable of Numbers, this function sums each value in the iterable and returns their sum.
Set sum to sum + ℝ ( n ).
Return 𝔽 ( sum ).
```

[ECMA-262 §21.3.2.34](https://tc39.es/ecma262/multipage/numbers-and-dates.html#sec-math.sumprecise) には、入力を正確な実数として累積し、最後に Number 値へ丸める標準 API **`Math.sumPrecise`** が定義されている。

したがって、標準の手段がないことを理由に「自前で書くことになります」とする結論は仕様と一致しない。これは、特定の Node.js 実装で提供されているかどうかではなく、**JavaScript 標準に関する断定**との衝突だよ。

取得した一次資料の該当節と全実出力は、指定ディレクトリ内の以下に保存した。

- `sumprecise-spec-section.html`
- `spec-results.txt`

### (c) 該当する衝突条件

**条件1「挙動の不一致」**。標準の高精度集計 API がなく自前実装が必要だとする記述が、一次資料で定義された API と異なる。
