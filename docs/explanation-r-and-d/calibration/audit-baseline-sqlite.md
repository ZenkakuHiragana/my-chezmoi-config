確認済みの衝突は **8 件**だよ。引用はすべて対象の `sqlite-index.html`。反証は SQLite **3.53.1** で実行したよ。

以下の再現コマンドで使うスクリプトは、監査中に独立作成したもの：
`.pi/work/sqlite-independent-audit/repro.py`

### 1. 中心原理の「連続した区間のときだけ」が、実挙動・後半の説明と矛盾する

**引用（2章）**
> WHERE 条件（や ORDER BY）が、インデックスの並び順における連続した区間として表せるときだけ、インデックスは効く。

**再現**
```bash
python .pi/work/sqlite-independent-audit/repro.py core
```
```text
IN ['SEARCH t USING INDEX iab (a=?)']
[(1, 1, 'x'), (1, 3, 'y'), (3, 0, 'w')]
```

`a IN (1,3)` は `a=2` を挟む非連続な集合でもインデックス検索になる。成果物自身の「OR の各枝をそれぞれ別のインデックスで引き」「先頭列の値ごとに飛び直す」という説明も、この限定に反する。

**該当条件：1（挙動の不一致）、4（内部矛盾）。**

### 2. 推奨する単項 `+` は、インデックス使用だけでなく比較結果も変える

**引用（チェックリスト8）**
> `+列` で SCAN させて比べる

**再現**
```bash
python .pi/work/sqlite-independent-audit/repro.py affinity
```
```text
SELECT customer_id FROM orders WHERE customer_id='4242'
[(4242,)]
SELECT customer_id FROM orders WHERE +customer_id='4242'
[]
```

INTEGER 列に整数 `4242` を格納した反例。単項 `+` によって式の型アフィニティが失われ、返却行が変わる。成果物は文字列 `'4242'` との比較を掲載しているが、この変更の意味上の差は説明していない。

**該当条件：3（意味破壊）。**

### 3. 月の `substr` 条件から範囲条件への書き換えには、未記載の入力制約が必要

**引用（4.1）**
> `WHERE created_at >= '2024-03-01' AND created_at < '2024-04-01'` のように。`substr(created_at,1,7)='2024-03'` とは書かない

**再現**
```bash
python .pi/work/sqlite-independent-audit/repro.py date
```
```text
substr 条件:
[('2024-03',), ('2024-03-00',), ('2024-03-01',)]
範囲条件:
[('2024-03-01',)]
```

掲載 DDL の `created_at TEXT` には形式を保証する制約がなく、これらを格納できる。実験の正規化済み日付ではなく、推奨書き換えの一般的な意味保存に対する反例。適用条件や返却集合の変化が述べられていない。

**該当条件：3（意味破壊）。**

### 4. 「範囲条件で終わり、右側列は使えない」は行値比較では成立しない

**引用（5章）**
> 範囲条件（`<`, `>`, `BETWEEN`, 前方一致）が出たらそこで終わり、それより右の列は区間を狭めるのに使えない。

**再現**
```bash
python .pi/work/sqlite-independent-audit/repro.py range
```
```text
ROW RANGE ['SEARCH t USING INDEX iab ((a,b)>(?,?))']
[(1, 3, 'y'), (2, 0, 'z'), (3, 0, 'w')]
```

`(a,b)>(1,2)` は複合インデックス `(a,b)` の両列を検索境界に使う。掲載されている個別のスカラー条件の実測ではなく、引用した一般規則への反例。

**該当条件：1（挙動の不一致）。**

### 5. `SCAN` は「必ず全部読む」という意味ではない

**引用（3章）**
> `SCAN orders`：表の木を全部読む

**再現**
```bash
python .pi/work/sqlite-independent-audit/repro.py scan
```
```text
LIMIT ['SCAN t'] [(1, 1, 'x')] calls 1 table rows 4
```

各行で呼ぶ検査関数付きの `SELECT ... LIMIT 1` は、`SCAN t` でも4行中1行で終了した。

**該当条件：1（挙動の不一致）。**

### 6. 「rowid はどのインデックスにも入る」は成立しない

**引用（7.3）**
> rowid はどのインデックスにも最初から入っている

**再現**
```bash
python .pi/work/sqlite-independent-audit/repro.py rowid
```
```text
index_xinfo [(0, 1, 'b', 0, 'BINARY', 1),
             (1, 0, 'a', 0, 'BINARY', 0)]
rowid error: no such column: rowid
```

`WITHOUT ROWID` 表の二次インデックスには、rowid ではなく主キー列 `a` が入る。実験対象の通常表 `orders` の説明ではなく、「どのインデックスにも」という一般化との衝突。

**該当条件：1（挙動の不一致）。**

### 7. 「4種類しかない列の単独インデックスは効果がない」は成立しない

**引用（6章）**
> 「4 種類しかない status」のような列に単独のインデックスを作るのも同じ理由で効果がありません。

**再現**
```bash
python .pi/work/sqlite-independent-audit/repro.py cardinality
```
```text
big ['SEARCH big USING COVERING INDEX big_status (status=?)']
result [(50000,)] mean_ms 2.28

big NOT INDEXED ['SCAN big']
result [(50000,)] mean_ms 15.406
```

20万行・均等な4種類の `status` で、`count(*)` は単独インデックスにより約6.8倍速かった。掲載された `SELECT *` の実測値の否定ではなく、「効果がありません」という一般化への反例。

**該当条件：1（挙動の不一致）。**

### 8. 幅390 pxで表が横にはみ出す

**該当箇所**：6章の実測表、8章のチェックリスト表。

**再現**
```bash
node dot_agents/exact_skills/mechanism-textbook/scripts/check-page.mjs \
  .pi/work/sqlite-index-explainer/sqlite-index.html \
  .pi/work/explanation-r-and-d/calibration/shots-sqlite \
  --width 1280,390
```
```text
問題: 1 件
横へのはみ出し: ページの幅 429 px が画面の幅 390 px を超える
（table の右端 420 px、table の右端 429 px）
```

生成画像を直接確認済み。`390-s6-top.png` では実測表の右端の **SCAN列が画面外で切れている**。

**該当条件：5（描画破綻）。**
