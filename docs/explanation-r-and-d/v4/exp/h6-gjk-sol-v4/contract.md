# マクロ理解契約
対象: 2D凸多角形のSATとGJKによる閉集合交差（接触を含む）。
入口アンカー: 依頼文のアルゴリズム名と問い。既存コードなし。
用語水準: 凸多角形、射影、SAT、Minkowski差、support、simplex、Voronoi領域。
到達構造: S（差集合とsupport）、B（探索方向・縮約・終了）、F（安全実装と選択）。
主問: なぜSATの候補軸列挙をGJKは少数の適応問い合わせで置換できるか。その条件・費用・限界は何か。
必須: 各辺法線の十分性、support極値の符号、線分/三角形Voronoi更新、接触/共線/重複/停止、実行実測、具体例、使い分け、単一HTML。
非対象: EPA詳細・3D・非凸分解・連続衝突。
単位と降り口:
1 幾何の変換: 図で原点包含と交差が同値、少数は典型であって定数時間保証でないと理解。
2 SATとsupport: 候補軸と適応軸の違い、supportの費用を区別。
3 simplex更新: 全頂点/全辺の最近点によるVoronoi分類で安全な更新を再現。
4 実装境界: 3値結果、strict separation、tolerance、不進行のfallbackを選べる。
5 実測・選択: 自作実装の演算数、独立oracleと差分結果、適用範囲で判断。
出力: index.html、指定cwd内。すべての一時物もcwd内。
検証: Node自作GJK vs SAT vs 全頂点差凸包oracle。一次ソースBox2Dを取得可能なら参照。DOM check指定スクリプト。隔離監査2種。初稿F=0直後snapshot。
