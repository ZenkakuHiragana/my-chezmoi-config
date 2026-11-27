確認済み衝突は **5 件**あったよ。いずれも CPython 3.15.2 で再現したものだけを挙げるね。

以下のコマンドは成果物と同じディレクトリで実行。再現用のスクリプトは [`.pi/work/regex-audit/repro.py`](.pi/work/regex-audit/repro.py) に保存してあるよ。指数的な照合は、小さい n から始め、各回を subprocess と 3 秒の timeout で保護した。

## 1. 所有化を「安全」とする条件を満たしても、受理集合が変わる

### (a) 成果物の該当引用

「戻る先を捨てる」節、488 行：

> すぐ後ろに続きうる部品が、所有化した部品の取る文字で始まれないなら、返してもらう必要は生じないので安全

### (b) 再現コマンドと実出力

比較したのは次の 2 パターンの `fullmatch`。

```python
r"(?:a|ab)+c"
r"(?:a|ab)++c"
```

```bash
python .pi/work/regex-audit/repro.py possessive
```

実出力：

```text
CPython 3.15.2
'' ordinary= None possessive= None
' ' ordinary= None possessive= None
'ac' ordinary= (0, 2) possessive= (0, 2)
'abc' ordinary= (0, 3) possessive= None
'aabc' ordinary= (0, 4) possessive= None
```

所有化した部品が取る文字は `a` と `b`、直後の部品は `c` なので、引用の条件を満たす。それでも `"abc"` では結果が変わる。

通常版は、最初に選んだ `a` を `ab` に選び直して成功する。所有化版は、その内部の選択をやり直せず失敗する。

### (c) 衝突条件

**(3) 意味破壊。** 記事が安全と断言する条件を満たす書き換えで、受理する文字列が変わる。この記事は、この条件下でも内部の選択肢の再選択が必要になる場合があることを述べていない。

## 2. タイムアウト関数が、子プロセスの例外終了後に待ち続ける

### (a) 成果物の該当引用

504 行：

> 確実に時間を区切りたいなら、照合を別プロセスで走らせ、時間切れならプロセスごと止めます。

提示コード、509〜522 行の該当部分：

```python
def _worker(pattern, text, q):
    m = re.match(pattern, text)
    q.put(None if m is None else m.span())
```

```python
    if p.is_alive():
        p.terminate()
        p.join()
        raise TimeoutError(f"正規表現が {seconds} 秒を超えた")
    return q.get()
```

### (b) 再現コマンドと実出力

記事から関数をそのまま抽出して実行。外側にも 3 秒の timeout を付けた。

```bash
python .pi/work/regex-audit/repro.py timeout
```

実出力：

```text
call '^a+$' 'a' seconds=0.5
returned (0, 1)
outer process exit: 0
call '(' 'a' seconds=0.5

outer timeout: 3 seconds; article function did not return
child error: re.PatternError: missing ), unterminated subpattern at position 0
call '^a+$' None seconds=0.5

outer timeout: 3 seconds; article function did not return
child error: TypeError: expected string or bytes-like object, got 'NoneType'
```

子プロセスが `q.put()` より前に例外終了すると、`p.is_alive()` は偽になる。そのため親は `TimeoutError` を投げず、結果が入っていないキューの無期限待機 `q.get()` に進む。

### (c) 衝突条件

**(1) 挙動の不一致。** 「確実に時間を区切る」対策として提示された関数が、指定した 0.5 秒を超えて戻らなくなる入力を確認した。

## 3. 選択肢がすべて 1 文字のリテラルでも、分岐が残って指数的に遅くなる

### (a) 成果物の該当引用

292 行：

> 選択肢がすべて「1 文字のリテラル」か「否定でない文字クラス」（`\w`、`\d`、`\W`、`[a-z]` など）なら、パーサがそれを 1 つの文字集合にまとめてしまう

「危ない形の見分け方」、370 行：

> 選択肢がすべて 1 文字のリテラルか否定でない文字クラスなら、パーサが文字集合にまとめるので、ここには数えません。

### (b) 再現コマンドと実出力

反例は `^(a|a)+$`。両方の選択肢が 1 文字のリテラルになっている。

```bash
python .pi/work/regex-audit/repro.py parser
```

`re.DEBUG` 実出力の該当部分：

```text
AT AT_BEGINNING
MAX_REPEAT 1 MAXREPEAT
  SUBPATTERN 1 0 0
    LITERAL 97
    BRANCH
    OR
AT AT_END
```

同じコマンドで `"a"*n + "!"` を照合した実出力：

```text
n=10 span=None ms=0.134
n=14 span=None ms=1.466
n=18 span=None ms=22.317
n=20 span=None ms=84.649
n=22 span=None ms=338.519
```

共通接頭辞 `a` をくくり出した後に、空の選択肢同士の `BRANCH` が残る。n を 2 増やすと約 4 倍になっており、記事が判定対象から除外する形でも指数的な遅延が発生している。

### (c) 衝突条件

**(1) 挙動の不一致。** 記事の予測するコンパイル結果と実物が異なり、それを根拠とした危険パターンの除外判定にも反例がある。

## 4. 選択肢が 2 文字以上でも、文字集合への合流が起きる

### (a) 成果物の該当引用

316 行：

> 選択肢のどれかが 2 文字以上だったり、`[^…]` や `.` だったりすると、この合流は起きず、選択はそのまま残ります。

### (b) 再現コマンドと実出力

```bash
python -c 'from re import _parser; print(_parser.parse(r"(ab|ac)", 0))'
```

実出力：

```text
[(SUBPATTERN, (1, 0, 0, [(LITERAL, 97), (IN, [(LITERAL, 98), (LITERAL, 99)])]))]
```

`ab` と `ac` はどちらも 2 文字の選択肢。それでも共通接頭辞 `a` がくくり出され、残りの `b|c` は `IN` に合流している。記事が「そのまま残る」と説明する `BRANCH` は存在しない。

### (c) 衝突条件

**(1) 挙動の不一致。** 選択肢の合流について、記事が説明するパーサの動作と実物の構文木が異なる。

## 5. 照合全体が成功する入力でも、指数的なルート探索が表に出る

### (a) 成果物の該当引用

256 行：

> ルートの爆発が表に出るのは、すべてのルートが失敗するときだけです。

「ルートを掛け算で増やす 4 つの形」の要約、274 行：

> 照合にかかる手間はおおよそ「文字列の同じ区間をパターンが消費できるやり方の数」×「照合を始め直す位置の数」で決まり、それが全部表に出るのは最後に失敗するときです。

### (b) 再現コマンドと実出力

パターンは `^(a+)+b|^a+$`、入力は `"a"*n`。

```bash
python .pi/work/regex-audit/repro.py success
```

実出力：

```text
CPython 3.15.2
pattern=^(a+)+b|^a+$; input="a"*n; per-child timeout=3s
n=10 span=[0, 10] ms=0.095
n=14 span=[0, 14] ms=0.618
n=18 span=[0, 18] ms=8.857
n=20 span=[0, 20] ms=36.356
n=22 span=[0, 22] ms=147.147
```

すべての入力で照合全体が成功している。それでも、最初の選択肢 `^(a+)+b` が多数の分割を試して失敗してから、後の選択肢 `^a+$` が成功するため、n を 2 増やすごとに時間は約 4 倍になる。

### (c) 衝突条件

**(1) 挙動の不一致。** 「すべてのルートが失敗するときだけ」という限定に対して、成功するルートが存在し、照合結果も成功するのに指数的な遅延が発生する反例を確認した。
