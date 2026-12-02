/* clear-explanation の器（目次自動生成 ＆ 現在地追従 Scrollspy）— 題材非依存・ゼロ依存 */
(() => {
  const main = document.querySelector("main.ce-main");
  const tocNav = document.querySelector("nav.ce-toc");
  if (!main || !tocNav) return;

  const headings = [...main.querySelectorAll("h2, h3")].filter((h) => !h.closest("details"));
  const h2Count = headings.filter((h) => h.tagName === "H2").length;

  // 短い単一画面解説（h2 が 2 未満）では空の目次を出さず静かに隠す
  if (h2Count < 2) {
    tocNav.style.display = "none";
    const bar = document.querySelector(".ce-mobile-bar");
    if (bar) bar.style.display = "none";
    return;
  }

  // ID が未付与の見出しへ安定 ID を自動補完
  headings.forEach((h, i) => {
    if (!h.id) {
      const sec = h.closest("section[id], footer[id]");
      if (sec && h.tagName === "H2" && !sec.dataset.ceHeadingLinked) {
        sec.dataset.ceHeadingLinked = "1";
        h.dataset.ceTargetId = sec.id;
      } else {
        h.id = "ce-sec-" + (i + 1);
      }
    }
  });

  // 目次リストを自動構築（中身側が目次を手書きする必要なし）
  const list = tocNav.querySelector("ol") || tocNav.appendChild(document.createElement("ol"));
  list.innerHTML = "";
  const items = [];
  const includeH3 = headings.length <= 18;
  for (const h of headings) {
    if (h.tagName === "H3" && !includeH3) continue;
    const targetId = h.dataset.ceTargetId || h.id;
    const li = document.createElement("li");
    if (h.tagName === "H3") li.className = "ce-toc-h3";
    const a = document.createElement("a");
    a.href = "#" + targetId;
    a.textContent = (h.textContent || "").trim();
    li.appendChild(a);
    list.appendChild(li);
    items.push({ heading: h, link: a, text: a.textContent });
  }

  // 狭幅用上部現在地バーの開閉
  const mobileBar = document.querySelector(".ce-mobile-bar");
  const mobileNow = mobileBar ? mobileBar.querySelector(".ce-now") : null;
  const mobileBtn = mobileBar ? mobileBar.querySelector("button") : null;
  if (mobileBtn) {
    mobileBtn.addEventListener("click", () => {
      const open = tocNav.classList.toggle("is-open");
      mobileBtn.setAttribute("aria-expanded", String(open));
      mobileBtn.textContent = open ? "目次を閉じる" : "目次";
    });
    list.addEventListener("click", (ev) => {
      if (ev.target && ev.target.tagName === "A") {
        tocNav.classList.remove("is-open");
        mobileBtn.setAttribute("aria-expanded", "false");
        mobileBtn.textContent = "目次";
      }
    });
  }

  const setActive = (idx) => {
    items.forEach((it, i) => it.link.classList.toggle("is-active", i === idx));
    if (mobileNow && items[idx]) mobileNow.textContent = items[idx].text;
  };
  if (items.length) setActive(0);

  const updateByScroll = () => {
    const threshold = 110;
    let current = 0;
    for (let i = 0; i < items.length; i++) {
      const top = items[i].heading.getBoundingClientRect().top;
      if (top <= threshold) current = i;
      else break;
    }
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 24) {
      current = items.length - 1;
    }
    setActive(current);
  };

  let ticking = false;
  window.addEventListener("scroll", () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      updateByScroll();
      ticking = false;
    });
  }, { passive: true });
})();
