# 操作モデル v1（実行前に固定）

## 状態変数
- 表 B-tree: キー = rowid、葉に行全体。深さ D_tbl。葉ページ数 L_tbl ≈ N / (行/ページ)。
- 索引 B-tree: キー = (索引列..., rowid) の辞書順。値なし。深さ D_idx。葉1枚に入るエントリ数 E_idx。
- 統計: ANALYZE 無しなら「先頭列の等号で 10 行」等の既定推定（sqlite3DefaultRowEst）。ANALYZE 後は sqlite_stat1 の平均（STAT4 なしビルドなので値ごとの偏りは知らない）。

## 判断の段階
1. 項の分解: WHERE を AND で項に分ける。OR 全体は1項。
2. 使える項の判定: 「素の列（または索引式と同一の式） 演算子 式」で、演算子が = IN IS < <= > >= BETWEEN、（LIKE/GLOB は照合順序・パターン条件付き）。列側が関数・演算で包まれていると使えない。照合順序が索引と違うと使えない。
3. 索引の使える幅: 索引列の左から =/IN/IS で連続して縛られた列 + 次の1列だけ範囲。途中が空くとそれ以降は使えない（ANALYZE で重複が多いと分かれば skip-scan の例外）。
4. 候補比較: 推定行数×1行あたりコストで最小のプランを選ぶ（推定は統計依存）。
5. 実行: 索引 B-tree を根から降下（D_idx ページ）→ 範囲を葉方向に順送り → 各エントリについて、必要な列が索引に無ければ rowid で表 B-tree を降下（≈ D_tbl−1 ページ: 根はカーソルが保持）→ 残りの条件で絞る。全件走査は表の全葉を順に読む。

## 支配的な因果の単位
- ページ取得数（ページャへの要求数 = CACHE_HIT+CACHE_MISS）。
  - 索引検索（非カバリング）: ≈ D_idx + K/E_idx + K×(D_tbl−1)
  - 索引検索（カバリング）: ≈ D_idx + K/E_idx
  - 全件走査: ≈ L_tbl + 内部ページ数

# 予測（データ: orders N=1,000,000、customer_id 一様 1..50000、status shipped90/pending9/cancelled1、email 'User{cid}@Example.com'、created_at 2024-01-01..2025-12-31 一様ランダム文字列、amount 1..10000、note 80文字）
- 構造: 行 ~150B → ~27行/葉 → L_tbl ≈ 37,000、D_tbl = 3。customer_id 索引 ~340 エントリ/葉 → ~3,000 葉、D_idx = 3。
- P1 customer_id=X（K≈20, SELECT *）: 索引 ≈ 43 ページ取得（25〜60）、走査 ≈ 37,000（30k〜50k）。時間比 ≥100倍。
- P2 N を 10^3..10^6 に変える（K≈20 固定）: 索引側は深さが1増えるたびに +K 程度の段差（対数）、走査側は N に比例（10倍ずつ）。
- P3 カバリング (customer_id, amount) で SELECT amount: ≈ 3〜4 ページ取得。
- P4 customer_id+0=X, abs(customer_id)=X: SCAN、走査と同等のページ取得。
- P5 lower(email)=... : email 索引では SCAN。lower(email) 式索引で SEARCH。クエリ側を LOWER(email) と大文字で書いても使える（予測）。
- P6 email LIKE 'User123@%': BINARY 索引では SCAN（既定の LIKE は大小無視）。case_sensitive_like=ON なら SEARCH。NOCASE 索引なら SEARCH。LIKE '%@Example.com' は常に SCAN。GLOB 'User123@*' は BINARY 索引で SEARCH。
- P7 (customer_id, created_at): cid=X AND created_at>'2025-01-01' → SEARCH (customer_id=? AND created_at>?)。created_at 条件のみ → SCAN（ANALYZE 無しで skip-scan なし）。cid=X ORDER BY created_at → TEMP B-TREE なし。逆順索引 (created_at, customer_id) では created_at>? だけで範囲を切り、索引内で cid を絞る → ページ取得 ≈ 全索引葉の半分（~1,500 以上）。
- P8 cid=X OR email=Y: 片方だけ索引 → SCAN。両方索引 → MULTI-INDEX OR。status='pending' OR status='cancelled' → IN に変換され SEARCH。
- P9 status 索引, status='shipped' SELECT *（ANALYZE 無し）: 索引を選ぶ。ページ取得 ≈ 1.8M（走査の約50倍）、時間は強制走査の 2〜10 倍遅い。ANALYZE 後: shipped も cancelled も SCAN に切り替わる（stat1 は平均しか持たない）。部分索引 WHERE status='cancelled' なら ANALYZE 後も cancelled は SEARCH。
- P10 ORDER BY created_at DESC LIMIT 10: 索引あり → ソートなし、≈ 25 ページ取得。索引なし → SCAN + TEMP B-TREE（SORT=1）、≈ 37k。
- P11 customer_id='123'（文字列）→ SEARCH、結果は =123 と同じ。CAST(customer_id AS TEXT)='123' → SCAN。
- P12 email='x' COLLATE NOCASE（BINARY 索引）→ SCAN。
- P13 !=, NOT IN, IS NOT NULL → SCAN（索引で範囲を切れない）。
- P14 追加索引 0/1/3/5 本で 20万行挿入: 時間 ≈ 1 + c×k（c ≈ 0.5〜1）。
- P15 created_at 範囲で割合 f を取る SELECT *: ページ取得 ≈ 2fN。走査 37k を超えるのは f ≳ 2%。時間の逆転点は f ≈ 5〜20%。ANALYZE 無し・STAT4 無しでは f によらず索引を選ぶ。

# 書き換えの意味保存（差分テスト予定）
- R1 date(created_at)='2025-03-01' → created_at >= '2025-03-01' AND created_at < '2025-03-02': 正規形 'YYYY-MM-DD HH:MM:SS' のみなら一致。タイムゾーン付き、ユリウス日数値、'T' 区切り、ゼロ埋めなし、NULL で不一致が出る（予測: TZ 付き・数値で反例あり）。
- R2 lower(email)='x'（x 小文字） ↔ email='x' COLLATE NOCASE: ASCII のみの環境では一致（予測）。x に大文字を含むと不一致。
- R3 LIKE 'abc%' → GLOB 'abc*' / 範囲: 大文字小文字で反例あり（意味が変わる）。NOCASE 索引 + LIKE なら意味不変。
- R4 OR → UNION 書き換え: 行重複の扱いで反例あり（推奨しない）。
- R5 customer_id+0=X → customer_id=X: 整数列なら一致。TEXT 値 '00123' 等が混じると不一致の可能性。

# 操作モデル v2（改訂1回目, P9 の衝突を受けて）
- 衝突: P9 shipped の索引経路のページ取得数が予測 1.8M に対し実測 213,453（桁違い）。時間も予測 2〜10倍遅い → 実測 1.2倍。pending(9%) は索引の方が速い。
- 原因（一次資料確認: sqlite3BtreeTableMoveto, L78914）: 表カーソルは「要求 rowid = 直前の rowid + 1」のときだけ降下せず Next で進む。それ以外は根から降下（根はカーソル保持なので D_tbl−1 ページ）。索引の同一キー内は rowid 昇順なので、該当行が密集していると隣接が多い。
- 改訂した単位: 非カバリング時の表アクセス = 2 × (直前+1 でない rowid の数) + (隣接だが葉を跨ぐ数)。
- 検証（実データの隣接数から計算, scripts/p9_adjacency.py）: shipped 予測 213,377 / 実測 213,453、pending 164,268 / 164,268、cancelled 20,134 / 20,139。→ 解消。

# 追加予測（選択性格子 v_sel, 値の種類数 d=2,3,4,5,10,20,100 のランダム一様列, 実行前に固定）
- ANALYZE 前: すべて SEARCH（既定推定 10 行）。
- ANALYZE 後: g2 だけ SCAN に切り替わり、g3 以上は SEARCH（status=3値で切り替わらなかったため）。
- 時間（SELECT *）: 索引経路が強制走査より遅いのは d ≤ 5（該当 ≥20%）、速いのは d ≥ 10（≤10%）。
- ページ取得 ≈ 2 × K × (1 − 1/d) + 索引葉。

# 操作モデル v3（改訂2回目＝上限, 選択性格子の衝突を受けて）
- 衝突: ANALYZE 後 g2(50%) も SEARCH のまま（予測は SCAN）。
- 原因（一次資料確認: sqlite3.c L172742-172760 whereLoopAddBtree の TUNING コメント）: 全件走査コスト = 3.0×N（STAT4 有効かつ統計ありなら 2.75×N）。STAT4 無しでは 2値半々の列でも索引を使うよう意図的に設計。非カバリング索引のコスト ≈ nOut×(1+α) + nOut×3（L172147-172162）。→ 索引 < 走査 となるのは概ね nOut < 0.75N。
- 改訂: 判断段階4「候補比較」に「走査は 3 倍のペナルティ。stat1 の平均（N/d）が 0.75N を超えない限り等号では索引を選ぶ」を追加。
- 追加予測（実行前）: 値が 1 種類しかない列 g1 は ANALYZE 後 SCAN、ANALYZE 前は SEARCH。2 種類の g2 は ANALYZE 後も SEARCH。
- P15 予測（実行前）: created_at の範囲で割合 f を変えても（ANALYZE 有無によらず）常に SEARCH。時間は f≈20〜25% で強制走査と逆転。

# 未解消の不一致（改訂上限到達後）と成立範囲の制約
- P15: created_at（rowid と無相関）の範囲で、時間の逆転点が予測 20〜25% に対し実測 2〜3%（既定キャッシュ）。
  - ページ取得数はモデル v2 どおり（f=10%: 予測 ≈ 2×100,000 + 索引葉 ≈ 200,500 / 実測 200,691）。
  - 冷えた状態のファイル読み込み（page_miss）が表+索引のページ数(約4.4万)を超える（f=10% で 101,322）→ 既定キャッシュ(2000KiB)からの追い出しと再読み込みが起きている（実物観測）。
  - 介入: cache_size=-400000 で page_miss は 35,653 に減り、逆転点は 5〜10% に移動（実物観測）。
  - それでも、ほぼ同じページ取得数の等号 g10（rowid 昇順アクセス, 55ms）と範囲 f=10%（ランダム順, 144ms）に 2.6 倍差が残る。原因は未確認（CPU キャッシュ等の推測は書かない）。
  - 成果物での制約: 「ページ取得数」は作業量の予測単位として使ってよい。時間の逆転点は「この環境・このデータでの観測値」として示し、一般的な閾値として書かない。アクセス順（rowid 昇順か無作為か）とキャッシュサイズで逆転点が変わることは観測事実として書いてよい。残差の機構は書かない。
- P9 の時間予測（2〜10倍遅い）→ 実測 1.2 倍。v2 で隣接（rowid+1）の効果として説明済み（ページ取得数で一致）。
- 時間計測は OS ファイルキャッシュが温まった状態のみ。冷えたストレージでのランダム読み込みは未測定 → 書かない。
- 自動コミット（BEGIN なし）では1文あたり約 33〜50µs の固定費（ロック取得等）を観測。計時は読み取りトランザクション内で行った。

# 追加予測（部分索引・skip-scan・書き込みコスト, 実行前に固定）
- 部分索引 idx_pending_ts ON orders(created_at) WHERE status='pending' のみの DB:
  - status='pending' ORDER BY created_at LIMIT 20 → 部分索引を走査しソートなし（ページ取得 ≈ 3 + 20×2）。
  - status=?（'pending' を束縛）→ 部分索引は使えず SCAN + TEMP B-TREE。
  - status='shipped' → SCAN。
  - status='pending' AND created_at>='2025-12-01' → SEARCH 部分索引 (created_at>?)。
  - サイズ: 部分索引は (status, created_at) 全体索引の約 9%（行数比）程度のページ数。
- skip-scan: (status, created_at) 索引、WHERE created_at>='2025-12-31' → ANALYZE 前 SCAN、ANALYZE 後 SEARCH (ANY(status) AND created_at>?)。ページ取得はおよそ 3 値×降下 + 該当行×2 で数千、走査(37k)より少ない。
- 書き込み: 20万行挿入で 追加索引 0/1/3/5 本 → 時間 ≈ 1 + c×k, c ≈ 0.5〜1。
