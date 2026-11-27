#!/usr/bin/env node
// 決定論的 DOM 幾何・記号チャネル検査 ＆ 情報遮断監査パケット抽出スクリプト（clear-explainer v4）
// Headless Chrome（または Edge）にゼロ依存の CDP で接続し、
// VLM の画像採点に頼らず、DOM 幾何・計算済みスタイル・SVG 実幾何・MathML Core 構文から
// ハード破綻（F）、診断警告（W）、要素棚卸し（INVENTORY）、免除・未判定（EXEMPTIONS & UNVERIFIED）を出力する。
// さらに情報遮断監査（S1/S2/S3）用の構造パケット（--dump-audit）を生成する。
//
// 使い方:
//   node check-visual.mjs <HTMLファイルまたはURL> [オプション]
//
// オプション:
//   --out <dir>            report.txt / report.json の保存先
//   --width <w,w,...>      検査する画面幅（px）。既定: 1280,768,390
//   --height <h>           画面の高さ（px）。既定: 900
//   --wait <ms>            読込後の追加待機時間（ms）。既定: 300
//   --state <name>=<js>    操作後状態を追加検査（複数可）
//   --neutral              属性非依存の共通中立検査のみを合否対象にする
//   --dump-audit <file>    情報遮断 記号論・認知適合監査パケット（S1/S2/S3）を保存
//   --dump-packet <file>   後方互換の文書出現順パケットを保存
//   --dump-l1 <file>       後方互換の L0/L1 テキストを保存
//   --shots                各幅の先頭画面 PNG を --out 先へ保存（任意）
//   --chrome <path>        ブラウザ実行ファイルパス
//   --browser-arg <arg>    ブラウザ追加引数（複数可）
//
// 終了コード: 0 = F 0件 / 1 = F 1件以上 / 2 = 実行不能

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

function parseArgs(argv) {
  const opt = {
    widths: [1280, 768, 390],
    height: 900,
    wait: 300,
    states: [],
    out: null,
    neutral: false,
    dumpAudit: null,
    dumpL1: null,
    dumpPacket: null,
    shots: false,
    chrome: null,
    browserArgs: [],
    positional: [],
  };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    let val = null;
    if (a.startsWith("--") && a.includes("=")) {
      val = a.slice(a.indexOf("=") + 1);
      a = a.slice(0, a.indexOf("="));
    }
    const next = () => (val !== null ? val : argv[++i]);
    switch (a) {
      case "--out": opt.out = next(); break;
      case "--width": opt.widths = next().split(",").map((s) => Number.parseInt(s, 10)); break;
      case "--height": opt.height = Number.parseInt(next(), 10); break;
      case "--wait": opt.wait = Number.parseInt(next(), 10); break;
      case "--neutral": opt.neutral = true; break;
      case "--dump-audit": opt.dumpAudit = next(); break;
      case "--dump-l1": opt.dumpL1 = next(); break;
      case "--dump-packet": opt.dumpPacket = next(); break;
      case "--shots": opt.shots = true; break;
      case "--chrome": opt.chrome = next(); break;
      case "--browser-arg": opt.browserArgs.push(next()); break;
      case "--state": {
        const s = next();
        const eq = s.indexOf("=");
        if (eq <= 0) throw new Error(`--state は name=js の形式で指定: ${s}`);
        opt.states.push({ name: s.slice(0, eq), js: s.slice(eq + 1) });
        break;
      }
      default:
        if (a.startsWith("--")) throw new Error(`不明なオプション: ${a}`);
        opt.positional.push(argv[i]);
    }
  }
  if (opt.positional.length !== 1) throw new Error("使い方: node check-visual.mjs <HTMLファイルまたはURL> [オプション]");
  if (opt.widths.some((w) => !Number.isFinite(w) || w <= 0)) throw new Error("--width は正の整数リストで指定");
  return opt;
}

function findBrowser(explicit) {
  if (explicit) return existsSync(explicit) ? explicit : null;
  if (process.env.CHROME_PATH) return existsSync(process.env.CHROME_PATH) ? process.env.CHROME_PATH : null;
  const fixed = process.platform === "win32"
    ? [
        join(process.env["PROGRAMFILES"] ?? "C:\\Program Files", "Google\\Chrome\\Application\\chrome.exe"),
        join(process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", "Google\\Chrome\\Application\\chrome.exe"),
        join(process.env["LOCALAPPDATA"] ?? "", "Google\\Chrome\\Application\\chrome.exe"),
        join(process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", "Microsoft\\Edge\\Application\\msedge.exe"),
        join(process.env["PROGRAMFILES"] ?? "C:\\Program Files", "Microsoft\\Edge\\Application\\msedge.exe"),
      ]
    : process.platform === "darwin"
      ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
      : [];
  for (const p of fixed) if (p && existsSync(p)) return p;
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    for (const n of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"]) {
      const p = join(dir, n);
      if (existsSync(p)) return p;
    }
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Set();
  }
  open() {
    return new Promise((res, rej) => {
      this.ws.onopen = () => res();
      this.ws.onerror = () => rej(new Error("DevTools に接続できない"));
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id !== undefined) {
          const p = this.pending.get(msg.id);
          if (!p) return;
          this.pending.delete(msg.id);
          if (msg.error) p.rej(new Error(msg.error.message));
          else p.res(msg.result);
        } else {
          for (const fn of this.listeners) fn(msg);
        }
      };
    });
  }
  send(method, params = {}, sessionId = undefined) {
    const id = ++this.nextId;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify(payload));
    });
  }
  waitFor(pred, timeoutMs = 20000) {
    return new Promise((res, rej) => {
      const timer = setTimeout(() => { this.listeners.delete(fn); rej(new Error("待機タイムアウト")); }, timeoutMs);
      const fn = (msg) => {
        if (pred(msg)) { clearTimeout(timer); this.listeners.delete(fn); res(msg); }
      };
      this.listeners.add(fn);
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

async function shutdown(proc, userDir, cdp) {
  try { cdp?.close(); } catch {}
  try { proc?.kill(); } catch {}
  await sleep(150);
  try { if (userDir) rmSync(userDir, { recursive: true, force: true }); } catch {}
}

async function launch(browser, extraArgs) {
  const userDir = mkdtempSync(join(tmpdir(), "clear-explainer-cv4-"));
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    "--disable-gpu",
    "--disable-extensions",
    "--disable-background-networking",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${userDir}`,
    ...extraArgs,
    "about:blank",
  ];
  const proc = spawn(browser, args, { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  let exited = false;
  proc.stderr.on("data", (d) => { stderr += d.toString(); });
  proc.on("exit", () => { exited = true; });

  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const m = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) return { proc, userDir, url: m[1] };
    if (exited) break;
    await sleep(100);
  }
  await shutdown(proc, userDir, null);
  throw new Error(`ブラウザを起動できない: ${stderr.trim().split("\n").slice(-3).join(" / ")}`);
}

const FREEZE_ANIM_JS = `(() => {
  if (!document.getElementById("__cv_freeze")) {
    const st = document.createElement("style");
    st.id = "__cv_freeze";
    st.textContent = "*, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }";
    (document.head || document.documentElement).appendChild(st);
  }
  return true;
})()`;

// 情報遮断 記号論・認知適合監査パケット抽出（S1/S2/S3 用）
const DUMP_AUDIT_JS = `(() => {
  const isHidden = (el) => {
    if (!el || el.nodeType !== 1) return true;
    if (el.closest(".sr-only, .visually-hidden, .katex-mathml, script, style, noscript")) return true;
    let cur = el;
    while (cur && cur !== document.documentElement) {
      if (cur.tagName === "DETAILS" && !cur.open && !el.closest("summary")) return true;
      const cs = getComputedStyle(cur);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return true;
      cur = cur.parentElement;
    }
    const r = el.getBoundingClientRect();
    return r.width < 0.5 || r.height < 0.5;
  };
  const nameOf = (el) => el.tagName.toLowerCase()
    + (el.id ? "#" + el.id : "")
    + (el.classList && el.classList.length ? "." + [...el.classList].slice(0, 2).join(".") : "");
  const parseRgba = (str) => {
    if (!str || str === "none" || str === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
    const m = str.match(/rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:\\s*[,\\/]\\s*([\\d.]+%?))?\\s*\\)/i);
    if (!m) return null;
    let a = 1;
    if (m[4] !== undefined) a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: Math.round(parseFloat(m[1])), g: Math.round(parseFloat(m[2])), b: Math.round(parseFloat(m[3])), a };
  };
  const rgbHex = (c) => (!c || c.a < 0.05) ? "none"
    : "#" + [c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("");
  const relLum = (c) => {
    const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const contrastWhite = (c) => (1.05) / (relLum(c) + 0.05);

  const root = document.querySelector("main") || document.body;
  const h1El = document.querySelector("h1");
  const h1Text = h1El ? (h1El.textContent || "").trim().replace(/\\s+/g, " ") : "";

  // 1. 冒頭画面（First-Fold y < 950）と最初の図前文字数
  const firstFoldItems = [];
  for (const el of document.body.querySelectorAll("h1, h2, p, li, .card, .tag, .badge, .pill, .eyebrow, .section-label, .env, .summary, .answer, .box, aside")) {
    if (isHidden(el) || el.closest("nav, svg, pre, table, details")) continue;
    const r = el.getBoundingClientRect();
    if (r.top + scrollY < 950) {
      if (el.querySelector("p, li, .card, .tag, .badge, .pill")) continue;
      const cs = getComputedStyle(el);
      const t = (el.textContent || "").trim().replace(/\\s+/g, " ");
      if (t) {
        const isPill = parseFloat(cs.borderRadius) >= 12 && r.height <= 42;
        const bg = rgbHex(parseRgba(cs.backgroundColor));
        const bd = rgbHex(parseRgba(cs.borderLeftColor));
        firstFoldItems.push({
          tag: nameOf(el),
          y: Math.round(r.top + scrollY),
          w: Math.round(r.width),
          h: Math.round(r.height),
          style: (isPill ? "pill " : "") + "bg=" + bg + " bd=" + bd,
          text: t.slice(0, 260),
        });
      }
    }
  }

  const firstVisual = [...root.querySelectorAll("figure, svg, canvas, .demo, [data-interactive]")]
    .find((el) => !isHidden(el) && !el.closest("nav, details"));
  let charsBeforeFirstVisual = 0;
  let parasBeforeFirstVisual = 0;
  if (firstVisual) {
    for (const p of root.querySelectorAll("p, li")) {
      if (isHidden(p) || p.closest("nav, details, figure, svg, pre, table")) continue;
      if ((p.compareDocumentPosition(firstVisual) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) {
        const txt = (p.textContent || "").trim();
        if (txt) { charsBeforeFirstVisual += txt.length; parasBeforeFirstVisual++; }
      }
    }
  } else {
    for (const p of root.querySelectorAll("p, li")) {
      if (isHidden(p) || p.closest("nav, details, pre, table")) continue;
      const txt = (p.textContent || "").trim();
      if (txt) { charsBeforeFirstVisual += txt.length; parasBeforeFirstVisual++; }
    }
  }

  // 2. 視覚チャネル一覧（Moody S1 用）
  const mathCount = document.querySelectorAll("math, .katex, mjx-container").length;
  const nonMathFormulaCount = [...document.querySelectorAll(".formula, [data-formula]")]
    .filter((el) => !el.querySelector("math, .katex, mjx-container")).length;
  const inlineCodeCount = [...root.querySelectorAll("code")].filter((c) => !c.closest("pre") && !isHidden(c)).length;
  const preCount = [...root.querySelectorAll("pre")].filter((p) => !isHidden(p)).length;

  const salienceBoxes = [];
  for (const el of root.querySelectorAll("aside, .warning, .warn, .note, .callout, .box, .answer, .tag, .badge, .pill, .eyebrow, .section-label, .env")) {
    if (isHidden(el) || el.closest("nav, svg, details")) continue;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const bg = rgbHex(parseRgba(cs.backgroundColor));
    const bl = rgbHex(parseRgba(cs.borderLeftColor));
    const blw = Math.round(parseFloat(cs.borderLeftWidth) || 0);
    const txt = (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 180);
    if (!txt) continue;
    salienceBoxes.push({
      el: nameOf(el),
      y: Math.round(r.top + scrollY),
      area: Math.round(r.width * r.height),
      bg,
      borderLeft: bl + "(" + blw + "px)",
      text: txt,
    });
  }

  // 3. 単位（section / h2 区切り）ごとの実測面積比（S3 用）
  const unitAreas = [];
  const topSections = [...root.children].filter((c) => c.tagName === "SECTION" && !isHidden(c));
  const areaOf = (els) => {
    let sum = 0;
    for (const e of els) {
      if (isHidden(e) || e.closest("details")) continue;
      const r = e.getBoundingClientRect();
      sum += r.width * r.height;
    }
    return Math.round(sum);
  };
  if (topSections.length >= 2) {
    for (const sec of topSections) {
      const hd = sec.querySelector("h1, h2");
      const title = hd ? (hd.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 60) : nameOf(sec);
      const proseA = areaOf([...sec.querySelectorAll("p, ul, ol")].filter((e) => !e.closest("figure, table, nav, .demo, [data-interactive]")));
      const visualA = areaOf([...sec.querySelectorAll("svg, canvas")].filter((e) => !e.closest("nav")));
      const ctrlA = areaOf([...sec.querySelectorAll("input, select, button, .controls")].filter((e) => !e.closest("nav")));
      const tableA = areaOf([...sec.querySelectorAll("table")]);
      const controls = sec.querySelectorAll("input, select, button").length;
      const total = Math.max(1, proseA + visualA + tableA);
      unitAreas.push({
        unit: title,
        prosePx2: proseA,
        visualPx2: visualA,
        controlPx2: ctrlA,
        tablePx2: tableA,
        visualSharePct: Math.round((visualA / total) * 100),
        controls,
      });
    }
  } else {
    const proseA = areaOf([...root.querySelectorAll("p, ul, ol")].filter((e) => !e.closest("figure, table, nav, .demo")));
    const visualA = areaOf([...root.querySelectorAll("svg, canvas")]);
    const ctrlA = areaOf([...root.querySelectorAll("input, select, button, .controls")]);
    const tableA = areaOf([...root.querySelectorAll("table")]);
    const controls = root.querySelectorAll("input, select, button").length;
    const total = Math.max(1, proseA + visualA + tableA);
    unitAreas.push({
      unit: "(document-whole)",
      prosePx2: proseA,
      visualPx2: visualA,
      controlPx2: ctrlA,
      tablePx2: tableA,
      visualSharePct: Math.round((visualA / total) * 100),
      controls,
    });
  }

  // 4. 裸図インベントリ（S2 情報遮断：本文・figcaption・aria-label を剥離した図単体要素と、分離した figcaption）
  const bareFigures = [];
  const svgs = [...root.querySelectorAll("svg")].filter((s) => !isHidden(s) && !s.closest("nav, details"));
  for (let i = 0; i < svgs.length; i++) {
    const svg = svgs[i];
    const svgR = svg.getBoundingClientRect();
    const fig = svg.closest("figure");
    const capEl = fig ? fig.querySelector("figcaption") : null;
    const capText = capEl ? (capEl.textContent || "").trim().replace(/\\s+/g, " ") : "";
    const textEls = [...svg.querySelectorAll("text")].filter((t) => !isHidden(t) && (t.textContent || "").trim());
    const textInfos = textEls.map((t) => {
      const r = t.getBoundingClientRect();
      return { text: (t.textContent || "").trim(), cx: r.left + r.width / 2, cy: r.top + r.height / 2, r };
    });

    // 主要視覚マーク（グリッド線・巨大背景枠を除いた色×形状クラス）のラベル近接検査
    const markClasses = new Map();
    const shapes = [...svg.querySelectorAll("circle, rect, path, line, polygon")].filter((sh) => {
      if (isHidden(sh) || sh.closest("defs, marker, clipPath, mask, pattern")) return false;
      const r = sh.getBoundingClientRect();
      // SVG 全体を覆う背景枠は除外
      if (r.width >= svgR.width * 0.85 && r.height >= svgR.height * 0.85) return false;
      const cs = getComputedStyle(sh);
      const fill = parseRgba(cs.fill);
      const stroke = parseRgba(cs.stroke);
      const sw = parseFloat(cs.strokeWidth) || 1;
      // 薄い背景グリッド線を除外
      if (sh.tagName === "line" && stroke && contrastWhite(stroke) < 2.0 && sw <= 1.5) return false;
      if (sh.tagName === "rect" && fill && fill.r > 245 && fill.g > 245 && fill.b > 245 && (!stroke || contrastWhite(stroke) < 2.2)) return false;
      return (fill && fill.a > 0.05) || (stroke && stroke.a > 0.05);
    });
    for (const sh of shapes) {
      const cs = getComputedStyle(sh);
      const fillHex = rgbHex(parseRgba(cs.fill));
      const strokeHex = rgbHex(parseRgba(cs.stroke));
      const r = sh.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      // 直近または内部にテキストがあるか
      const nearText = textInfos.some((ti) => {
        const inside = ti.cx >= r.left - 8 && ti.cx <= r.right + 8 && ti.cy >= r.top - 8 && ti.cy <= r.bottom + 8;
        const dist = Math.hypot(ti.cx - cx, ti.cy - cy);
        return inside || dist <= 28;
      });
      const key = sh.tagName.toLowerCase() + "[fill=" + fillHex + ",stroke=" + strokeHex + "]";
      if (!markClasses.has(key)) markClasses.set(key, { total: 0, labeled: 0 });
      const entry = markClasses.get(key);
      entry.total++;
      if (nearText) entry.labeled++;
    }
    const unlabeledClasses = [...markClasses.entries()]
      .filter(([, v]) => v.labeled === 0)
      .map(([k, v]) => k + " x" + v.total);
    const partialClasses = [...markClasses.entries()]
      .filter(([, v]) => v.labeled > 0 && v.labeled < v.total && v.total >= 3)
      .map(([k, v]) => k + " (" + v.labeled + "/" + v.total + " labeled)");

    bareFigures.push({
      id: "SVG#" + (i + 1) + (svg.id ? "(" + svg.id + ")" : ""),
      size: Math.round(svgR.width) + "x" + Math.round(svgR.height),
      textCount: textInfos.length,
      bareTexts: textInfos.map((x) => x.text).slice(0, 60),
      unlabeledMarkClasses: unlabeledClasses.slice(0, 12),
      partialMarkClasses: partialClasses.slice(0, 8),
      separatedFigcaption: capText.slice(0, 500),
    });
  }

  // 5. 文書出現順ブロック（骨格）
  const blocks = [];
  const blockNodes = [...root.querySelectorAll("h1, h2, h3, p, ul, ol, figure, table, aside, .box, .callout, .answer, .demo, math[display='block']")];
  const seen = new Set();
  for (const el of blockNodes) {
    if (isHidden(el) || el.closest("nav, details, pre, svg")) continue;
    let anc = el.parentElement, nested = false;
    while (anc && anc !== root) { if (seen.has(anc)) { nested = true; break; } anc = anc.parentElement; }
    if (nested) continue;
    seen.add(el);
    const kind = el.tagName === "FIGURE" ? "FIGURE"
      : el.tagName === "TABLE" ? "TABLE"
      : el.tagName === "MATH" ? "MATH_BLOCK"
      : /^H[123]$/.test(el.tagName) ? el.tagName
      : (el.classList.contains("demo") || el.querySelector("input, select")) ? "INTERACTIVE"
      : (el.tagName === "ASIDE" || el.classList.contains("callout") || el.classList.contains("box") || el.classList.contains("answer")) ? "CALLOUT"
      : "PROSE";
    let text = "";
    if (kind === "FIGURE") {
      const svt = [...el.querySelectorAll("svg text")].filter((t) => !isHidden(t)).map((t) => t.textContent.trim()).filter(Boolean);
      const cap = el.querySelector("figcaption")?.textContent.trim().replace(/\\s+/g, " ") || "";
      text = "[FIG_LABELS] " + (svt.length ? svt.slice(0, 30).join(" | ") : "(no-svg-text)") + (cap ? " // [CAP] " + cap.slice(0, 260) : "");
    } else if (kind === "TABLE") {
      const rows = [...el.querySelectorAll("tr")].slice(0, 10).map((tr) => [...tr.querySelectorAll("th,td")].map((c) => c.textContent.trim().replace(/\\s+/g, " ")).join(" | "));
      text = rows.join(" / ").slice(0, 500);
    } else {
      text = (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 500);
    }
    if (text) blocks.push({ kind, text });
  }

  return {
    title: document.title,
    h1: h1Text,
    charsBeforeFirstVisual,
    parasBeforeFirstVisual,
    hasVisual: Boolean(firstVisual),
    channels: { mathCount, nonMathFormulaCount, inlineCodeCount, preCount },
    firstFoldItems: firstFoldItems.slice(0, 30),
    salienceBoxes: salienceBoxes.slice(0, 30),
    unitAreas,
    bareFigures,
    blocks: blocks.slice(0, 100),
  };
})()`;

const DUMP_L1_JS = `(() => {
  const layers = [...document.querySelectorAll('[data-layer]')];
  const l0 = layers.filter(el => /^L0$/i.test((el.getAttribute('data-layer') || '').trim()));
  const l1 = layers.filter(el => /^L1$/i.test((el.getAttribute('data-layer') || '').trim()));
  const cleanText = (el) => (el.innerText || el.textContent || '').replace(/[ \\t]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').trim();
  const h1 = document.querySelector('h1');
  if (l0.length || l1.length) {
    return { mode: 'data-layer', title: document.title, h1: h1 ? cleanText(h1) : '', l0: l0.map(cleanText).join('\\n\\n'), l1: l1.map(cleanText).join('\\n\\n') };
  }
  const root = document.querySelector('main') || document.body;
  return { mode: 'fallback-head', title: document.title, h1: h1 ? cleanText(h1) : '', l0: cleanText(root).slice(0, 1400), l1: '' };
})()`;

// ブラウザ内で実行する決定論的 DOM 幾何・記号チャネル検査本体（v4）
const INSPECT_JS = `((neutralMode) => {
  const vw = document.documentElement.clientWidth;
  const sw = document.documentElement.scrollWidth;
  const fails = [];
  const warns = [];
  const unverified = [];
  const exemptions = [];

  const addF = (code, detail, isNeutral = true) => {
    if (neutralMode && !isNeutral) return;
    fails.push({ code, detail, neutral: isNeutral });
  };
  const addW = (code, detail) => warns.push({ code, detail });
  const addU = (code, detail) => unverified.push({ code, detail });

  const nameOf = (el) => {
    if (!el || !el.tagName) return "?";
    return el.tagName.toLowerCase()
      + (el.id ? "#" + el.id : "")
      + (el.classList && el.classList.length ? "." + [...el.classList].slice(0, 2).join(".") : "");
  };

  const isInsideClosedDetails = (el) => {
    let cur = el.parentElement;
    while (cur) {
      if (cur.tagName === "DETAILS" && !cur.open) {
        if (!el.closest("summary")) return true;
      }
      cur = cur.parentElement;
    }
    return false;
  };
  const isSrOnlyOrHidden = (el) => {
    if (!el || el.nodeType !== 1) return true;
    if (el.closest(".sr-only, .visually-hidden, .katex-mathml, [aria-hidden='true'].katex-mathml")) return true;
    if (isInsideClosedDetails(el)) return true;
    let cur = el;
    while (cur && cur !== document.documentElement) {
      const cs = getComputedStyle(cur);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return true;
      if (cs.clip === "rect(0px, 0px, 0px, 0px)" || cs.clipPath === "inset(50%)") return true;
      const r = cur.getBoundingClientRect();
      if ((r.width <= 2 && r.height <= 2) && (cs.overflow === "hidden" || cs.overflow === "clip")) return true;
      cur = cur.parentElement;
    }
    const r = el.getBoundingClientRect();
    return r.width < 0.5 || r.height < 0.5;
  };

  const parseRgba = (str) => {
    if (!str || str === "none" || str === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
    const m = str.match(/rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:\\s*[,\\/]\\s*([\\d.]+%?))?\\s*\\)/i);
    if (!m) return null;
    let a = 1;
    if (m[4] !== undefined) a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: parseFloat(m[1]), g: parseFloat(m[2]), b: parseFloat(m[3]), a };
  };
  const blendOver = (fg, bg) => {
    const a = fg.a + bg.a * (1 - fg.a);
    if (a <= 0) return { r: 255, g: 255, b: 255, a: 1 };
    return {
      r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
      g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
      b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
      a,
    };
  };
  const relLum = (c) => {
    const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const contrastRatio = (c1, c2) => {
    const l1 = relLum(c1), l2 = relLum(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const resolveHtmlBg = (el) => {
    const chain = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const cs = getComputedStyle(cur);
      if (cs.mixBlendMode && cs.mixBlendMode !== "normal") return { status: "unverified", reason: "mix-blend-mode" };
      if (cs.backgroundImage && cs.backgroundImage !== "none") return { status: "unverified", reason: "background-image/gradient" };
      const bg = parseRgba(cs.backgroundColor);
      const op = parseFloat(cs.opacity);
      if (bg && bg.a > 0) chain.push({ r: bg.r, g: bg.g, b: bg.b, a: bg.a * (Number.isFinite(op) ? op : 1) });
      if (bg && bg.a >= 0.999 && op >= 0.999) break;
      cur = cur.parentElement;
    }
    let acc = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = chain.length - 1; i >= 0; i--) acc = blendOver(chain[i], acc);
    return { status: "ok", color: acc };
  };

  // --- F-0: 基本健全性 ＋ MathML Core 構文検証 ＋ Canvas 非空検証 ---
  const vpMeta = document.querySelector('meta[name="viewport"]');
  if (!vpMeta || !/width\\s*=\\s*device-width/i.test(vpMeta.getAttribute("content") || "")) {
    addF("F-0", "viewport meta（width=device-width）が欠落している", true);
  }
  const brokenAnchors = [...document.querySelectorAll('a[href^="#"]')]
    .map((a) => a.getAttribute("href").slice(1))
    .filter((id) => id && !document.getElementById(decodeURIComponent(id)));
  for (const id of new Set(brokenAnchors)) addF("F-0", "存在しないページ内リンク: #" + id, true);

  for (const img of document.querySelectorAll("img")) {
    if (img.complete && img.naturalWidth === 0) addF("F-0", "表示できない画像: " + img.getAttribute("src"), true);
  }
  const mathErrors = document.querySelectorAll(".katex-error, mjx-merror, .MathJax_Error, merror").length;
  if (mathErrors) addF("F-0", "数式組版エラー: " + mathErrors + " か所", true);

  // MathML Core サイレント破壊バリデータ（F-0）
  const mfencedCount = document.querySelectorAll("math mfenced").length;
  if (mfencedCount) addF("F-0", "MathML Core 非対応の <mfenced> を使用（括弧が消滅する）: " + mfencedCount + " か所", true);
  const mathChildRules = { mfrac: 2, msup: 2, msub: 2, mroot: 2, mover: 2, munder: 2, msubsup: 3, munderover: 3 };
  let mathArityErrs = 0;
  for (const [tag, expected] of Object.entries(mathChildRules)) {
    for (const el of document.querySelectorAll("math " + tag)) {
      if (el.children.length !== expected) {
        mathArityErrs++;
        if (mathArityErrs <= 3) addF("F-0", "MathML <" + tag + "> の子要素数違反 (" + el.children.length + " != " + expected + ", <mrow> で囲むこと)", true);
      }
    }
  }
  if (mathArityErrs > 3) addF("F-0", "MathML 子要素数違反 ほか " + (mathArityErrs - 3) + " 件", true);
  for (const m of document.querySelectorAll("math")) {
    if (isInsideClosedDetails(m)) continue;
    const cs = getComputedStyle(m);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const r = m.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) addF("F-0", "描画サイズが 0 の <math> 要素: 「" + (m.textContent || "").trim().slice(0, 20) + "」", true);
  }

  // Canvas 非空チェック ＆ UNVERIFIED 記録
  const canvases = [...document.querySelectorAll("canvas")].filter((c) => !isSrOnlyOrHidden(c));
  for (let ci = 0; ci < canvases.length; ci++) {
    const cv = canvases[ci];
    addU("canvas-opaque", "Canvas#" + (ci + 1) + " (" + nameOf(cv) + ") の内部描画文字・コントラスト・ラベル自立性は非 VLM 検査の対象外");
    try {
      const ctx = cv.getContext("2d");
      if (ctx && cv.width > 0 && cv.height > 0) {
        const d = ctx.getImageData(0, 0, Math.min(cv.width, 600), Math.min(cv.height, 400)).data;
        let r0 = d[0], g0 = d[1], b0 = d[2], a0 = d[3], diff = false;
        for (let k = 4; k < d.length; k += 16) {
          if (Math.abs(d[k] - r0) + Math.abs(d[k + 1] - g0) + Math.abs(d[k + 2] - b0) + Math.abs(d[k + 3] - a0) > 6) { diff = true; break; }
        }
        if (!diff) addF("F-0", "描画が空または単色の <canvas>: " + nameOf(cv), true);
      }
    } catch {}
  }

  const mermaidErrors = document.querySelectorAll('svg[aria-roledescription="error"]').length
    + [...document.querySelectorAll(".mermaid")].filter((el) => !el.querySelector("svg")).length;
  if (mermaidErrors) addF("F-0", "Mermaid 描画失敗: " + mermaidErrors + " か所", true);

  const figs = [...document.querySelectorAll("figure")];
  figs.forEach((f, i) => {
    if (isInsideClosedDetails(f)) return;
    const r = f.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) addF("F-0", "大きさが 0 の figure: " + (i + 1) + " 番目", true);
    const cap = f.querySelector("figcaption");
    if (!cap || !cap.textContent.trim()) addF("F-0", "figcaption の無い figure: " + (i + 1) + " 番目", true);
  });

  // --- F-1: ページ横はみ出し ＆ 可視要素の隠蔽切り捨て（X / Y） ---
  const overflowEls = [];
  if (sw > vw + 1) {
    for (const el of document.body.querySelectorAll("*")) {
      if (isSrOnlyOrHidden(el)) continue;
      const b = el.getBoundingClientRect();
      if (b.right <= vw + 1) continue;
      const p = el.parentElement;
      if (p && p !== document.body && p.getBoundingClientRect().right > vw + 1) continue;
      let q = el.parentElement, clipped = false;
      while (q && q !== document.body) {
        const ox = getComputedStyle(q).overflowX;
        if (ox !== "visible") { clipped = true; break; }
        q = q.parentElement;
      }
      if (!clipped) overflowEls.push(nameOf(el) + "(右端 " + Math.round(b.right) + "px)");
      if (overflowEls.length >= 5) break;
    }
    addF("F-1", "ページ横はみ出し: scrollWidth " + sw + "px > viewport " + vw + "px" + (overflowEls.length ? " [" + overflowEls.join(", ") + "]" : ""), true);
  }
  const rootOx = getComputedStyle(document.documentElement).overflowX;
  const bodyOx = getComputedStyle(document.body).overflowX;
  if (sw <= vw + 1 && (rootOx === "hidden" || rootOx === "clip" || bodyOx === "hidden" || bodyOx === "clip")) {
    const escaped = [];
    for (const el of document.body.querySelectorAll("p, li, table, pre, svg, h1, h2, h3, figure")) {
      if (isSrOnlyOrHidden(el)) continue;
      const b = el.getBoundingClientRect();
      if (b.right > vw + 2) { escaped.push(nameOf(el) + "(右端 " + Math.round(b.right) + "px)"); if (escaped.length >= 3) break; }
    }
    if (escaped.length) addF("F-1", "ルート clip による横切れ: " + escaped.join(", "), true);
  }

  const clippedX = [];
  const clippedY = [];
  const scrollContainers = [];
  const mainEl = document.querySelector("main") || document.body;
  const mainArea = Math.max(1, mainEl.getBoundingClientRect().width * mainEl.getBoundingClientRect().height);

  for (const el of document.body.querySelectorAll("*")) {
    if (el.tagName === "HTML" || el.tagName === "BODY" || el instanceof SVGElement || el.closest("math")) continue;
    if (isSrOnlyOrHidden(el)) continue;
    const cs = getComputedStyle(el);
    const ox = cs.overflowX, oy = cs.overflowY;
    if (ox === "auto" || ox === "scroll") {
      if (el.scrollWidth > el.clientWidth + 2) {
        const r = el.getBoundingClientRect();
        const ratio = (r.width * r.height) / mainArea;
        scrollContainers.push({ name: nameOf(el), sw: el.scrollWidth, cw: el.clientWidth, areaRatio: Number(ratio.toFixed(2)) });
        if (ratio > 0.6 && el.tagName !== "PRE") {
          addW("W-scroll-abuse", "広範囲の横スクロールラップ（本文面積比 " + Math.round(ratio * 100) + "%）: " + nameOf(el));
        }
      }
    }
    const text = (el.textContent || "").trim();
    if (!text) continue;
    if ((ox === "hidden" || ox === "clip") && cs.textOverflow !== "ellipsis" && el.clientWidth > 2) {
      if (el.scrollWidth > el.clientWidth + 3) {
        clippedX.push(nameOf(el) + "(" + el.scrollWidth + ">" + el.clientWidth + "px: 「" + text.slice(0, 18) + "」)");
      }
    }
    if ((oy === "hidden" || oy === "clip") && (!cs.webkitLineClamp || cs.webkitLineClamp === "none" || cs.webkitLineClamp === "0") && el.clientHeight > 2) {
      if (el.scrollHeight > el.clientHeight + 4) {
        clippedY.push(nameOf(el) + "(" + el.scrollHeight + ">" + el.clientHeight + "px: 「" + text.slice(0, 18) + "」)");
      }
    }
  }
  for (const c of clippedX.slice(0, 5)) addF("F-1", "overflow:hidden/clip による横切り捨て: " + c, true);
  for (const c of clippedY.slice(0, 5)) addF("F-1", "overflow:hidden/clip による縦切り捨て: " + c, true);

  // --- F-2: 明示契約 [data-rigid-rows] の破綻 ---
  const rigidEls = [...document.querySelectorAll("[data-rigid-rows]")];
  for (const el of rigidEls) {
    if (isSrOnlyOrHidden(el)) continue;
    const want = Number.parseInt(el.getAttribute("data-rigid-rows"), 10);
    if (!Number.isFinite(want) || want <= 0) continue;
    const rawCells = el.querySelectorAll("[data-cell]").length
      ? [...el.querySelectorAll("[data-cell]")]
      : [...el.children].filter((c) => !["STYLE", "SCRIPT", "CAPTION", "LEGEND"].includes(c.tagName));
    const cells = rawCells
      .filter((c) => !isSrOnlyOrHidden(c))
      .map((c) => ({ el: c, r: c.getBoundingClientRect() }))
      .filter((x) => x.r.width > 0.5 && x.r.height > 0.5);
    if (cells.length < 2) continue;

    if (want === 1) {
      let wraps = 0;
      for (let i = 1; i < cells.length; i++) {
        const prev = cells[i - 1].r, cur = cells[i].r;
        if (cur.left < prev.right - 2 && cur.top >= prev.bottom - 2) wraps++;
      }
      if (wraps > 0) addF("F-2", "固い 1 行構造が折り返された (" + (wraps + 1) + " 行に分割): " + nameOf(el), false);
      const crushed = cells.filter((c) => c.el.scrollWidth > c.el.clientWidth + 2 && c.r.width < 12).length;
      if (crushed > 0) addF("F-2", "固い 1 行構造のセル幅が潰れて読めない (" + crushed + " セル): " + nameOf(el), false);
    } else {
      const heights = cells.map((c) => c.r.height).sort((a, b) => a - b);
      const medH = heights[Math.floor(heights.length / 2)] || 16;
      const centers = cells.map((c) => c.r.top + c.r.height / 2).sort((a, b) => a - b);
      const rows = [];
      for (const cy of centers) {
        if (!rows.length || cy - rows[rows.length - 1] > Math.max(4, medH * 0.6)) rows.push(cy);
      }
      if (rows.length !== want) addF("F-2", "固い構造の行数不一致 (宣言 " + want + " 行, 実測 " + rows.length + " 行): " + nameOf(el), false);
    }
  }

  // --- W-wrap: 未宣言の均一小セル折返し ＆ 連続ビット列折返し ---
  for (const el of document.body.querySelectorAll("*")) {
    if (el instanceof SVGElement || isSrOnlyOrHidden(el)) continue;
    if (el.hasAttribute("data-rigid-rows") || el.hasAttribute("data-allow-wrap")) continue;
    const cs = getComputedStyle(el);
    if ((cs.display === "flex" || cs.display === "inline-flex") && cs.flexWrap === "wrap") {
      const kids = [...el.children]
        .filter((c) => !isSrOnlyOrHidden(c))
        .map((c) => ({ el: c, r: c.getBoundingClientRect() }))
        .filter((x) => x.r.width > 1 && x.r.width <= 64 && x.r.height > 1 && x.r.height <= 64);
      if (kids.length >= 8) {
        let wraps = 0;
        for (let i = 1; i < kids.length; i++) {
          if (kids[i].r.left < kids[i - 1].r.right - 2 && kids[i].r.top >= kids[i - 1].r.bottom - 2) wraps++;
        }
        if (wraps > 0) {
          const tagHint = kids.every((k) => k.el.tagName === "BUTTON" || k.el.tagName === "A") ? " [ボタン/リンク群]" : "";
          addW("W-wrap", "未宣言の均一小要素 (" + kids.length + " 個) が " + (wraps + 1) + " 行に折返し" + tagHint + ": " + nameOf(el));
        }
      }
    }
  }
  {
    const walker = document.createTreeWalker(mainEl, NodeFilter.SHOW_TEXT);
    let tn;
    const rng = document.createRange();
    while ((tn = walker.nextNode())) {
      const pe = tn.parentElement;
      if (!pe || pe.closest("pre, script, style, math") || isSrOnlyOrHidden(pe)) continue;
      for (const m of tn.data.matchAll(/[01]{16,}/g)) {
        rng.setStart(tn, m.index);
        rng.setEnd(tn, m.index + m[0].length);
        const rects = [...rng.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
        const tops = [];
        for (const r of rects) if (!tops.some((t) => Math.abs(t - r.top) < Math.max(4, r.height * 0.5))) tops.push(r.top);
        if (tops.length > 1) addW("W-wrap", "連続ビット列 (" + m[0].length + " bit) が " + tops.length + " 行に折返し: " + nameOf(pe));
      }
    }
  }

  // 線分 (x1,y1)-(x2,y2) と矩形の内部貫通長（Liang-Barsky）
  const segRectOverlapLen = (x1, y1, x2, y2, left, top, right, bottom) => {
    let t0 = 0, t1 = 1;
    const dx = x2 - x1, dy = y2 - y1;
    const clip = (p, q) => {
      if (Math.abs(p) < 1e-9) return q >= 0;
      const r = q / p;
      if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
      else { if (r < t0) return false; if (r < t1) t1 = r; }
      return true;
    };
    if (clip(-dx, x1 - left) && clip(dx, right - x1) && clip(-dy, y1 - top) && clip(dy, bottom - y1) && t1 > t0) {
      return Math.hypot(dx * (t1 - t0), dy * (t1 - t0));
    }
    return 0;
  };

  // --- F-3 / F-4 / W-overlap / W-svg-line-text: SVG 幾何・コントラスト・線分×文字交差 ---
  const svgs = [...document.querySelectorAll("svg")].filter((s) => !isSrOnlyOrHidden(s));
  for (let si = 0; si < svgs.length; si++) {
    const svg = svgs[si];
    const svgRect = svg.getBoundingClientRect();
    const svgOverflow = getComputedStyle(svg).overflow;
    const texts = [...svg.querySelectorAll("text")].filter((t) => !isSrOnlyOrHidden(t) && (t.textContent || "").trim().length > 0);
    const textBoxes = [];
    let svgTinyPcCount = 0;
    let svgTinyMobMin = Infinity;
    let svgClipCount = 0;
    for (const t of texts) {
      const cs = getComputedStyle(t);
      const fs = parseFloat(cs.fontSize) || 12;
      let scale = 1, rotated = false;
      try {
        const ctm = t.getScreenCTM();
        if (ctm) {
          scale = Math.min(Math.hypot(ctm.a, ctm.b), Math.hypot(ctm.c, ctm.d));
          rotated = Math.abs(ctm.b) > 1e-3 || Math.abs(ctm.c) > 1e-3;
        }
      } catch {}
      const effSize = fs * scale;
      const r = t.getBoundingClientRect();
      if (vw >= 768) {
        if (effSize < 9.5) {
          svgTinyPcCount++;
          if (svgTinyPcCount <= 3) addF("F-3", "SVG 極小文字 (実効 " + effSize.toFixed(1) + "px < 9.5px): SVG#" + (si + 1) + " 「" + t.textContent.trim().slice(0, 20) + "」", true);
        }
      } else if (effSize < 7.5) {
        svgTinyMobMin = Math.min(svgTinyMobMin, effSize);
      }
      if (svgOverflow !== "visible") {
        if (r.left < svgRect.left - 3 || r.right > svgRect.right + 3 || r.top < svgRect.top - 3 || r.bottom > svgRect.bottom + 3) {
          svgClipCount++;
          if (svgClipCount <= 3) addF("F-3", "SVG 枠外へのテキストはみ出し: SVG#" + (si + 1) + " 「" + t.textContent.trim().slice(0, 20) + "」", true);
        }
      }
      textBoxes.push({ t, r, rotated, text: t.textContent.trim().slice(0, 20), effSize, cs });
    }
    if (svgTinyPcCount > 3) addF("F-3", "SVG#" + (si + 1) + " にほか極小文字 " + (svgTinyPcCount - 3) + " 件", true);
    if (svgTinyMobMin < 7.5) addW("W-svg-mobile-small", "モバイル幅で SVG#" + (si + 1) + " の文字が縮小 (最小実効 " + svgTinyMobMin.toFixed(1) + "px)");

    let overlapCount = 0;
    for (let i = 0; i < textBoxes.length; i++) {
      for (let j = i + 1; j < textBoxes.length; j++) {
        const a = textBoxes[i], b = textBoxes[j];
        if (a.t.hasAttribute("data-overlay") || b.t.hasAttribute("data-overlay")) continue;
        const ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (ox > 3 && oy > 3) {
          overlapCount++;
          if (overlapCount <= 4) {
            const rotNote = (a.rotated || b.rotated) ? " [回転あり]" : "";
            addW("W-overlap", "SVG テキスト矩形交差 (" + Math.round(ox) + "x" + Math.round(oy) + "px)" + rotNote + ": SVG#" + (si + 1) + " 「" + a.text + "」×「" + b.text + "」");
          }
        }
      }
    }

    const bgShapes = [...svg.querySelectorAll("rect, circle, ellipse, polygon, path")].filter((sh) => {
      if (sh.closest("defs, marker, clipPath, mask, pattern")) return false;
      const shCs = getComputedStyle(sh);
      const fill = parseRgba(shCs.fill);
      return fill && fill.a > 0.05;
    }).map((sh) => {
      const shCs = getComputedStyle(sh);
      const fill = parseRgba(shCs.fill);
      const op = (parseFloat(shCs.opacity) || 1) * (parseFloat(shCs.fillOpacity) || 1);
      return { sh, r: sh.getBoundingClientRect(), fill: { r: fill.r, g: fill.g, b: fill.b, a: fill.a * op } };
    });
    const svgOuterBg = resolveHtmlBg(svg);
    const baseBgColor = svgOuterBg.status === "ok" ? svgOuterBg.color : { r: 255, g: 255, b: 255, a: 1 };

    // SVG 線分×テキスト実幾何交差（W-svg-line-text、デスクトップ幅のみ）
    if (vw >= 1000 && textBoxes.length > 0) {
      const isHiddenStroke = (el) => {
        if (!el || isInsideClosedDetails(el)) return true;
        let cur = el;
        while (cur && cur !== document.documentElement) {
          const c = getComputedStyle(cur);
          if (c.display === "none" || c.visibility === "hidden" || parseFloat(c.opacity) === 0) return true;
          cur = cur.parentElement;
        }
        const br = el.getBoundingClientRect();
        return br.width < 0.5 && br.height < 0.5;
      };
      const strokeEls = [...svg.querySelectorAll("line, path, polyline")].filter((el) => {
        if (isHiddenStroke(el) || el.closest("defs, marker, clipPath, mask, pattern")) return false;
        if (el.hasAttribute("data-overlay")) return false;
        const cs = getComputedStyle(el);
        const st = parseRgba(cs.stroke);
        const swVal = parseFloat(cs.strokeWidth) || 0;
        if (!st || st.a < 0.05 || swVal <= 0) return false;
        // 閉じた塗りつぶし面図形を除外
        if (el.tagName === "path") {
          const fill = parseRgba(cs.fill);
          const dAttr = (el.getAttribute("d") || "").trim();
          if (fill && fill.a > 0.05 && /[zZ]\\s*$/.test(dAttr)) return false;
        }
        return true;
      });

      let lineCrossCount = 0;
      const reportedTextIdx = new Set();
      for (const el of strokeEls) {
        const cs = getComputedStyle(el);
        const stRaw = parseRgba(cs.stroke);
        const stOp = (parseFloat(cs.opacity) || 1) * (parseFloat(cs.strokeOpacity) || 1);
        const effSt = blendOver({ r: stRaw.r, g: stRaw.g, b: stRaw.b, a: stRaw.a * stOp }, baseBgColor);
        const stContrast = contrastRatio(effSt, baseBgColor);
        const swVal = parseFloat(cs.strokeWidth) || 1;
        let ctm = null;
        try { ctm = el.getScreenCTM(); } catch {}
        if (!ctm) continue;
        const toScreen = (pt) => ({ x: ctm.a * pt.x + ctm.c * pt.y + ctm.e, y: ctm.b * pt.x + ctm.d * pt.y + ctm.f });

        // 線分列を構築（line は 1 本厳密、path/polyline は 3px 刻み）
        const segs = [];
        try {
          if (el.tagName === "line") {
            const p1 = toScreen({ x: el.x1.baseVal.value, y: el.y1.baseVal.value });
            const p2 = toScreen({ x: el.x2.baseVal.value, y: el.y2.baseVal.value });
            segs.push([p1.x, p1.y, p2.x, p2.y]);
          } else {
            const totalLen = el.getTotalLength();
            if (!Number.isFinite(totalLen) || totalLen < 2) continue;
            const steps = Math.min(200, Math.max(4, Math.ceil(totalLen / 4)));
            let prev = toScreen(el.getPointAtLength(0));
            for (let k = 1; k <= steps; k++) {
              const cur = toScreen(el.getPointAtLength((totalLen * k) / steps));
              segs.push([prev.x, prev.y, cur.x, cur.y]);
              prev = cur;
            }
          }
        } catch { continue; }
        if (!segs.length) continue;

        for (let ti = 0; ti < textBoxes.length; ti++) {
          if (reportedTextIdx.has(ti)) continue;
          const tb = textBoxes[ti];
          if (tb.t.hasAttribute("data-overlay")) continue;
          const isOverdraw = (tb.t.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
          // 背面通過の場合：不透明背景ハロー保護 または 低コントラスト補助グリッド線を除外
          if (!isOverdraw) {
            if (stContrast < 2.2 && swVal < 1.8) continue;
            const cx = tb.r.left + tb.r.width / 2, cy = tb.r.top + tb.r.height / 2;
            const hasHalo = bgShapes.some((s) =>
              s.fill.a >= 0.85 &&
              (el.compareDocumentPosition(s.sh) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
              (s.sh.compareDocumentPosition(tb.t) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
              cx >= s.r.left && cx <= s.r.right && cy >= s.r.top && cy <= s.r.bottom
            );
            if (hasHalo) continue;
          }
          // テキストのグリフ核矩形（上下余白を詰めて下線誤爆を防ぐ）
          const gLeft = tb.r.left + 1;
          const gRight = tb.r.right - 1;
          const gTop = tb.r.top + tb.r.height * 0.14;
          const gBottom = tb.r.bottom - tb.r.height * 0.18;
          if (gRight <= gLeft || gBottom <= gTop) continue;

          let maxPen = 0;
          for (const [x1, y1, x2, y2] of segs) {
            const pen = segRectOverlapLen(x1, y1, x2, y2, gLeft, gTop, gRight, gBottom);
            if (pen > maxPen) maxPen = pen;
            if (maxPen >= 2.5) break;
          }
          if (maxPen >= 2.5) {
            reportedTextIdx.add(ti);
            lineCrossCount++;
            if (lineCrossCount <= 4) {
              addW("W-svg-line-text", "SVG 線分とテキストの交差 (" + (isOverdraw ? "前面上描き" : "背面貫通") + "): SVG#" + (si + 1) + " 「" + tb.text + "」");
            }
          }
        }
      }
      if (lineCrossCount > 4) addW("W-svg-line-text", "SVG#" + (si + 1) + " にほか線分×テキスト交差 " + (lineCrossCount - 4) + " 件");
    }

    let svgLowContrastCount = 0;
    for (const tb of textBoxes) {
      const fg = parseRgba(tb.cs.fill);
      if (!fg || fg.a < 0.05) continue;
      if (svgOuterBg.status !== "ok") {
        addU("F-4-svg", "SVG#" + (si + 1) + " 背景判定不能(" + svgOuterBg.reason + "): 「" + tb.text + "」");
        continue;
      }
      const cx = tb.r.left + tb.r.width / 2, cy = tb.r.top + tb.r.height / 2;
      let bg = svgOuterBg.color;
      for (const s of bgShapes) {
        if ((s.sh.compareDocumentPosition(tb.t) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) {
          if (cx >= s.r.left && cx <= s.r.right && cy >= s.r.top && cy <= s.r.bottom) bg = blendOver(s.fill, bg);
        }
      }
      const effFg = blendOver({ r: fg.r, g: fg.g, b: fg.b, a: fg.a * (parseFloat(tb.cs.opacity) || 1) }, bg);
      const ratio = contrastRatio(effFg, bg);
      const bold = parseInt(tb.cs.fontWeight, 10) >= 700 || tb.cs.fontWeight === "bold";
      const minRatio = (tb.effSize >= 24 || (tb.effSize >= 18.66 && bold)) ? 3.0 : 4.5;
      if (ratio < minRatio) {
        svgLowContrastCount++;
        if (svgLowContrastCount <= 3) addF("F-4", "SVG 低コントラスト (" + ratio.toFixed(2) + ":1 < " + minRatio + ":1): SVG#" + (si + 1) + " 「" + tb.text + "」", true);
      }
    }
    if (svgLowContrastCount > 3) addF("F-4", "SVG#" + (si + 1) + " にほか低コントラスト " + (svgLowContrastCount - 3) + " 件", true);
  }

  // HTML 可視テキストの極小文字（< 9px、MathML 添字・分数は 6.5px 下限へ緩和）＆ WCAG コントラスト（F-4）
  let tinyHtmlCount = 0;
  let lowContrastHtmlCount = 0;
  let unverifiedContrastHtml = 0;
  const checkedNodes = new Set();
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = tw.nextNode())) {
    if (!node.data.trim()) continue;
    const el = node.parentElement;
    if (!el || el instanceof SVGElement || el.closest("script, style, noscript") || checkedNodes.has(el)) continue;
    if (isSrOnlyOrHidden(el)) continue;
    checkedNodes.add(el);
    const cs = getComputedStyle(el);
    const fs = parseFloat(cs.fontSize) || 16;
    const inMathScript = Boolean(el.closest("math msup, math msub, math msubsup, math mfrac, math munder, math mover, math mroot"));
    const minFs = inMathScript ? 6.5 : 9;
    if (fs < minFs && !el.closest("sup, sub")) {
      tinyHtmlCount++;
      if (tinyHtmlCount <= 3) addF("F-3", "HTML 極小文字 (" + fs.toFixed(1) + "px < " + minFs + "px): " + nameOf(el) + " 「" + node.data.trim().slice(0, 18) + "」", true);
    }
    const fgRaw = parseRgba(cs.color);
    if (!fgRaw || fgRaw.a < 0.05) continue;
    const bgRes = resolveHtmlBg(el);
    if (bgRes.status !== "ok") { unverifiedContrastHtml++; continue; }
    const op = parseFloat(cs.opacity);
    const fg = blendOver({ r: fgRaw.r, g: fgRaw.g, b: fgRaw.b, a: fgRaw.a * (Number.isFinite(op) ? op : 1) }, bgRes.color);
    const ratio = contrastRatio(fg, bgRes.color);
    const bold = parseInt(cs.fontWeight, 10) >= 700 || cs.fontWeight === "bold";
    const minRatio = (fs >= 24 || (fs >= 18.66 && bold)) ? 3.0 : 4.5;
    if (ratio < minRatio) {
      lowContrastHtmlCount++;
      if (lowContrastHtmlCount <= 5) addF("F-4", "HTML 低コントラスト (" + ratio.toFixed(2) + ":1 < " + minRatio + ":1): " + nameOf(el) + " 「" + node.data.trim().slice(0, 20) + "」", true);
    }
  }
  if (unverifiedContrastHtml > 0) addU("F-4-html", "背景画像/グラデーション/合成のためコントラスト未判定の要素: " + unverifiedContrastHtml + " 件");

  const mathElsCount = document.querySelectorAll("math, .katex, mjx-container").length;
  const nonMathFormulaEls = [...document.querySelectorAll(".formula, [data-formula]")]
    .filter((el) => !isSrOnlyOrHidden(el) && !el.querySelector("math, .katex, mjx-container"));

  // --- 診断警告（W-math-deficit, W-path, W-paren, W-dense, W-heading） ---
  if (vw >= 1000) {
    // 1. W-math-deficit（<math>/KaTeX が 0 件のページで、未組版の数式チャネル欠損を多信号検出）
    if (mathElsCount === 0) {
      const mathDeficitSamples = [];
      for (const nf of nonMathFormulaEls) {
        mathDeficitSamples.push("非MathML数式枠(" + nameOf(nf) + "): 「" + (nf.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 32) + "」");
      }
      const isCodeSyntax = (s) => /(===|!==|=>|\\+=|-=|&&|\\|\\||;|\\b(?:const|let|var|def|function|return|import|if|for|while)\\b|\\.length|\\$\\{|->|::)/.test(s);
      const mathBlockCandidates = [...mainEl.querySelectorAll("p, li, td")].filter((el) => !isSrOnlyOrHidden(el) && !el.closest("pre, details, footer, nav, .formula, [data-formula]"));
      const inlineHits = [];
      for (const blk of mathBlockCandidates) {
        const rawTxt = (blk.textContent || "").trim().replace(/\\s+/g, " ");
        if (!rawTxt) continue;
        // 中央揃え独立 <code> の数式擬装（h5-dda-a L76 等）
        const cs = getComputedStyle(blk);
        const codes = [...blk.querySelectorAll("code")];
        if (blk.tagName === "P" && cs.textAlign === "center" && codes.length === 1) {
          const ct = (codes[0].textContent || "").trim();
          if (ct.length >= rawTxt.length * 0.7 && !isCodeSyntax(ct) && /[=≤≥·√⌊⌋Δ]/.test(ct)) {
            mathDeficitSamples.push("中央揃えcode擬装数式: 「" + ct.slice(0, 34) + "」");
            continue;
          }
        }
        // 本文＋インライン code（コード構文除外）から強数式シグナルを検出
        const parts = [];
        const w = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
        let t;
        while ((t = w.nextNode())) {
          const inCode = t.parentElement && t.parentElement.closest("code");
          if (inCode && isCodeSyntax(inCode.textContent || "")) continue;
          parts.push(t.data);
        }
        const scan = parts.join(" ");
        const strongGlyph = /[⌊⌋⌈⌉∑∏∫∂∇∀∃∈∉⊂⊆√]/.test(scan);
        const greekOp = /[Δδθλσεπ][\\s]*[·×*/+\\-=<>≤≥]|[·×*/+\\-=<>≤≥][\\s]*[Δδθλσεπ]/.test(scan);
        const fnEq = /(?:^|[^A-Za-z0-9_])[a-zA-Z]\\([a-zA-Z]\\)\\s*=/.test(scan);
        const normBound = /\\|[ΔA-Za-z][^|]{0,12}\\|\\s*[≤≥=<>]/.test(scan);
        if (strongGlyph || greekOp || fnEq || normBound) {
          inlineHits.push(rawTxt.slice(0, 36));
        }
      }
      if (mathDeficitSamples.length > 0 || inlineHits.length >= 2) {
        const preview = [...mathDeficitSamples, ...inlineHits.map((x) => "生数式: 「" + x + "…」")].slice(0, 4);
        addW("W-math-deficit", "数式組版 (<math>) が 0 件のまま未組版数式が存在 (" + (mathDeficitSamples.length + inlineHits.length) + " 箇所): " + preview.join(" / "));
      }
    }

    const proseBlocks = [...mainEl.querySelectorAll("p, li, dd, figcaption, blockquote")]
      .filter((el) => !isSrOnlyOrHidden(el) && !el.closest("pre, table, details, footer, nav, [data-evidence-lane]"));
    const getProseWithoutCode = (el) => {
      let s = "";
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let t;
      while ((t = w.nextNode())) {
        if (t.parentElement && t.parentElement.closest("code, pre, script, style, math")) { s += " "; continue; }
        s += t.data;
      }
      return s;
    };
    const pathHits = [];
    for (const b of proseBlocks) {
      const txt = getProseWithoutCode(b);
      for (const m of txt.matchAll(/https?:\\/\\/[^\\s）)」』\\]]+/g)) pathHits.push("URL: " + m[0].slice(0, 36));
      for (const m of txt.matchAll(/(?:[A-Za-z]:\\\\[^\\s）)」]+|(?:\\.{1,2}\\/)?[A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+(?:\\/[A-Za-z0-9_.\\/-]+)?)/g)) {
        const s0 = m[0];
        if (/^\\d{4}\\/\\d{1,2}\\/\\d{1,2}$/.test(s0)) continue;
        const hasKnownExt = /\\.(?:md|py|js|mjs|ts|tsx|html|css|json|txt|csv|yml|yaml|toml|rs|c|h|sh|svg|tmpl)$/i.test(s0);
        const hasWinOrDot = /^[A-Za-z]:\\\\|^\\./.test(s0);
        const hasDeepLower = (s0.match(/\\//g) || []).length >= 2 && /[a-z]{3,}/.test(s0);
        if (hasKnownExt || hasWinOrDot || hasDeepLower) pathHits.push("パス: " + s0.slice(0, 40));
      }
      for (const m of txt.matchAll(/(?<![0-9A-Za-z_x])([0-9a-f]{12,})(?![0-9A-Za-z_])/g)) {
        if (/[a-f]/.test(m[1]) && /[0-9]/.test(m[1])) pathHits.push("ハッシュ: " + m[1].slice(0, 20));
      }
    }
    for (const h of [...new Set(pathHits)].slice(0, 8)) addW("W-path", "本文レーンへの生識別子混入: " + h);
    if (pathHits.length > 8) addW("W-path", "（ほか生識別子混入 " + (pathHits.length - 8) + " 件）");

    const parenHits = [];
    for (const b of proseBlocks) {
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      const map = [];
      let s = "", t;
      while ((t = w.nextNode())) {
        if (t.parentElement && t.parentElement.closest("code, pre, script, style, math")) {
          s += " ";
          map.push({ start: s.length - 1, node: null });
          continue;
        }
        map.push({ start: s.length, node: t });
        s += t.data;
      }
      const locate = (idx) => {
        for (let k = map.length - 1; k >= 0; k--) {
          if (map[k].start <= idx) return map[k].node ? [map[k].node, idx - map[k].start] : null;
        }
        return null;
      };
      const stack = [];
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === "（" || ch === "(") stack.push({ i, ch });
        else if ((ch === "）" || ch === ")") && stack.length) {
          const open = stack.pop();
          if ((open.ch === "（" && ch !== "）") || (open.ch === "(" && ch !== ")")) continue;
          const inner = s.slice(open.i + 1, i);
          const nested = stack.length > 0;
          const hasPeriod = inner.includes("。");
          let lines = 1;
          const p1 = locate(open.i), p2 = locate(i);
          if (p1 && p2) {
            try {
              const r = document.createRange();
              r.setStart(p1[0], p1[1]);
              r.setEnd(p2[0], Math.min(p2[0].data.length, p2[1] + 1));
              const rects = [...r.getClientRects()].filter((rc) => rc.width > 0.5 && rc.height > 0.5);
              const ys = [];
              for (const rc of rects) if (!ys.some((y) => Math.abs(y - rc.top) < Math.max(4, rc.height * 0.5))) ys.push(rc.top);
              lines = ys.length;
            } catch {}
          }
          if (inner.length > 25 || nested || hasPeriod || (lines >= 2 && inner.length >= 12)) {
            parenHits.push({ len: inner.length, lines, nested, hasPeriod, sample: inner.slice(0, 26) });
          }
        }
      }
    }
    for (const p of parenHits.slice(0, 6)) {
      addW("W-paren", "長大/行またぎ括弧 (" + p.len + "字, " + p.lines + "行" + (p.nested ? ", 入れ子" : "") + (p.hasPeriod ? ", 句点あり" : "") + "): 「" + p.sample + "…」");
    }
    if (parenHits.length > 6) addW("W-paren", "（ほか括弧診断 " + (parenHits.length - 6) + " 件）");

    let denseCount = 0;
    for (const p of mainEl.querySelectorAll("p")) {
      if (isSrOnlyOrHidden(p) || p.closest("details, footer, table")) continue;
      const cs = getComputedStyle(p);
      const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 16) * 1.6;
      const fs = parseFloat(cs.fontSize) || 16;
      const r = p.getBoundingClientRect();
      const estLines = Math.round(r.height / lh);
      const cpl = r.width / fs;
      if (estLines >= 8) {
        denseCount++;
        if (denseCount <= 4) addW("W-dense", "長い段落 (約 " + estLines + " 行): 「" + (p.textContent || "").trim().slice(0, 22) + "…」");
      }
      if (cpl > 52 && (p.textContent || "").trim().length > 60) {
        addW("W-dense", "広い本文行長 (約 " + Math.round(cpl) + " 全角字幅): " + nameOf(p));
        break;
      }
    }

    const flowEls = [...mainEl.querySelectorAll("h1, h2, h3, p, ul, ol, pre, table, figure, div.card, aside, blockquote")]
      .filter((el) => !isSrOnlyOrHidden(el) && !el.closest("details, table, svg"));
    for (let i = 1; i < flowEls.length - 1; i++) {
      const cur = flowEls[i];
      if (cur.tagName !== "H2" && cur.tagName !== "H3") continue;
      const prev = flowEls[i - 1], next = flowEls[i + 1];
      if (prev.tagName === "H1" || prev.tagName === "H2" || prev.tagName === "H3") continue;
      if (cur.parentElement !== prev.parentElement && prev.contains(cur)) continue;
      const gapBefore = cur.getBoundingClientRect().top - prev.getBoundingClientRect().bottom;
      const gapAfter = next.getBoundingClientRect().top - cur.getBoundingClientRect().bottom;
      if (gapBefore >= 0 && gapAfter >= 0 && gapBefore <= gapAfter + 1) {
        addW("W-heading", "見出しの近接逆転 (前 " + Math.round(gapBefore) + "px <= 後 " + Math.round(gapAfter) + "px): 「" + cur.textContent.trim().slice(0, 20) + "」");
      }
    }
  }

  for (const attr of ["data-allow-wrap", "data-overlay", "data-evidence-lane"]) {
    const found = [...document.querySelectorAll("[" + attr + "]")];
    if (found.length) exemptions.push({ attr, count: found.length, sample: found.slice(0, 3).map(nameOf) });
  }

  const bodyFont = getComputedStyle(document.body).fontFamily;
  const layers = [...new Set([...document.querySelectorAll("[data-layer]")].map((e) => e.getAttribute("data-layer")))];

  return {
    viewport: vw,
    scrollWidth: sw,
    bodyFont,
    fails,
    warns,
    unverified,
    exemptions,
    inventory: {
      svgs: svgs.length,
      canvases: canvases.length,
      figures: figs.length,
      tables: document.querySelectorAll("table").length,
      mathElements: mathElsCount,
      nonMathFormulas: nonMathFormulaEls.length,
      controls: mainEl.querySelectorAll("input, select, button").length,
      scrollContainers,
      layers,
      rigidStructures: rigidEls.length,
    },
  };
})`;

function formatAuditPacket(pk) {
  const lines = [];
  lines.push(`# AUDIT PACKET (${pk.title})`);
  lines.push(`H1: ${pk.h1 || "(none)"}`);
  lines.push(`PRE_VISUAL_PROSE: hasVisual=${pk.hasVisual}, charsBeforeFirstVisual=${pk.charsBeforeFirstVisual}, parasBeforeFirstVisual=${pk.parasBeforeFirstVisual}`);
  lines.push(`CHANNELS: math=${pk.channels.mathCount}, nonMathFormula=${pk.channels.nonMathFormulaCount}, inlineCode=${pk.channels.inlineCodeCount}, pre=${pk.channels.preCount}`);
  lines.push("");
  lines.push("## A. First-Fold Items (y < 950)");
  for (const x of pk.firstFoldItems) lines.push(`- [y=${x.y} ${x.w}x${x.h} ${x.style} ${x.tag}] ${x.text}`);
  lines.push("");
  lines.push("## B. Rendered Salience Boxes / Badges / Callouts");
  if (!pk.salienceBoxes.length) lines.push("- (none)");
  for (const b of pk.salienceBoxes) lines.push(`- [y=${b.y} area=${b.area}px2 bg=${b.bg} bl=${b.borderLeft} ${b.el}] ${b.text}`);
  lines.push("");
  lines.push("## C. Unit Area Telemetry (Visual vs Prose vs Controls)");
  for (const u of pk.unitAreas) {
    lines.push(`- [${u.unit}] visual=${u.visualPx2}px2 (${u.visualSharePct}%), prose=${u.prosePx2}px2, table=${u.tablePx2}px2, controls=${u.controlPx2}px2 (n=${u.controls})`);
  }
  lines.push("");
  lines.push("## D. Bare Figure Inventory (Information Deprivation: Prose & Figcaption Separated)");
  if (!pk.bareFigures.length) lines.push("- (no visible SVGs)");
  for (const f of pk.bareFigures) {
    lines.push(`### ${f.id} (${f.size}, svgTexts=${f.textCount})`);
    lines.push(`- [BARE_TEXTS]: ${f.bareTexts.length ? f.bareTexts.join(" | ") : "(NONE - 0 text labels inside SVG!)"}`);
    lines.push(`- [UNLABELED_MARK_CLASSES]: ${f.unlabeledMarkClasses.length ? f.unlabeledMarkClasses.join(" ; ") : "(none)"}`);
    if (f.partialMarkClasses.length) lines.push(`- [PARTIAL_MARK_CLASSES]: ${f.partialMarkClasses.join(" ; ")}`);
    lines.push(`- [SEPARATED_FIGCAPTION]: ${f.separatedFigcaption || "(none)"}`);
  }
  lines.push("");
  lines.push(`## E. Document Sequence (${pk.blocks.length} blocks)`);
  pk.blocks.forEach((b, i) => lines.push(`[B${String(i + 1).padStart(2, "0")} ${b.kind}] ${b.text}`));
  return lines.join("\n") + "\n";
}

async function main() {
  if (typeof WebSocket !== "function") {
    console.error(`実行不能: Node.js ${process.version} に WebSocket が無い（Node 22+ 必須）`);
    process.exit(2);
  }
  let opt;
  try { opt = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  const target = opt.positional[0];
  const isUrl = /^[a-z]+:\/\//i.test(target);
  if (!isUrl && !(existsSync(target) && statSync(target).isFile())) {
    console.error(`実行不能: 対象ファイルが無い: ${target}`);
    process.exit(2);
  }
  const pageUrl = isUrl ? target : pathToFileURL(resolve(target)).href;
  const outDir = opt.out ? resolve(opt.out) : null;
  if (outDir) mkdirSync(outDir, { recursive: true });

  const browser = findBrowser(opt.chrome);
  if (!browser) { console.error("実行不能: Chrome/Edge が見つからない"); process.exit(2); }

  let session;
  try { session = await launch(browser, opt.browserArgs); } catch (e) { console.error(`実行不能: ${e.message}`); process.exit(2); }
  const cdp = new Cdp(session.url);
  const cleanup = () => shutdown(session.proc, session.userDir, cdp);

  const allFails = new Map();
  const allWarns = new Map();
  const allUnverified = new Map();
  let browserVersion = "unknown";
  let lastInventory = null;
  let lastExemptions = [];
  let bodyFont = "";

  try {
    await cdp.open();
    const ver = await cdp.send("Browser.getVersion");
    browserVersion = ver.product || "unknown";
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId: s } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const requests = new Map();
    let runtimeErrors = [];
    cdp.listeners.add((m) => {
      if (m.sessionId !== s) return;
      const p = m.params;
      if (m.method === "Runtime.consoleAPICalled" && (p.type === "error" || p.type === "assert")) {
        runtimeErrors.push(`コンソールエラー: ${p.args.map((a) => a.value ?? a.description ?? "").join(" ")}`);
      } else if (m.method === "Runtime.exceptionThrown") {
        runtimeErrors.push(`スクリプト例外: ${[p.exceptionDetails.text, p.exceptionDetails.exception?.description].filter(Boolean).join(" ").split("\n")[0]}`);
      } else if (m.method === "Network.requestWillBeSent") {
        requests.set(p.requestId, p.request.url);
      } else if (m.method === "Network.loadingFailed" && !p.canceled) {
        runtimeErrors.push(`読込失敗: ${requests.get(p.requestId) ?? p.requestId} (${p.errorText})`);
      } else if (m.method === "Network.responseReceived" && p.response.status >= 400) {
        runtimeErrors.push(`HTTP ${p.response.status}: ${p.response.url}`);
      }
    });
    for (const d of ["Page.enable", "Runtime.enable", "Network.enable", "Log.enable"]) await cdp.send(d, {}, s);

    const evaluate = async (expression, awaitPromise = false) => {
      const r = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise }, s);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    const load = async () => {
      const loaded = cdp.waitFor((m) => m.sessionId === s && m.method === "Page.loadEventFired", 30000);
      const nav = await cdp.send("Page.navigate", { url: pageUrl }, s);
      if (nav.errorText) throw new Error(`ページを開けない: ${nav.errorText}`);
      await loaded;
      await evaluate("document.fonts ? document.fonts.ready.then(() => true) : true", true);
      await evaluate(FREEZE_ANIM_JS);
      await sleep(opt.wait);
    };

    let dumpedL1 = false;
    let dumpedAudit = false;
    for (const width of opt.widths) {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width, height: opt.height, deviceScaleFactor: 1, mobile: false }, s);
      for (const st of [{ name: "initial", js: null }, ...opt.states]) {
        runtimeErrors = [];
        await load();
        if (st.js) {
          try { await evaluate(st.js, true); await sleep(opt.wait); }
          catch (e) { runtimeErrors.push(`状態 ${st.name} JS失敗: ${e.message.split("\n")[0]}`); }
        }
        if (opt.dumpL1 && !dumpedL1) {
          const l1 = await evaluate(DUMP_L1_JS);
          const dumpOut = resolve(opt.dumpL1);
          mkdirSync(dirname(dumpOut), { recursive: true });
          const text = [`[EXTRACTION_MODE: ${l1.mode}]`, `TITLE: ${l1.title}`, l1.h1 ? `H1: ${l1.h1}` : "", "=== L0 ===", l1.l0 || "(empty)", "=== L1 ===", l1.l1 || "(empty)"].filter(Boolean).join("\n\n");
          writeFileSync(dumpOut, text + "\n", "utf8");
          dumpedL1 = true;
        }
        if ((opt.dumpAudit || opt.dumpPacket) && !dumpedAudit) {
          const pk = await evaluate(DUMP_AUDIT_JS);
          const formatted = formatAuditPacket(pk);
          if (opt.dumpAudit) {
            const outP = resolve(opt.dumpAudit);
            mkdirSync(dirname(outP), { recursive: true });
            writeFileSync(outP, formatted, "utf8");
          }
          if (opt.dumpPacket) {
            const outP = resolve(opt.dumpPacket);
            mkdirSync(dirname(outP), { recursive: true });
            writeFileSync(outP, formatted, "utf8");
          }
          dumpedAudit = true;
        }
        if (opt.shots && outDir) {
          await evaluate('window.scrollTo({ top: 0, left: 0, behavior: "instant" })');
          const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, s);
          writeFileSync(join(outDir, `${width}-${st.name}-top.png`), Buffer.from(data, "base64"));
        }
        const res = await evaluate(`(${INSPECT_JS})(${JSON.stringify(opt.neutral)})`);
        const tag = `${width}px/${st.name}`;
        bodyFont = res.bodyFont;
        if (width === opt.widths[0] && st.name === "initial") {
          lastInventory = res.inventory;
          lastExemptions = res.exemptions;
        }
        for (const err of runtimeErrors) {
          const key = `F-0|${err}`;
          if (!allFails.has(key)) allFails.set(key, { code: "F-0", detail: err, neutral: true, where: [] });
          allFails.get(key).where.push(tag);
        }
        for (const f of res.fails) {
          const key = `${f.code}|${f.detail}`;
          if (!allFails.has(key)) allFails.set(key, { ...f, where: [] });
          allFails.get(key).where.push(tag);
        }
        for (const w of res.warns) {
          const key = `${w.code}|${w.detail}`;
          if (!allWarns.has(key)) allWarns.set(key, { ...w, where: [] });
          allWarns.get(key).where.push(tag);
        }
        for (const u of res.unverified) {
          const key = `${u.code}|${u.detail}`;
          if (!allUnverified.has(key)) allUnverified.set(key, { ...u, where: [] });
          allUnverified.get(key).where.push(tag);
        }
      }
    }
  } catch (e) {
    console.error(`実行不能: ${e.message}`);
    await cleanup();
    process.exit(2);
  }
  await cleanup();

  const summary = {
    page: pageUrl,
    mode: opt.neutral ? "neutral" : "full",
    executionEnv: {
      browser: browserVersion,
      widths: opt.widths,
      height: opt.height,
      states: ["initial", ...opt.states.map((x) => x.name)],
      bodyFont,
      animationsFrozen: true,
      fontsReadyAwaited: true,
    },
    counts: {
      fails: allFails.size,
      warns: allWarns.size,
      unverified: allUnverified.size,
      exemptions: lastExemptions.reduce((a, b) => a + b.count, 0),
    },
    fails: [...allFails.values()],
    warns: [...allWarns.values()],
    unverified: [...allUnverified.values()],
    exemptions: lastExemptions,
    inventory: lastInventory,
  };

  const lines = [];
  lines.push(`PAGE: ${summary.page}`);
  lines.push(`MODE: ${summary.mode}`);
  lines.push(`EXECUTION_ENV: ${browserVersion} | widths=${opt.widths.join(",")} | font=${bodyFont}`);
  lines.push(`SUMMARY: F=${summary.counts.fails} | W=${summary.counts.warns} | UNVERIFIED=${summary.counts.unverified} | EXEMPTIONS=${summary.counts.exemptions}`);
  if (lastInventory) {
    lines.push(`INVENTORY: svgs=${lastInventory.svgs}, canvases=${lastInventory.canvases}, figures=${lastInventory.figures}, tables=${lastInventory.tables}, math=${lastInventory.mathElements}, nonMathFormulas=${lastInventory.nonMathFormulas}, controls=${lastInventory.controls}, scrollContainers=${lastInventory.scrollContainers.length}, rigid=${lastInventory.rigidStructures}`);
  }
  lines.push("--- HARD FAILS (F) ---");
  if (!summary.fails.length) lines.push("  (0 件)");
  for (const f of summary.fails) lines.push(`  [${f.code}] ${f.detail} (${f.where.join(", ")})`);
  lines.push("--- DIAGNOSTIC WARNINGS (W) ---");
  if (!summary.warns.length) lines.push("  (0 件)");
  for (const w of summary.warns) lines.push(`  [${w.code}] ${w.detail} (${w.where.join(", ")})`);
  lines.push("--- EXEMPTIONS & UNVERIFIED ---");
  if (!lastExemptions.length && !summary.unverified.length) lines.push("  (0 件)");
  for (const ex of lastExemptions) lines.push(`  [EXEMPT:${ex.attr}] ${ex.count} 件 (${ex.sample.join(", ")})`);
  for (const u of summary.unverified) lines.push(`  [UNVERIFIED:${u.code}] ${u.detail} (${u.where.join(", ")})`);

  const reportText = lines.join("\n") + "\n";
  console.log(reportText);
  if (outDir) {
    writeFileSync(join(outDir, "report.txt"), reportText, "utf8");
    writeFileSync(join(outDir, "report.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");
  }
  process.exit(summary.counts.fails > 0 ? 1 : 0);
}

main();
