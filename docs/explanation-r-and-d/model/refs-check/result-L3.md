# 文献についての主張（L3）照合結果

判定は、提示された主張を原文のまま照合したもの。二次資料だけの項目は、原典を取得できなかったため「未確認」とした。

11. Riester, Brunetti & De Kuthy (2018)「Annotation guidelines for Questions under Discussion and information structure」: 書かれた（または書き起こされた）文章の各発話について、明示されていない問い（implicit QUD）を再構成する手順と制約を定めている。制約には、問いと答えの対応（Q-A-Congruence）、問いは既に与えられた（given）か際立った内容だけで作れなければならないこと（Q-Givenness）、答えの中の既出の内容はできるだけ問いに含めること（Maximize-Q-Anaphoricity）がある。

- **判定:** 合う
- **確かめた水準:** 本文
- **根拠:** [著者の最終改稿原稿、2017年12月11日版](https://www.ims.uni-stuttgart.de/documents/team/arndt/doc/QUDguidelines-revision-11Dec2017.pdf)、§3、原稿 pp. 12–15。Q-A-Congruence は “QUDs must be answerable by the assertion(s) that they immediately dominate.”、Maximize-Q-Anaphoricity は “Implicit QUDs should contain as much given material as possible.”、Q-Givenness は “Implicit QUDs can only consist of given (or, at least, highly salient) material.” と定義される。答えに含まれる既出内容についても “all material from the previous discourse which also appears in the answer” を現在の問いに組み込むと説明している。
- **留保:** 対象は特に assertion（主張）に対する問いであり、Q-Givenness には並行構造と談話の冒頭という例外も明記されている（原稿 pp. 17–18）。

12. van Dijk と Kintsch の巨視構造（macrostructure）の理論（Kintsch & van Dijk 1978、van Dijk 1980）: 文章の要点を作る規則（macrorules）の 1 つに削除（deletion）がある。後に続く命題を解釈するための条件になっていない命題は、削除してよい。

- **判定:** 一部合わない
- **確かめた水準:** 本文
- **根拠:** [Kintsch & van Dijk (1978)](https://www.cl.cam.ac.uk/teaching/1617/R216/Towards.pdf)、p. 366 は “Each proposition that is neither a direct nor an indirect interpretation condition of a subsequent proposition may be deleted.” と述べ、主張と合う。
- **合わない部分:** [van Dijk (1980), *Macrostructures*](https://discourses.org/wp-content/uploads/2022/06/Teun-A.-van-Dijk-1980-Macrostructures.-An-Interdisciplinary-Study-Of-Global-Structures-In-Discourse-Interaction-And-Cognition.pdf)、§2.4.1、pp. 46–47 の deletion には、後続命題の解釈条件でないことだけでなく、より包括的な事実との関係に関する条件もある。“It deletes all those propositions of the text base which are not relevant for the interpretation of other propositions of the discourse and which do not denote facts which may be subsumed as normal properties of a more global fact which is denoted [b]y a macroproposition of the discourse.” したがって、主張の条件だけで 1980 年の定式化まで尽くしたことにはならない。引用中の “[b]y” は原稿 PDF の明らかな脱字 “y” を示したもの。
- **留保:** 両文献とも削除は巨視構造を導く操作であり、記憶からの消去と同一ではない。

13. Halford, Wilson & Phillips (1998)「Processing capacity defined by relational complexity」: 処理の負荷は、1 つの関係の中で同時に結びつけなければならない変数（次元）の数（relational complexity）で決まる。成人が同時に処理できるのは 4 変数の関係（quaternary relation）までとされる。負荷は、まとめ上げ（chunking）と分割（segmentation）で下げられる。

- **判定:** 合う
- **確かめた水準:** 本文
- **根拠:** [Halford, Wilson & Phillips (1998)](https://www.cmu.edu/dietrich/psychology/memorylab/publications/98_jra_cl_mcl_lmr.pdf)、§2、p. 806: “the more interacting variables to be processed in parallel, the higher the demand.” §3、p. 809: “approximately four dimensions can be processed in parallel and that humans should be limited to processing quaternary relations in parallel.” 要旨、p. 803: “More complex concepts are processed by ‘segmentation’ or ‘conceptual chunking.’”
- **留保:** 4 変数は厳密な絶対上限ではなく、原著者のいう “soft limit” である。chunking では一部の関係情報にアクセスできなくなる代償があり、segmentation では部分を逐次処理する。

14. Hegarty & Just (1993)「Constructing mental models of machines from text and diagrams」: 文章と図を一緒に読むとき、読者は文や節を読んだ後に、そこで述べられた部品を図の中で確かめに行く。図の見方は、文章に導かれている。

- **判定:** 未確認
- **確かめた水準:** 二次
- **根拠:** 取得できた二次文献 [Jian & Wu, *Conveying Spatial and Kinematic Representations in Text Reading via Words and Pictures*](https://www.epc.ntnu.edu.tw/File/Archive/8A-EC-56-78-D5-52-28-51-78-08-27-8D-E0-F7-BF-B5.pdf)、節 “Kinematic Representations in Mechanical Operations” は、当該論文について “most readers first read the text increments describing the pulley system’s operation” とし、“They then looked at the diagram to integrate text and diagram information.” と紹介している。ただしこれは原著の本文・要旨ではない。文や節の後にその部品を図で確かめるという主張全体を、原著で直接照合できていない。
- **試した検索語と取得先:** `Hegarty Just 1993 constructing mental models machines text diagrams eye movements pdf`、`"Hegarty" "Just" "1993" "constructing mental models" filetype:pdf`。curl で [出版社ページ](https://www.sciencedirect.com/science/article/pii/S0749596X83710363) と [出版社 API](https://api.elsevier.com/content/article/pii/S0749596X83710363?httpAccept=text%2Fxml) を取得しようとしたが、論文本文・要旨は得られなかった。[Semantic Scholar API](https://api.semanticscholar.org/graph/v1/paper/DOI:10.1006/jmla.1993.1036?fields=title,abstract,openAccessPdf) でも要旨は非提供だった。検索結果には著者要旨が表示されたが、取得した原典としては扱っていない。

15. Schneider, Beege, Nebel & Rey (2018)「A meta-analysis of how signaling affects learning with media」: 図や文章の中で注目すべき所を合図する（signaling）と、保持と転移の成績が上がる。

- **判定:** 未確認
- **確かめた水準:** 二次
- **根拠:** 取得できた二次文献 [Technical University of Munich, *Gestaltung von Lernmaterial*](https://www.clearinghouse.edu.tum.de/wp-content/uploads/2018/12/CHU_KR-22_-Schneider_2017_Lernmaterial_Hervorhebungen.pdf)、p. 2 は “Hervorhebungen in Lernmaterialien positiv auf die Wiedergabe (g=0.53, mittlerer Effekt) und den Transfer von Wissen auswirken (g=0.33, kleiner Effekt)” と紹介する。しかし、これは原著の本文・要旨ではなく、原著による直接の裏づけは確認できていない。
- **試した検索語と取得先:** `"A meta-analysis of how signaling affects learning with media" Schneider Beege 2018`、`Schneider Beege Nebel Rey 2018 signaling meta analysis retention transfer pdf`。curl で [出版社ページ](https://www.sciencedirect.com/science/article/abs/pii/S1747938X17300581)、[出版社 API](https://api.elsevier.com/content/article/pii/S1747938X17300581?httpAccept=text%2Fxml)、[ResearchGate の論文ページ](https://www.researchgate.net/publication/321270303_A_meta-analysis_of_how_signaling_affects_learning_with_media) を取得しようとしたが、論文本文・要旨は得られなかった。[Semantic Scholar API](https://api.semanticscholar.org/graph/v1/paper/DOI:10.1016/j.edurev.2017.11.001?fields=title,abstract,openAccessPdf) も要旨を非提供とした。検索結果には著者要旨が表示されたが、取得した原典としては扱っていない。

16. Chandler & Sweller (1991)「Cognitive load theory and the format of instruction」: 図だけで意味が完結している場合に、同じ内容の説明文を併せて示すと、図だけの場合より成績が下がった（redundancy effect）。

- **判定:** 合う
- **確かめた水準:** 本文
- **根拠:** [Chandler & Sweller (1991)、大学リポジトリ収録 PDF](https://ndownloader.figshare.com/files/50549310)、Experiment 4、pp. 313–317。図のみ、図と別置きの説明文、図と一体化した説明文の3群を比較している。結果は “The diagram-only group scored significantly higher than the other two groups on the first test problem … and on the second test problem”。Experiment 5、pp. 317–321 でも “the diagram-only group scored significantly higher than the other two groups on the first five test problems” と報告している。
- **留保:** どの問題でも有意差が出たわけではない。Experiment 4 の第3問、Experiment 5 の第6問では有意差がなかった。また Experiment 4 の別置き文章群は文章と図を対応づけるよう明示的に指示された。

17. Trabasso & van den Broek (1985)「Causal thinking and the representation of narrative events」: 物語の出来事を因果の網として表すと、因果の鎖の上にある出来事と、因果のつながりの数が多い出来事ほど、よく再生され、重要と判定された。鎖から外れた行き止まり（dead-end）の出来事は再生されにくかった。

- **判定:** 一部合わない
- **確かめた水準:** 本文
- **根拠:** [Trabasso & van den Broek (1985)](https://cs.uky.edu/~sgware/reading/papers/trabassovandenbroek1985causal.pdf)、p. 619、Table 2 と本文。著者らは因果の鎖上の出来事が “recalled more often than dead-end events in both immediate and delayed recall” され、また “they were rated as more important” と述べている。
- **合わない部分:** 接続数と再生は、主張の「つながりの数が多い出来事ほど、よく再生」という単調な関係ではない。原著 p. 619 は全体的な増加傾向を述べた直後に “The exceptions are those events with one connection which tend to be recalled or summarized with higher probabilities than those with two or even three connections.” と明記する。一方、重要度評定については “there is a monotonic relationship between the number of connections and importance ratings” と述べる。Table 3（p. 620）でも、鎖上の即時再生率は接続1本で .62、2本で .58、3本で .61 である。
- **留保:** dead-end は単に矢印が外へ出ない終端だけではなく、原因を欠くか、最終出来事へ到達しない出来事を指す（p. 618）。

