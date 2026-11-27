# 根拠の台帳: 主張ごとの根拠区分と観測値
区分: [実物]=実物観測 / [一次]=一次資料確認 / [模型]=照合済み模型 / [未確認]

環境: Windows, SQLite 3.53.1（Python 3.15.2 同梱 / 公式アマルガムを gcc -O2 でビルドした scripts/bench.exe）、ページ 4096B、既定キャッシュ -2000(≈2MB)、STAT4 なし。
データ: orders 100万行（scripts/gen.py, seed 42）。時間は読み取りトランザクション内・温まった状態の中央値（bench 9〜15回, 一部5回）。

## 構造
- [一次] 表=rowid をキーとする B-tree、全データは葉。索引=キー (索引列…, rowid) の B-tree、データなし。内部ページも鍵を持つ（fileformat2 §1.6, §2.5）。
- [一次] 葉同士の兄弟ポインタはなく、次の葉へは親に戻ってから降りる（btreeNext: moveToParent/moveToChild, sqlite3.c ~L79440）。
- [実物] out/structure.json: 100万行で表 深さ3・37,126ページ（葉 37,032, 27.0行/葉）、idx_cid 深さ3・2,775ページ（葉 2,763, 360.9件/葉）、索引根に 10 セル。10万行: 表 深さ3 / 索引 深さ2。1万: 2/2。1000: 2/2。
- [実物] 部分索引 idx_pending_ts の葉エントリ 89,416 / 行数 90,028 → 差は内部ページのエントリ（索引の内部ページもキーを持つ）。

## 検索の作業量（out/p2_*.tsv）
- [実物] 100万行 customer_id=35（20行）: 索引 45 ページ取得 / 6.3µs、走査 37,127 / 130ms（≈2万倍）、count(*)（カバリング）4 / 0.8µs、rowid 検索 4 / 0.4µs。
- [実物] N=1000/1万/10万/100万: 索引 24/24/44/45、走査 38/360/3,583/37,127。時間 索引 4.9/5.0/5.9/6.3µs、走査 28.8/318/12,546/130,471µs。
- [模型→実物一致] ページ取得 ≈ D_idx + K×(D_tbl−1) + 1(page1)。100万: 3+40+1=44 → 45。10万: 2+40+1=43 → 44。
- [一次] 表の rowid 探索は「直前+1」なら Next、それ以外は根から降下（sqlite3BtreeTableMoveto L78914）。
- [実物] 自動コミット時は1文あたり 33〜50µs の固定費（out/p1_*.tsv, p1_txn）。
- [実物] キャッシュ介入 out/cache_*.tsv: 走査 1万→10万→100万が既定キャッシュで 320→12,399→131,826µs、cache_size=-400000 で 318→4,396→54,335µs。

## 使える/使えない（out/eqp_grid.json, 全件行数一致を確認）
- [実物] SEARCH: customer_id=34+1、customer_id='35'、customer_id=?、customer_id IS NULL、lower(email)=… に lower(email) 式索引（LOWER(email)、lower( email )、lower(orders.email) も可）、email GLOB 'User35@*'（BINARY 索引）、email LIKE 'User35@%'（NOCASE 索引）、email=35（TEXT 列）。
- [実物] SCAN: customer_id+0=35、abs(customer_id)=35、+customer_id=35、CAST(customer_id AS TEXT)='35'、lower(email)=…（email 索引のみ）、upper(email)=…（lower 式索引のみ）、email LIKE 'User35@%'（BINARY 索引）、LIKE '%…'、GLOB（NOCASE 索引）、email='…'（NOCASE 索引のみ, 既定 BINARY 比較）、email='…' COLLATE NOCASE（BINARY 索引）、customer_id<>35、NOT IN、IS NOT NULL。
- [実物] 複合 (customer_id, created_at): cid=35 AND created_at>=… → (customer_id=? AND created_at>?) 23ページ/3.2µs。created_at のみ → SCAN。cid=35 ORDER BY created_at (DESC も) → ソートなし。ORDER BY amount → TEMP B-TREE。cid IN (35,36) AND created_at>=… → 両列使用。cid BETWEEN 35 AND 36 AND created_at>=… → customer_id 範囲のみ。
- [実物] 逆順 (created_at, customer_id): 同じ条件で (created_at>?) のみ、3,873 ページ / 37ms。カバリング版 3,854。idx_ts_cid 葉 7,633・130件/葉 → 模型 7633×0.5+3+18 ≈ 3,838。
- [実物] OR: 片方のみ索引 → SCAN 37,127 / 171ms。両方索引 → MULTI-INDEX OR 74 / 12µs。status='pending' OR status='cancelled' → SEARCH (status=?)（IN 化）。
- [実物] ORDER BY created_at DESC LIMIT 10: 索引あり 25 ページ / 3.2µs（SCAN orders USING INDEX idx_ts）、なし 37,127 + SORT 1 / 181ms。
- [実物] カバリング (customer_id, amount): SELECT amount → COVERING 4 ページ / 1.2µs、SELECT amount, note → 45 / 5.6µs。
- [一次] 使える項の形・左端から隙間なく・範囲は最後の1列（optoverview §2）。LIKE 最適化の条件（§5）。OR の IN 化 / MULTI-INDEX（§4）。skip-scan は ANALYZE 必須・先頭列重複≈18以上（§6）。

## 選択性とプランナ
- [実物] status 索引（shipped 899,824 / pending 90,028 / cancelled 10,148）: 索引経路 213,453 / 164,268 / 20,139 ページ、292 / 124 / 29 ms。強制走査 37,127 ページ、247 / 156 / 151 ms。ANALYZE 後もプラン不変（stat1 '1000000 333334'）。
- [模型→実物一致] 非隣接 rowid 数から予測 213,377 / 164,268 / 20,134（scripts/p9_adjacency.py）。
- [実物] 選択性格子 out/sel*.tsv（ランダム一様、d=2..100）: 全て SEARCH（ANALYZE 前後とも）。時間 索引/走査: d=2 308/251ms, 3 252/220, 4 228/222, 5 211/226, 10 164/202, 20 114/186, 100 33/171（ANALYZE 前、INDEXED BY 版）。
- [一次] 走査コスト 3.0×N、STAT4 なしなら 2値半々でも索引を使う設計（sqlite3.c L172742-172760）。既定推定: 先頭列等号で 10 行（sqlite3DefaultRowEst L130876）。
- [実物] 値1種類の列 g1: ANALYZE 前 SEARCH、後 SCAN（g1=1 で0行でも SCAN）。2種類 g2 は後も SEARCH（10万行 DB）。
- [実物] 範囲 out/p15*.tsv（created_at, rowid と無相関）: f=0.1%/1%/5%/10%/20%/50%/100% で索引 5.9/61/293/574/1,150/2,884/5,423ms、走査 ≈175〜250ms。ページ取得 2,012/20,074/100,348/200,691/401,376/1,003,431/2,006,858。常に SEARCH（ANALYZE 後も）。
- [実物] 大キャッシュ版: 索引 0.55/17/53/144/277/504/1,012ms、走査 ≈106〜162ms。冷えた page_miss f=10%: 既定 101,322 → 大 35,653。
- [実物] 等号 g10（10%）大キャッシュ 55ms vs 範囲 10% 144ms（ページ取得 179,892 vs 200,691）。
- [未確認] 上記 2.6 倍の残差の機構。→ 書かない。
- [実物] skip-scan (status, created_at), created_at>='2025-12-31'（1,406行）: ANALYZE 前 SCAN 168ms、後 SEARCH (ANY(status) AND created_at>?) 2,841 ページ / 7.1ms。

## 部分索引
- [実物] idx_pending_ts ON orders(created_at) WHERE status='pending': 619 ページ（全体索引 (status, created_at) 8,864 ページの 7.0%）。
- [実物] status='pending' ORDER BY created_at LIMIT 20 → SCAN USING INDEX idx_pending_ts 45 ページ / 6.4µs。status='shipped' → SCAN+ソート 264ms。'pending'=status も可。status IN ('pending') → 不可。AND amount>5000 追加 → 可。
- [実物] バインド済み status=? は値が 'pending' なら部分索引、'shipped' なら SCAN+ソート（同一 SQL、Python で 0.36ms / 228ms）。
- [一次] 部分索引の使用条件は W⇒X をクエリの AND 項と索引の OR 項の完全一致で判定（partialindex §3）。バインド値はリテラルと照合し expmask で再準備（exprCompareVariable, sqlite3.c ~L119140-119190）。
- 予測（パラメータでは使えない）は外れ → 記事では「バインド値で判定される」と書く。

## 書き込み
- [実物] 20万行挿入（Python, 3回中央値）: 索引 0/1/3/5 本 → 既定キャッシュ 0.34/0.65/4.79/8.18 s、cache_size=-400000 で 0.34/0.52/1.06/1.43 s。DB サイズ 30.4/32.9/45.7/56.3 MB。
- [未確認] 既定キャッシュでの急増の内部機構（スピル等）。→ 「キャッシュを大きくするとほぼ線形」という観測のみ書く。

## 書き換えの意味保存（out/difftest.json, difftest_plan.json）
- [実物] R1 date(v)='2025-03-01' → v>='2025-03-01' AND v<'2025-03-02': 反例 '2025-03-02T01:00:00+09:00'（date のみ真）、TEXT 列に入れた数値 2460736.0（date のみ真）、'2025-03-01T23:30:00-05:00'（範囲のみ真）。正規形 'YYYY-MM-DD HH:MM:SS'・'T' 区切り・小数秒・日付のみは一致。
- [実物] R2 lower(v)='user35@example.com' ↔ v='user35@example.com' COLLATE NOCASE: BLOB 値で差（lower のみ真）。リテラルに大文字を含むと lower 側は常に偽。非 ASCII（Ü/ü）は両者一致。
- [実物] R3 LIKE 'User35@%' → GLOB / 範囲: 'user35@example.com','USER35@X' が LIKE のみ真。
- [実物] R5 v+0=35 → v=35（INTEGER 列）: '35abc' が +0 側のみ真。'035',' 35','35 ',35.0 は一致。
- [実物] R6 INTEGER 列 v='35' と v=35、TEXT 列 v=35 と v='35' は一致。
- [実物] R4 OR 4 行 / UNION 2 行 / UNION ALL 6 行。
- [実物] 索引を作るだけ（NOCASE, lower 式, BINARY, 整数）の場合、境界値入りデータで INDEXED BY と NOT INDEXED の結果は全件一致（10 クエリ）。
- [一次] PRAGMA case_sensitive_like は非推奨（pragma.html で打ち消し線）。LIKE を上書きし、スキーマ内の LIKE があると破損に見えうる。

## ページ取得数の内訳の精密化（実物 + 一次）
- [一次] 読み取りトランザクション開始時に lockBtree がページ1を取得（sqlite3.c L76399-76410）。
- [模型→実物一致] 非カバリング等号検索 = 1(ページ1) + D_idx + D_tbl（表カーソル初回は根も取得）+ (K−1)×(D_tbl−1)。
  N=1000: 1+2+2+19 = 24 ✓ / 1万: 24 ✓ / 10万: 1+2+3+38 = 44 ✓ / 100万: 1+3+3+38 = 45 ✓。
  走査 = 1 + 表の全ページ: 100万 1+37,126 = 37,127 ✓、10万 1+3,582 = 3,583 ✓。カバリング = 1 + D_idx: 100万 4 ✓。
- [実物] 木の段ごと（100万行, out/figdata.json）: 表 根 92 セル → 内部 93 枚（36,939 セル）→ 葉 37,032 枚。idx_cid 根 10 セル → 内部 11 枚（2,752 セル）→ 葉 2,763 枚（997,238 エントリ）。
- [実物] customer_id=35 の rowid（20 件）: 42208 … 969267（隣接なし）。
