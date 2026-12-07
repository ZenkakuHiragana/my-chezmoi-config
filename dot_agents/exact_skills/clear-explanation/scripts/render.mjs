#!/usr/bin/env node
// ページを実際のブラウザで開き、(1) 読む順の要素一覧（ページ上の縦位置つき）、(2) 縦に区切った画面の画像、(3) 描画の問題の一覧（横のはみ出し、列が潰れて文字が縦に並んだ表のセル、スクリプトの実行時エラー、読み込みのエラー、表示できない画像）を保存する。
// 使い方: node render.mjs <ページのパス> <保存先> [幅=1280] [高さ=900] [描画の前にページで実行する JavaScript（デモを操作した後の状態を撮るとき）]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [page, out, W = '1280', H = '900', ACTION = ''] = process.argv.slice(2);
const width = +W, height = +H;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => p && existsSync(p));
if (!browser) { console.error('ブラウザが見つからない'); process.exit(2); }
mkdirSync(out, { recursive: true });
for (const f of readdirSync(out)) if (/^screen-.*\.png$/.test(f)) unlinkSync(join(out, f));
const userDir = mkdtempSync(join(tmpdir(), 'render-'));
const proc = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--disable-component-update', '--remote-debugging-port=0', '--user-data-dir=' + userDir, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, TEMP: userDir, TMP: userDir } });
let url = null;
for (let i = 0; i < 150 && !url; i++) { const f = join(userDir, 'DevToolsActivePort'); if (existsSync(f)) { const [port, path] = readFileSync(f, 'utf8').split('\n'); if (port && path) url = 'ws://127.0.0.1:' + port.trim() + path.trim(); } if (!url) await sleep(100); }
if (!url) { console.error('ブラウザを起動できない'); process.exit(2); }
const ws = new WebSocket(url); let nextId = 0; const pending = new Map(); const listeners = new Set();
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id !== undefined && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } else if (m.method) for (const l of listeners) l(m); };
const send = (method, params = {}, sessionId) => { const id = ++nextId; ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); return new Promise((res, rej) => pending.set(id, { res, rej })); };
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Page.enable', {}, s); await send('Runtime.enable', {}, s);
await send('Log.enable', {}, s);
const errors = [];
listeners.add((m) => {
  if (m.sessionId !== s) return;
  if (m.method === 'Runtime.exceptionThrown') errors.push('スクリプトの実行時エラー: ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('コンソールに出たエラー: ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push('読み込みのエラー: ' + m.params.entry.text + (m.params.entry.url ? ' ' + m.params.entry.url : ''));
});
await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, s);
const loaded = new Promise((res) => { const l = (m) => { if (m.sessionId === s && m.method === 'Page.loadEventFired') { listeners.delete(l); res(); } }; listeners.add(l); });
await send('Page.navigate', { url: pathToFileURL(resolve(page)).href }, s); await loaded; await sleep(1200);
const evaluate = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, s); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
if (ACTION) { await evaluate(ACTION); await sleep(800); }
const BLOCKS = String.raw`(() => {
  const norm = (t) => (t || '').replace(/\s+/g, ' ').trim();
  const sel = 'h1,h2,h3,h4,h5,h6,p,li,figcaption,caption,table,pre,summary,svg,canvas,math[display="block"],label,button,select,output,dt,dd,blockquote';
  const out = [];
  for (const el of document.body.querySelectorAll(sel)) {
    const tag = el.tagName.toLowerCase();
    if (el.closest('svg') && tag !== 'svg') continue;
    if (tag !== 'table' && el.closest('table')) continue;
    if ((tag === 'p' || tag === 'label') && el.closest('li,figcaption,button,summary,label') && el.closest('li,figcaption,button,summary,label') !== el) continue;
    if (tag === 'li' && el.querySelector('li,p')) continue;
    const b = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const hidden = b.width === 0 || b.height === 0 || cs.visibility === 'hidden' || cs.display === 'none';
    let text;
    if (tag === 'svg') {
      const labels = [...el.querySelectorAll('text')].map((t) => norm(t.textContent)).filter(Boolean);
      const kinds = {}; for (const c of el.querySelectorAll('line,path,circle,rect,polyline,polygon,ellipse')) kinds[c.tagName] = (kinds[c.tagName] || 0) + 1;
      text = '図の中の文字: ' + JSON.stringify(labels) + ' / 図形の数: ' + JSON.stringify(kinds) + (el.getAttribute('aria-label') ? ' / 画面に出ない説明(aria-label): ' + el.getAttribute('aria-label') : '');
    } else if (tag === 'canvas') text = '(canvas。中身は画像で確かめる)';
    else if (tag === 'select') text = '選択肢: ' + [...el.options].map((o) => norm(o.textContent)).join(' | ');
    else if (tag === 'table') text = [...el.rows].map((r) => [...r.cells].map((c) => norm(c.innerText)).join(' | ')).join(' ⏎ ');
    else text = norm(el.innerText || el.textContent);
    if (!text && tag !== 'canvas') continue;
    const inDetails = el.closest('details'); const closed = inDetails && !inDetails.open && tag !== 'summary';
    const fig = el.closest('figure'); const figIdx = fig ? [...document.querySelectorAll('figure')].indexOf(fig) + 1 : 0;
    out.push({ tag, top: Math.round(b.top + scrollY), bottom: Math.round(b.bottom + scrollY), left: Math.round(b.left), right: Math.round(b.right), hidden: hidden || !!closed, fig: figIdx, text });
  }
  return { blocks: out, pageHeight: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight) };
})()`;
const { blocks, pageHeight } = await evaluate(BLOCKS);
const lines = ['# 読む順の要素一覧', '', '画面の幅 ' + width + 'px、高さ ' + height + 'px。ページ全体の高さ ' + pageHeight + 'px。', '各行は「番号 [上端–下端 px] 種類: 中身」。縦位置はページの先頭からの距離。', '座標は記録時の値。固定・追従する表示や重なりを含む見え方は、該当位置にスクロールして確かめる。', ''];
let n = 0;
for (const b of blocks) { n++; lines.push('E' + String(n).padStart(3, '0') + ' [' + b.top + '–' + b.bottom + ']' + (b.hidden ? ' (閉じた折りたたみの中、または非表示)' : '') + (b.fig ? ' (図' + b.fig + 'の枠内)' : '') + ' ' + b.tag + ': ' + b.text); }
writeFileSync(join(out, 'blocks.md'), lines.join('\n') + '\n');
const geo = await evaluate("(() => { const vw = document.documentElement.clientWidth; const sw = document.documentElement.scrollWidth; const over = []; if (sw > vw) { for (const el of document.body.querySelectorAll('*')) { const r = el.getBoundingClientRect(); if (r.width > 0 && r.right > vw + 1) { over.push(el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).join('.') : '')); if (over.length >= 8) break; } } } const broken = [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.getAttribute('src')); return { vw, sw, over, broken }; })()");
const CRUSHED = String.raw`(() => {
  // 中身の幅が文字 3 つ分に満たない表のセルで、中身が 3 行以上に折り返され、1 行あたり 2 文字以下しか入っていないものを、列が潰れたセルとして集める。
  const tables = [...document.querySelectorAll('table')];
  const out = [];
  for (const cell of document.querySelectorAll('td,th')) {
    const b = cell.getBoundingClientRect();
    const d = cell.closest('details');
    if (b.width === 0 || b.height === 0 || (d && !d.open)) continue;
    const chars = [...(cell.innerText || '').replace(/\s+/g, '')].length;
    if (chars === 0) continue;
    const cs = getComputedStyle(cell);
    const fs = parseFloat(cs.fontSize);
    const contentWidth = cell.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    // 行数は、文字が描かれた箱の縦の中心を上から並べ、文字の大きさの半分を超えて離れた所で区切って数える。中の要素の箱は行をまたぐので使わない。
    const mids = [];
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const range = document.createRange(); range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (r.width > 0 && r.height > 0) mids.push((r.top + r.bottom) / 2);
    }
    mids.sort((a, b) => a - b);
    let lines = mids.length ? 1 : 0;
    for (let i = 1; i < mids.length; i++) if (mids[i] - mids[i - 1] > fs / 2) lines++;
    if (contentWidth >= fs * 3 || lines < 3 || chars / lines > 2) continue;
    const table = cell.closest('table');
    if (!table) continue;
    out.push({ table: tables.indexOf(table) + 1, top: Math.round(table.getBoundingClientRect().top + scrollY), row: cell.parentElement.rowIndex + 1, nth: cell.cellIndex + 1, width: Math.round(contentWidth), lines, text: (cell.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 20) });
  }
  return out;
})()`;
const crushed = await evaluate(CRUSHED);
const problems = [];
if (geo.sw > geo.vw) problems.push('横のはみ出し: ページの幅 ' + geo.sw + 'px が画面の幅 ' + geo.vw + 'px を超えている。はみ出している要素: ' + geo.over.join(', '));
for (const c of crushed) problems.push('列が潰れた表のセル: ' + c.table + ' 番目の表（縦位置 ' + c.top + 'px）の ' + c.row + ' 行目の ' + c.nth + ' 番目のセル「' + c.text + '」が、中身の幅 ' + c.width + 'px に ' + c.lines + ' 行で折り返されている');
for (const e of errors) problems.push(e);
for (const src of geo.broken) problems.push('表示できない画像: ' + src);
writeFileSync(join(out, 'problems.md'), '# 描画の問題の一覧\n\n画面の幅 ' + width + 'px。\n\n' + (problems.length ? problems.map((p) => '- ' + p).join('\n') : '問題なし') + '\n');
const tiles = Math.ceil(pageHeight / height);
for (let i = 0; i < tiles; i++) {
  const y = i * height; const h = Math.min(height, pageHeight - y);
  const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y, width, height: h, scale: 1 } }, s);
  writeFileSync(join(out, 'screen-' + String(i + 1).padStart(2, '0') + '-y' + y + '-' + (y + h) + '.png'), Buffer.from(data, 'base64'));
}
console.log(JSON.stringify({ blocks: blocks.length, pageHeight, tiles }));
ws.send(JSON.stringify({ id: 0, method: 'Browser.close' })); await sleep(1500); try { proc.kill(); } catch {} try { rmSync(userDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
process.exit(0);

