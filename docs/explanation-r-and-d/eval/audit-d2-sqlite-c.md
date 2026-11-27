**確認済み衝突: 4 件**

反証は成果物と同じ **SQLite 3.53.1** で実行したよ。以下の再現コマンドで、各項目の実出力をまとめて確認できるよ。

```sh
python .pi/work/explanation-r-and-d/eval/tmp-d2-c/recheck.py
```

## 1. インデックスの全件が葉ページに収まるという説明

**(a) 成果物内の該当引用**

> 「1 件が小さいので葉 1 枚に平均 361 件も入り、100 万件が 2,763 枚の葉に収まります。」

**(b) 反証と実出力**

独立に作成した 10,000 行の表について、`customer_id` インデックスのエントリ数を `dbstat` で集計した結果：

```sql
SELECT pagetype, sum(ncell)
FROM dbstat
WHERE name = 'idx_cid'
GROUP BY pagetype;
```

```text
[('internal', 24), ('leaf', 9976)]
total rows: 10000
```

10,000 件のうち 24 件は内部ページにあり、葉にあるのは 9,976 件だった。SQLite のインデックス B-tree は、内部ページにもエントリを保持する。「100 万件が葉に収まる」という説明とは一致しない。

**(c) 該当する衝突条件**

**条件 1：挙動の不一致。** インデックスエントリの格納先に関する説明が、実物の構造と異なる。

## 2. 範囲に翻訳できる項があれば、その項で必ず範囲を絞るという説明

**(a) 成果物内の該当引用**

> 「AND でつながった項のうち一つでも翻訳できれば、その項で範囲を絞り、翻訳できない残りの項は拾った行に対して後から確かめます。」

一方、後半には次の記述がある。

> 「試しに 10 万行の表に全行が同じ値の列を作って ANALYZE すると、そこで初めて SCAN に切り替わりました。」

**(b) 反証と実出力**

全行の `customer_id` が 35 の表にインデックスを作り、`ANALYZE` した後の結果：

```text
SELECT * FROM orders WHERE customer_id=35
[(2, 0, 148, 'SCAN orders')]

SELECT * FROM orders INDEXED BY idx_cid WHERE customer_id=35
[(3, 0, 145, 'SEARCH orders USING INDEX idx_cid (customer_id=?)')]
```

同じ条件がインデックスの検索範囲として使用可能でも、通常のプランでは全件走査が選ばれた。「範囲に翻訳できる」ことと「実際にその範囲で検索する」ことは一致しない。

**(c) 該当する衝突条件**

**条件 1：挙動の不一致。条件 4：内部矛盾。** 前半の無条件な説明は実物と異なり、後半に記載された全件走査の例とも矛盾する。

## 3. 複合インデックスの範囲指定は 1 列だけという限定

**(a) 成果物内の該当引用**

> 「その次の 1 列だけは `>` や `<` の範囲で絞れます。範囲で絞った列より後ろの列は、もう範囲を狭める役には立ちません。」

**(b) 反証と実出力**

`(customer_id, created_at)` の複合インデックスに、行値の範囲比較を実行した結果：

```sql
SELECT *
FROM orders INDEXED BY idx_composite
WHERE (customer_id, created_at) >= (35, '2025-01-15');
```

```text
[(3, 0, 137,
  'SEARCH orders USING INDEX idx_composite ((customer_id,created_at)>(?,?))')]
```

`EXPLAIN` の探索命令：

```text
(6, 'SeekGE', 1, 25, 1, '2', 0, None)
```

`SeekGE` の探索キーは 2 列。第 2 列の `created_at` も、読み始める位置を決める範囲境界に使われている。

**(c) 該当する衝突条件**

**条件 1：挙動の不一致。** 成果物は適用範囲を単一列ごとの比較に限定せず「1 列だけ」と述べているが、行値比較では複数列を使って範囲を絞れる。

## 4. 長いインデックスがあれば短い接頭辞インデックスは不要という推奨

**(a) 成果物内の該当引用**

> 「あるインデックスの列が別のインデックスの先頭部分と同じなら（たとえば `(customer_id)` と `(customer_id, created_at)`）、短いほうは要らないと勧めています。長いほうの先頭だけを使えば同じ検索ができるからです。ただし短いほうが UNIQUE インデックスなら話は別で、消すと一意性の検査も消えます。」

**(b) 反証と実出力**

短い通常インデックスと、長い部分インデックスを作成：

```sql
CREATE INDEX idx_cid ON orders(customer_id);

CREATE INDEX idx_long_partial
ON orders(customer_id, created_at)
WHERE status = 'pending';
```

`customer_id = 35` を検索した結果：

```text
before:
[(3, 0, 145, 'SEARCH orders USING INDEX idx_cid (customer_id=?)')]

after:
[(2, 0, 148, 'SCAN orders')]

forced longer index: no query solution
```

短いほうを削除すると、長いほうの先頭を使った検索にはならず、全件走査になった。長いほうは `pending` 以外の行を含まないため、この問い合わせでは代用できない。どちらも非 UNIQUE インデックスなので、記載された例外には当たらない。

**(c) 該当する衝突条件**

**条件 1：挙動の不一致。** 長いインデックスが部分インデックスである場合を除外していない推奨に対し、代替できない選択経路が実物で確認できた。
