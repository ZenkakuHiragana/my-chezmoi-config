#!/usr/bin/env node
// clear-explanation の器ビルダー（中身 HTML 断片 ＋ 独立レイアウト層 → 単一自己完結 HTML）
//
// 役割:
//   表現設計（中身）とレイアウト・組版（器）を分離したまま、外部 CDN 非依存の単一 HTML を組み立てる。
//   将来 Quarto / Typst 等の既製組版へ差し替える場合は、このビルダーと assets/page-shell.* だけを置換する。
//
// 使い方:
//   node wrap-shell.mjs --content <content.html> --title "<ページタイトル>" --out <index.html> [--extra-css <demo.css>] [--extra-js <demo.js>] [--lang ja]

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function parseArgs(argv) {
  const opt = { content: null, title: "", out: null, extraCss: null, extraJs: null, lang: "ja" };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i], val = null;
    if (a.startsWith("--") && a.includes("=")) { val = a.slice(a.indexOf("=") + 1); a = a.slice(0, a.indexOf("=")); }
    const next = () => (val !== null ? val : argv[++i]);
    if (a === "--content") opt.content = next();
    else if (a === "--title") opt.title = next();
    else if (a === "--out") opt.out = next();
    else if (a === "--extra-css") opt.extraCss = next();
    else if (a === "--extra-js") opt.extraJs = next();
    else if (a === "--lang") opt.lang = next();
    else throw new Error(`不明なオプション: ${a}`);
  }
  if (!opt.content || !opt.out) {
    throw new Error("使い方: node wrap-shell.mjs --content <content.html> --title <タイトル> --out <index.html> [--extra-css <css>] [--extra-js <js>]");
  }
  return opt;
}

function escapeTitle(s) {
  return String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function main() {
  let opt;
  try { opt = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const assetsDir = resolve(scriptDir, "..", "assets");
  const shellCssPath = join(assetsDir, "page-shell.css");
  const shellJsPath = join(assetsDir, "page-shell.js");

  const contentPath = resolve(opt.content);
  if (!existsSync(contentPath)) { console.error(`中身ファイルが無い: ${contentPath}`); process.exit(2); }
  const shellCss = readFileSync(shellCssPath, "utf8");
  const shellJs = readFileSync(shellJsPath, "utf8");
  const contentHtml = readFileSync(contentPath, "utf8").trim();

  let extraCss = "";
  if (opt.extraCss) {
    const p = resolve(opt.extraCss);
    if (!existsSync(p)) { console.error(`extra-css が無い: ${p}`); process.exit(2); }
    extraCss = readFileSync(p, "utf8").trim();
    // ガード: 外枠レイアウト（body / main / h1 / h2 / h3 / p）の幅や整列を上書きしていないか警告
    const badOverride = extraCss.match(/(?:^|\n)\s*(?:body|main|h1|h2|h3|p)\s*\{[^}]*(?:max-width|margin\s*:[^;]*auto)/gi);
    if (badOverride) {
      console.error(`[WARN wrap-shell] extra-css が器の外枠要素の幅・中央揃えを上書きしている可能性あり: ${badOverride.join(" / ")}`);
    }
  }

  let extraJs = "";
  if (opt.extraJs) {
    const p = resolve(opt.extraJs);
    if (!existsSync(p)) { console.error(`extra-js が無い: ${p}`); process.exit(2); }
    extraJs = readFileSync(p, "utf8").trim();
  }

  // タイトル未指定時は中身 HTML の <h1> から抽出
  let title = opt.title;
  if (!title) {
    const m = contentHtml.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
    title = m ? m[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() : "技術解説";
  }

  const finalHtml = `<!DOCTYPE html>
<html lang="${opt.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeTitle(title)}</title>
<style>
${shellCss}
${extraCss ? `\n/* === 題材固有（図・デモ内部スコープ専用） === */\n${extraCss}` : ""}
</style>
</head>
<body>
<div class="ce-mobile-bar" role="region" aria-label="現在地">
  <span class="ce-now">${escapeTitle(title)}</span>
  <button type="button" aria-expanded="false" aria-controls="ce-toc-nav">目次</button>
</div>
<div class="ce-shell">
  <nav id="ce-toc-nav" class="ce-toc" aria-label="目次">
    <p class="ce-toc-heading">目次</p>
    <ol></ol>
  </nav>
  <main class="ce-main">
${contentHtml}
  </main>
</div>
<script>
${shellJs}
</script>${extraJs ? `\n<script>\n${extraJs}\n</script>` : ""}
</body>
</html>
`;

  const outPath = resolve(opt.out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, finalHtml, "utf8");
  console.log(`WRAPPED: ${outPath} (${Buffer.byteLength(finalHtml, "utf8")} bytes)`);
}

main();
