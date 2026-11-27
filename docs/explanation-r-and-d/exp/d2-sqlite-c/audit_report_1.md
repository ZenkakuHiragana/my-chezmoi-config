**確認済みの衝突は7件あったよ。** 引用の行番号は監査対象の `index.html` に対応してる。

以下のコマンドは監査対象ディレクトリで実行するもの。再現スクリプトは [audit-collisions.py](audit-collisions.py)、内部関数の検証コードは [audit-sub-moveto.c](audit-sub-moveto.c) に保存したよ。実行環境は SQLite **3.53.1**。

## 1. 日付の文字列形式だけでは、推奨する範囲条件への書き換えは安全にならない

### (a) 該当引用 — 221行

> `'YYYY-MM-DD HH:MM:SS'` の形だけが入っていると保証できるなら書き換えは安全

対象の書き換えは次のもの。

```sql
-- 元
date(created_at) = '2025-03-01'

-- 書き換え
created_at >= '2025-03-01' AND created_at < '2025-03-02'
```

### (b) 再現コマンドと実出力

`created_at TEXT` に、指定された文字列形式には合うものの、暦・時刻として不正な値を挿入して比較した。

```console
$ python audit-collisions.py date
created_at | date(created_at) | original | rewritten
('2025-02-29 00:00:00', '2025-03-01', 1, 0)
('2025-03-01 25:00:00', None, None, 1)
original rows: [('2025-02-29 00:00:00',)]
rewritten rows: [('2025-03-01 25:00:00',)]
```

両方ともタイムゾーンなし・19文字の指定形式だが、返る行が入れ替わった。記事はタイムゾーンやユリウス日による意味変化を説明しているものの、**形式の保証だけでは足りない**という反例は、引用の安全条件から除外されていない。

### (c) 衝突条件

**3：意味破壊。** 記載された安全条件を満たす形式の入力で、書き換えによって返る行が変わる。

## 2. 接頭辞が同じ短い索引でも、削除すると一意性制約が失われる場合がある

### (a) 該当引用 — 205行

> あるインデックスの列が別のインデックスの先頭部分と同じなら（たとえば `(customer_id)` と `(customer_id, created_at)`）、短いほうは要らないと勧めています。長いほうの先頭だけを使えば同じ検索ができるからです。

### (b) 再現コマンドと実出力

再現スクリプトでは、次の構成を作った。

```sql
CREATE TABLE u(a,b);
CREATE UNIQUE INDEX short ON u(a);
CREATE INDEX long ON u(a,b);
INSERT INTO u VALUES(1,10);
```

`INSERT INTO u VALUES(1,20)` を、短い索引の削除前後で実行した結果：

```console
$ python audit-collisions.py unique
before DROP: IntegrityError UNIQUE constraint failed: u.a
after DROP: [(1, 10), (1, 20)]
```

長い索引で検索を代替できても、`a` 単独の一意性は代替されない。引用の削除判断には UNIQUE 索引を除外する記述がない。

### (c) 衝突条件

**3：意味破壊。** 推奨に従う削除によって、それまで拒否されていた重複行の挿入が成功する。

## 3. OR の全項に索引があっても、MULTI-INDEX OR が選ばれるとは限らない

### (a) 該当引用 — 227行

> 全部の項にインデックスがあれば SQLite が自分で `MULTI-INDEX OR` を使います。

### (b) 再現コマンドと実出力

3行の表 `t(a,b,note)` に `ia ON t(a)` と `ib ON t(b)` を作成し、`ANALYZE` 後に実行した。

```console
$ python audit-collisions.py or
indexes: [('ia',), ('ib',)]
plan: ['SCAN t']
rows: [(1, 2, 'x'), (2, 3, 'y')]
```

対象SQL：

```sql
SELECT * FROM t WHERE a=1 OR b=3;
```

両項に対応する索引が存在するが、選択されたのは全件走査だった。

一次資料の [Optimizer Overview §4.2](https://sqlite.org/optoverview.html#evaluating_or_constraints_separately_and_taking_the_union_of_the_result) にも、OR 最適化が利用可能であることは、その採用を保証しないと明記されている。

### (c) 衝突条件

**1：挙動の不一致。** 索引の存在をプラン採用の十分条件としているが、実物ではコスト判断によって SCAN が選ばれる。

## 4. 部分索引は、WHERE に同じ条件項がなくても利用できる

### (a) 該当引用 — 231行

> 使えるかどうかは、問い合わせの WHERE 句（AND でつながった項）に、インデックスの条件と同じ項があるかで判定されます。

### (b) 再現コマンドと実出力

次の部分索引と問い合わせを比較した。

```sql
CREATE TABLE p(x,y);
CREATE INDEX ip ON p(y) WHERE x IS NOT NULL;

SELECT * FROM p WHERE x=7 AND y=4;
```

```console
$ python audit-collisions.py partial
plan: ['SEARCH p USING INDEX ip (y=?)']
rows: [(7, 4)]
```

問い合わせには `x IS NOT NULL` という同じ項がないが、部分索引が利用された。

[公式文書](https://sqlite.org/partialindex.html#queries_using_partial_indexes) は、条件項の一致とは別に、`IS NOT NULL` と比較演算の関係を使う判定規則も説明している。

### (c) 衝突条件

**1：挙動の不一致。** 記事が示す「同じ項があるか」という判定だけでは、実際に利用可能なケースと一致しない。

## 5. 行を追加しても、すべての索引に1件ずつ追加されるわけではない

### (a) 該当引用 — 237行

> 行を 1 行追加すると、表の B-tree に加えて、すべてのインデックスの B-tree にも 1 件ずつ挿入します。

一方、229行では次の部分索引を推奨している。

> `CREATE INDEX idx_pending_ts ON orders(created_at) WHERE status = 'pending'`

### (b) 再現コマンドと実出力

同じ部分索引を空の表に作り、`shipped`、`pending` を1行ずつ挿入した。索引の実セル数を `dbstat` で数えた結果：

```console
$ python audit-collisions.py write
index cells before: 0
after shipped: 0
after pending: 1
table rows: 2
```

`shipped` の行は表には挿入されるが、部分索引には追加されていない。

### (c) 衝突条件

**1：挙動の不一致、4：内部矛盾。** 「すべての索引に1件ずつ」という全称主張に、記事自身が推奨する部分索引が反例となる。

## 6. `sqlite3BtreeTableMoveto` は「直前＋1以外なら根から降り直す」わけではない

### (a) 該当引用 — 84行

> 表を rowid で引く処理（`sqlite3BtreeTableMoveto`）は「直前の rowid＋1」を要求されたときだけ隣へ 1 歩進み、それ以外は根から降り直す作りになっています。

### (b) 再現コマンドと実出力

公式アマルガムをそのまま組み込み、同じカーソルで rowid **500 → 500** と要求した。2回目の呼び出し前にキャッシュ計数器をリセットしている。

```console
$ gcc -O2 audit-sub-moveto.c -o audit-sub-moveto.exe
$ ./audit-sub-moveto.exe
first seek 500: rc=0 res=0 current=500
repeat seek 500: rc=0 res=0 current=500 hit=0 miss=0
```

同一 rowid の再要求は「直前＋1」ではないが、ページ取得なしで終了した。

一次資料 `sqlite3.c` の78931行付近でも、現在のキーと要求キーが同じなら、`moveToRoot()` より前に成功を返す分岐を確認した。

### (c) 衝突条件

**1：挙動の不一致。** 「それ以外は根から降り直す」という内部動作の限定が実装と異なる。なお、これは記事の重複しない20件についての **45ページという実測値を否定するものではない**。

## 7. WHERE 句全体を索引上の範囲にできなくても、SEARCH は成立する

### (a) 該当引用 — 113行

> SQLite のプランナがインデックスを検索に使えるのは、WHERE 句をインデックスの並び順の上での範囲に翻訳できるときに限られます。翻訳できなければ、インデックスがあっても全件走査になります。

### (b) 再現コマンドと実出力

表 `t(a,b)` に `ia ON t(a)` だけを作り、索引で扱えない条件を AND で追加した。

```sql
SELECT * FROM t WHERE a=1 AND b+0=3;
```

```console
$ python audit-collisions.py range
SELECT a FROM t WHERE a+0=1
plan: ['SCAN t USING COVERING INDEX ia']
rows: [(1,), (1,)]
SELECT a FROM t ORDER BY a
plan: ['SCAN t USING COVERING INDEX ia']
rows: [(1,), (1,), (2,)]
SELECT * FROM t WHERE a=1 AND b+0=3
plan: ['SEARCH t USING INDEX ia (a=?)']
rows: [(1, 3)]
```

最後の問い合わせでは、`b+0=3` を索引上の範囲に翻訳できなくても、`a=1` だけで SEARCH し、残余条件を評価している。

また、記事自身の164行にも同じ仕組みの事例がある。

> SQLite は範囲を端から端まで読み、インデックスに入っている customer_id を見て外れを捨てます。

この事例でも、WHERE 句全体の一致行は索引順で散らばっており、範囲化できる一部の条件だけを使っている。

### (c) 衝突条件

**1：挙動の不一致、4：内部矛盾。** WHERE 句全体の範囲化を必要条件とする限定は、実物の部分的な索引利用、および記事後半の残余条件による絞り込みと一致しない。
