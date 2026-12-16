#!/usr/bin/env node
/**
 * 휴대폰 텍스트 모드(`?device=phone`) 헤드리스 e2e.
 *   node cs/gate/phone.e2e.mjs [--dist out] [--shots <폴더>]
 *
 * 모바일 에뮬레이션(isMobile, hasTouch, 390x844)으로 iPhone UA 한 번, Android Chrome UA 한 번,
 * 각각 `?embed=cs&device=phone` 과 `?device=phone` 을 열어 아래를 확인한다.
 *  (a) 메뉴줄·도구줄·서식줄·눈금자·사이드 패널이 안 보이고, 허용 밖 명령은 레지스트리에 없다
 *  (b) 문서를 탭하면 입력용 숨은 요소에 포커스가 가고, keyboard.insertText 한 글이 문서 본문에 들어간다
 *  (c) 서식 단축키·막힌 명령 실행·대화상자 단축키·서식 있는 붙여넣기·파일 끌어 놓기가 문서를 바꾸지 않는다
 *      (내보낸 HWPX 의 header.xml·section0.xml 이 그대로). 비교용으로 일반 접속(데스크톱)에서는 같은 키가 서식을 바꾼다.
 *  (d) 표 칸 안 글자 입력이 된다
 *  (e) 내보내기 왕복: 고친 글이 내보낸 파일을 다시 열어도 있다. embed 에서는 Ctrl+S 가 saveRequest 를 보낸다
 * device=phone 이 없을 때의 변화 없음은 기존 게이트(gate/run.mjs)와 단위 시험이 본다.
 * 결과: gate/phone.report.json, 실패하면 종료 코드 1.
 */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { dirname, join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const dist = resolve(opt('--dist') ?? join(here, '..', 'out'));
const shotsDir = opt('--shots');
if (shotsDir) mkdirSync(shotsDir, { recursive: true });
if (!existsSync(join(dist, 'index.html'))) { console.error('[phone] out/ 이 없습니다. 먼저 node cs/build/build.mjs'); process.exit(1); }

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const server = createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = join(dist, p);
  if (!f.startsWith(dist) || !existsSync(f) || !statSync(f).isFile()) { res.statusCode = 404; return res.end(); }
  res.setHeader('Content-Type', MIME[extname(f)] ?? 'application/octet-stream');
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const SAMPLE = 'form-002.hwpx';
const sampleB64 = readFileSync(join(repo, 'rhwp-studio', 'public', 'samples', SAMPLE)).toString('base64');

const DEVICES = {
  iphone: {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
  },
  android: {
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
    platform: 'Linux armv81',
  },
};
// 화면에 보여서는 안 되는 요소
const HIDDEN = ['#studio-header', '#menu-bar', '#icon-toolbar', '#style-bar', '#ruler-corner', '#h-ruler', '#v-ruler', '#side-panel-host'];
// 사람이 누를 수 있는 서식·삽입·쪽·대화상자 단축키 (Ctrl 은 Control)
const BLOCKED_KEYS = [
  'Control+b', 'Control+i', 'Control+u', 'Alt+l', 'Alt+t', 'F6', 'F7', 'Control+Enter', 'Control+Shift+Enter',
  'Control+Shift+l', 'Control+Shift+m', 'Alt+Shift+c', 'Alt+Shift+h', 'Alt+Shift+d', 'Control+]', 'Control+[',
  'Alt+Shift+e', 'Alt+Shift+r', 'Alt+Shift+j', 'Alt+Shift+k', 'Alt+Shift+n', 'Alt+Shift+w', 'Alt+Shift+a', 'Alt+Shift+z',
  'Control+f', 'Control+F2', 'Alt+g', 'Alt+F10', 'Alt+c', 'Alt+n', 'Control+o', 'Control+p', 'Control+Shift+s',
  'Alt+Enter', 'Alt+Delete', 'Control+Alt+Enter', 'Control+Shift+h', 'Alt+Shift+v',
];
// 명령 실행(automation.execute)으로 와도 아무 일도 없어야 하는 것
const BLOCKED_COMMANDS = [
  'format:bold', 'format:italic', 'format:underline', 'format:char-shape', 'format:para-shape', 'format:style-dialog',
  'format:align-center', 'format:font-size-increase', 'format:object-properties', 'insert:table', 'insert:picture',
  'insert:shape', 'insert:field', 'insert:symbols', 'insert:bookmark', 'insert:hyperlink', 'table:insert-row-col',
  'table:delete-row-col', 'table:merge-cells', 'table:block-sum', 'page:break', 'page:column-break', 'page:setup',
  'file:page-setup', 'file:open', 'file:new-doc', 'file:save-as', 'file:print', 'edit:find', 'edit:goto',
  'edit:format-copy', 'edit:format-paste', 'edit:compare-documents', 'field:edit', 'field:remove', 'view:zoom-in',
];
const ALLOWED = ['edit:undo', 'edit:redo', 'edit:cut', 'edit:copy', 'edit:paste', 'edit:delete', 'edit:select-all', 'file:save'];

const report = { startedAt: new Date().toISOString(), dist, runs: {}, passed: 0, failed: 0, failures: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`시간 초과 ${ms}ms: ${what}`)), ms))]);

// ── 내보낸 HWPX 읽기 (header.xml, section0.xml 비교용)
function unzipEntry(buf, name) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    if (buf.toString('utf8', p + 46, p + 46 + nlen) === name) {
      const data = buf.subarray(local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28) + csize);
      return (method === 0 ? data : inflateRawSync(data)).toString('utf8');
    }
    p += 46 + nlen + xlen + clen;
  }
  return null;
}

const browser = await chromium.launch({ headless: true });

async function openRun(label, deviceKey, query, { mobile = true } = {}) {
  const dev = DEVICES[deviceKey];
  const ctx = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: dev.userAgent }
    : { viewport: { width: 1280, height: 900 } });
  if (mobile) await ctx.addInitScript((platform) => { Object.defineProperty(Navigator.prototype, 'platform', { get: () => platform }); }, dev.platform);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
  const steps = {};
  const rec = (name, pass, detail) => {
    steps[name] = { pass: !!pass, ...(detail ? { detail } : {}) };
    report[pass ? 'passed' : 'failed']++;
    if (!pass) report.failures.push(`${label} ${name}: ${JSON.stringify(detail ?? {}).slice(0, 300)}`);
    console.log(`${pass ? 'PASS' : 'FAIL'} [${label}] ${name}`, pass ? '' : JSON.stringify(detail ?? {}).slice(0, 300));
  };
  await page.goto(base + query, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.rhwpStudio?.csAgentTools && window.rhwpStudio?.automation, null, { timeout: 60000 });
  const isEmbed = query.includes('embed=cs');
  if (isEmbed) await page.waitForFunction(() => window.rhwpStudio.cs, null, { timeout: 30000 });

  const load = (b64, name) => within(page.evaluate(async ({ b64, name, embed }) => {
    const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    if (embed) { await window.rhwpStudio.cs.ready; return { ok: true, ...(await window.rhwpStudio.cs.open(name, u)) }; }
    return await window.rhwpStudio.csAgentTools.loadDocument(u, name);
  }, { b64, name, embed: isEmbed }), 90000, 'load');
  let lr = null;
  for (let i = 0; i < 20; i++) { try { lr = await load(sampleB64, SAMPLE); if (lr?.ok) break; } catch (e) { lr = { ok: false, error: String(e) }; } await sleep(500); }
  await sleep(1200);
  if (!lr?.ok) throw new Error(`${label}: 문서 열기 실패 ${JSON.stringify(lr)}`);

  const call = (tool, a) => page.evaluate(({ tool, a }) => window.hwpAgent.callTool(tool, a), { tool, a });
  const bodyText = async () => {
    const r = await call('read_paragraphs', { section: 0, from: 0, count: 200 });
    return (r.result?.paragraphs ?? []).map((p) => p.text ?? '').join('\n');
  };
  const tablesText = async () => {
    const l = await call('list_tables', {});
    const n = (l.result?.tables ?? l.result ?? []).length ?? 0;
    let all = '';
    for (let t = 0; t < n; t++) all += JSON.stringify((await call('read_table', { table: t })).result ?? {});
    return { n, all };
  };
  // 본문 문단 + 모든 표 칸 (이 샘플은 본문 글이 표 칸 안에 있다)
  const allText = async () => (await bodyText()) + '\n' + (await tablesText()).all;
  const exportHwpx = async () => {
    const b64 = await page.evaluate(async () => {
      const r = await window.rhwpStudio.csAgentTools.exportDocument('hwpx');
      if (!r.ok) return null;
      let s = ''; const b = r.result.bytes; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
      return btoa(s);
    });
    if (!b64) return null;
    const buf = Buffer.from(b64, 'base64');
    return { header: unzipEntry(buf, 'Contents/header.xml'), section: unzipEntry(buf, 'Contents/section0.xml'), b64 };
  };
  const dialogs = () => page.evaluate(() => Array.from(document.querySelectorAll('.modal-overlay, .dialog-wrap, .dialog-title')).map((e) => e.className + ':' + (e.textContent || '').slice(0, 20)));
  const shot = async (name) => { if (shotsDir) await page.screenshot({ path: join(shotsDir, name) }); };
  return { page, ctx, rec, errors, call, bodyText, allText, tablesText, exportHwpx, dialogs, shot, isEmbed, steps };
}

async function phoneRun(label, deviceKey, query, opts = {}) {
  const h = await openRun(label, deviceKey, query);
  const { page, rec, errors, bodyText, allText, tablesText, exportHwpx, dialogs, shot, isEmbed } = h;
  const MARK = '한글 입력 시험';
  const CELL = '칸 입력 시험';
  const PASTE = '붙임 시험';
  const stripLayout = (x) => x.replace(/<hp:linesegarray>[\s\S]*?<\/hp:linesegarray>/g, '');
  const stripSizes = (x) => stripLayout(x).replace(/<hp:(sz|cellSz) [^>]*\/>/g, '<hp:$1/>');
  const diffOf = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return { i, base: a.slice(Math.max(0, i - 200), i + 300), after: b.slice(Math.max(0, i - 200), i + 300) }; };
  try {
    await shot(opts.shotOpened ?? `${label}-opened.png`);
    // (a) 화면
    const hid = await page.evaluate((sels) => sels.map((s) => { const e = document.querySelector(s); if (!e) return [s, 'missing']; const r = e.getBoundingClientRect(); return [s, getComputedStyle(e).display, Math.round(r.width * r.height)]; }), HIDDEN);
    const shown = hid.filter(([, d, a]) => d !== 'none' && a > 0);
    const sc = await page.evaluate(() => { const r = document.getElementById('scroll-container').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; });
    const statusVisible = await page.evaluate(() => Array.from(document.querySelectorAll('#status-bar > *')).filter((e) => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0).map((e) => e.id || e.className));
    const cmds = await page.evaluate(() => window.rhwpStudio.automation.listCommands().map((c) => c.id));
    const extra = cmds.filter((id) => !ALLOWED.includes(id));
    const dropDisplay = await page.evaluate(() => !!document.getElementById('cs-ai-handoff') && getComputedStyle(document.getElementById('cs-ai-handoff')).display !== 'none');
    rec('a_화면', shown.length === 0 && sc.w === 390 && sc.h >= 780 && extra.length === 0 && !dropDisplay,
      { shown, scroll: sc, statusVisible, registeredExtra: extra, registered: cmds.length });

    // (b) 탭 → 포커스 → 입력
    const base0 = await exportHwpx();
    await page.touchscreen.tap(200, 298);
    await sleep(400);
    const focus = await page.evaluate(() => { const a = document.activeElement; return { label: a?.getAttribute?.('aria-label'), tag: a?.tagName, ce: a?.isContentEditable }; });
    await page.keyboard.insertText(MARK);
    await sleep(500);
    const body = await allText();
    // 입력한 글만 더해졌는지: 글을 빼면 처음 문서와 같아야 한다(굵게 같은 서식·다른 글자가 따라 들어오지 않았다). 칸 크기·줄 배치 계산값은 제외
    const typed = await exportHwpx();
    const typedOnly = stripSizes(typed.section).split(MARK).join('') === stripSizes(base0.section) && typed.header === base0.header && typed.section.split(MARK).length === 2;
    rec('b_탭과_입력', focus.label === '문서 편집 입력' && body.includes(MARK) && typedOnly,
      { focus, found: body.includes(MARK), typedOnly, diffAt: typedOnly ? null : diffOf(stripSizes(base0.section), stripSizes(typed.section).split(MARK).join('')) });
    await shot(opts.shotTyped ?? `${label}-typed.png`);

    // (d) 표 칸 글자
    await page.touchscreen.tap(170, 247);
    await sleep(400);
    await page.keyboard.insertText(CELL);
    await sleep(500);
    const tb = await tablesText();
    rec('d_표칸_입력', tb.all.includes(CELL), { tables: tb.n, inTable: tb.all.includes(CELL) });

    // (c) 서식·막힌 명령이 문서를 바꾸지 않는다
    const base = await exportHwpx();
    const textBeforeKeys = await allText();
    await page.touchscreen.tap(200, 298);
    await sleep(300);
    await page.keyboard.press('Control+a');
    for (const k of BLOCKED_KEYS) { await page.keyboard.press(k); await sleep(30); }
    const cmdResults = await page.evaluate((ids) => ids.map((id) => { try { const r = window.rhwpStudio.automation.execute(id); return [id, !!(r && r.ok)]; } catch { return [id, false]; } }), BLOCKED_COMMANDS);
    const ranOk = cmdResults.filter(([, ok]) => ok).map(([id]) => id);
    // 키·명령 직후: 아무것도 바뀌지 않아야 한다(줄 배치 계산값 linesegarray 만 빼고 글자·개체 크기·서식 속성 참조까지 그대로)
    const afterKeys = await exportHwpx();
    const textAfterKeys = await allText();
    const sameTextKeys = textBeforeKeys === textAfterKeys; // 막은 단축키가 글자로 들어가지 않았다
    const dlgKeys = await dialogs();
    const sameHeaderKeys = base.header === afterKeys.header;
    const sameSectionKeys = stripLayout(base.section) === stripLayout(afterKeys.section);
    rec('c_서식·명령_무효', ranOk.length === 0 && sameTextKeys && sameHeaderKeys && sameSectionKeys && dlgKeys.length === 0,
      { commandsRan: ranOk, sameText: sameTextKeys, textDiff: sameTextKeys ? null : diffOf(textBeforeKeys, textAfterKeys), sameHeader: sameHeaderKeys, sameSection: sameSectionKeys, diffAt: sameSectionKeys ? null : diffOf(stripLayout(base.section), stripLayout(afterKeys.section)), dialogs: dlgKeys, keys: BLOCKED_KEYS.length, commands: BLOCKED_COMMANDS.length });
    // 서식 있는 붙여넣기 → 글자만 들어간다 / 그림 파일 끌어 놓기 → 무시
    await page.keyboard.press('Escape');
    await page.touchscreen.tap(200, 298);
    await sleep(300);
    const tablesBefore = (await tablesText()).n;
    await page.evaluate((t) => {
      const ta = document.querySelector('[aria-label="문서 편집 입력"]');
      const dt = new DataTransfer();
      dt.setData('text/html', '<table><tr><td><b>HTMLCELL</b></td></tr></table>');
      dt.setData('text/plain', t);
      ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, PASTE);
    await sleep(500);
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'x.png', { type: 'image/png' }));
      document.getElementById('scroll-container').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await sleep(500);
    const afterPaste = await allText();
    const tablesAfter = (await tablesText());
    const after = await exportHwpx();
    const dlg = await dialogs();
    // 붙여넣은 글 때문에 칸 줄 수가 늘면 표·칸 크기(hp:sz, hp:cellSz)가 다시 계산된다(렌더 폭·글꼴에 따라 다름).
    // 그래서 이 단계에서는 그 크기 값만 더 뺀다. 개체 크기를 바꾸는 키·명령은 위의 엄격 비교가 잡는다.
    const normPaste = (x) => stripSizes(x).split(PASTE).join('');
    const pasteSameHeader = afterKeys.header === after.header;
    const pasteSameSection = normPaste(afterKeys.section) === normPaste(after.section);
    const picsAfter = (after.section.match(/<hp:pic[ >]/g) || []).length;
    const picsBefore = (afterKeys.section.match(/<hp:pic[ >]/g) || []).length;
    rec('c_붙여넣기는_글자만', afterPaste.includes(PASTE) && !tablesAfter.all.includes('HTMLCELL') && tablesAfter.n === tablesBefore && pasteSameHeader && pasteSameSection && picsAfter === picsBefore && dlg.length === 0,
      { plainIn: afterPaste.includes(PASTE), htmlCell: tablesAfter.all.includes('HTMLCELL'), tablesBefore, tablesAfter: tablesAfter.n, pasteSameHeader, pasteSameSection, picsBefore, picsAfter, dialogs: dlg,
        diffAt: pasteSameSection ? null : diffOf(normPaste(afterKeys.section), normPaste(after.section)) });

    // 컨텍스트 메뉴: 허용 항목만
    const menu = await page.evaluate(() => {
      const el = document.elementFromPoint(200, 298) ?? document.body;
      el.dispatchEvent(new MouseEvent('contextmenu', { clientX: 200, clientY: 298, bubbles: true, cancelable: true }));
      const items = Array.from(document.querySelectorAll('.context-menu .md-item')).map((e) => e.dataset.cmd);
      const seps = Array.from(document.querySelectorAll('.context-menu .md-sep')).length;
      return { items, seps };
    });
    rec('c_컨텍스트메뉴', menu.items.every((id) => ALLOWED.includes(id)), menu);
    await page.keyboard.press('Escape');

    // (e) 내보내기 왕복
    const state1 = await page.evaluate(() => (window.rhwpStudio.cs ? window.rhwpStudio.cs.state() : null));
    const exp = await exportHwpx();
    const round = await page.evaluate(async ({ b64, embed }) => {
      const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const r = embed ? await window.rhwpStudio.cs.open('rt.hwpx', u) : await window.rhwpStudio.csAgentTools.loadDocument(u, 'rt.hwpx');
      return r;
    }, { b64: exp.b64, embed: isEmbed });
    await sleep(1000);
    const reopened = await allText();
    const reopenedTables = await tablesText();
    rec('e_내보내기_왕복', (round?.ok !== false) && reopened.includes(MARK) && reopenedTables.all.includes(CELL) && (!state1 || state1.dirty === true),
      { state: state1, markKept: reopened.includes(MARK), cellKept: reopenedTables.all.includes(CELL), bytes: exp.b64.length });
    rec('페이지_오류_없음', errors.length === 0, { errors });
  } catch (e) {
    rec('예외', false, { error: String(e && e.stack || e).slice(0, 500) });
  } finally {
    await h.ctx.close();
  }
}

// embed 의 saveRequest: Ctrl+S 가 내려받기 없이 saveRequest 를 보낸다
async function embedSaveRequest(label, deviceKey) {
  const h = await openRun(label, deviceKey, '?embed=cs&device=phone');
  try {
    await h.page.evaluate(() => { window.__saveReq = []; window.rhwpStudio.cs.on((e) => window.__saveReq.push(e.event)); });
    const downloads = [];
    h.page.on('download', (d) => downloads.push(d.suggestedFilename()));
    await h.page.touchscreen.tap(200, 298);
    await sleep(300);
    await h.page.keyboard.press('Control+s');
    await sleep(600);
    const ev = await h.page.evaluate(() => window.__saveReq);
    h.rec('e_embed_saveRequest', ev.includes('saveRequest') && downloads.length === 0, { events: ev, downloads });
  } catch (e) { h.rec('예외', false, { error: String(e).slice(0, 400) }); } finally { await h.ctx.close(); }
}

// 비교: 같은 키가 일반 접속에서는 서식을 바꾼다 (시험이 변화를 알아보는지)
async function desktopControl() {
  const h = await openRun('control-desktop', 'iphone', '?', { mobile: false });
  try {
    await h.page.mouse.click(400, 300);
    await sleep(300);
    const base = await h.exportHwpx();
    await h.page.keyboard.press('Control+a');
    await h.page.keyboard.press('Control+b');
    await sleep(300);
    const after = await h.exportHwpx();
    h.rec('control_일반접속은_서식이_바뀐다', base.header !== after.header || base.section !== after.section, { headerChanged: base.header !== after.header, sectionChanged: base.section !== after.section });
    const visible = await h.page.evaluate(() => ['#menu-bar', '#icon-toolbar', '#style-bar'].map((s) => getComputedStyle(document.querySelector(s)).display));
    h.rec('control_일반접속은_도구줄이_보인다', visible.every((d) => d !== 'none'), { visible });
  } catch (e) { h.rec('예외', false, { error: String(e).slice(0, 400) }); } finally { await h.ctx.close(); }
}

// 그림 선택: 탭·클릭으로 그림을 고르고 방향키·Delete·끌기를 해도 그림이 그대로여야 한다.
// 비교용으로 일반 접속에서는 같은 동작이 그림을 지운다(시험이 변화를 알아보는지).
async function pictureGuard(label, deviceKey, query, { mobile, expectDeleted }) {
  const h = await openRun(label, deviceKey, query, { mobile });
  const { page } = h;
  try {
    const ins = await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 120; c.height = 80;
      const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, 120, 80); g.fillStyle = '#fff'; g.fillRect(20, 20, 40, 40);
      const b64 = c.toDataURL('image/png').split(',')[1];
      return await window.hwpAgent.callTool('insert_picture', { position: 'end', widthMm: 40 }, { picture: { dataBase64: b64 } });
    });
    await sleep(800);
    await page.evaluate(() => document.getElementById('scroll-container').scrollTo(0, 1e7));
    await sleep(500);
    const findRed = async () => {
      const b64 = (await page.screenshot({ type: 'png' })).toString('base64');
      return page.evaluate(async (b64) => {
        const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
        for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
          const i = (y * c.width + x) * 4;
          if (Math.abs(d[i] - 204) < 12 && Math.abs(d[i + 1] - 51) < 12 && Math.abs(d[i + 2] - 51) < 12) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        }
        const k = c.width / innerWidth;
        return x1 < 0 ? null : { x: Math.round((x0 + x1) / 2 / k), y: Math.round((y0 + y1) / 2 / k) };
      }, b64);
    };
    const picCount = async () => ((await h.exportHwpx()).section.match(/<hp:pic[ >]/g) || []).length;
    const before = await picCount();
    const pos = await findRed();
    let moved = false;
    if (pos) {
      if (mobile) await page.touchscreen.tap(pos.x, pos.y); else await page.mouse.click(pos.x, pos.y);
      await sleep(400);
      // 끌기(이동·크기 조절 길)
      await page.mouse.move(pos.x, pos.y); await page.mouse.down(); await page.mouse.move(pos.x + 40, pos.y + 90, { steps: 6 }); await page.mouse.up();
      await sleep(300);
      const now = await findRed();
      moved = !now || Math.abs(now.x - pos.x) > 3 || Math.abs(now.y - pos.y) > 3;
      for (const k of ['ArrowRight', 'Shift+ArrowRight', 'Backspace', 'Delete']) { await page.keyboard.press(k); await sleep(150); }
    }
    const after = await picCount();
    const ok = expectDeleted ? (before === 1 && after === 0) : (before === 1 && after === 1 && !moved);
    h.rec(expectDeleted ? 'control_일반접속은_그림이_지워진다' : 'c_그림_선택_무효', ok && ins?.ok, { inserted: ins?.ok, found: !!pos, before, after, moved });
  } catch (e) { h.rec('예외', false, { error: String(e && e.stack || e).slice(0, 400) }); } finally { await h.ctx.close(); }
}

const deadline = setTimeout(() => { console.error('[phone] 전체 제한 시간 초과'); process.exit(1); }, 420_000);
try {
  await phoneRun('iphone-embed', 'iphone', '?embed=cs&device=phone', { shotOpened: 'hwp-phone-1-opened.png', shotTyped: 'hwp-phone-2-typed.png' });
  await phoneRun('iphone-direct', 'iphone', '?device=phone');
  await phoneRun('android-embed', 'android', '?embed=cs&device=phone');
  await phoneRun('android-direct', 'android', '?device=phone');
  await embedSaveRequest('android-embed-save', 'android');
  await pictureGuard('iphone-picture', 'iphone', '?embed=cs&device=phone', { mobile: true, expectDeleted: false });
  await pictureGuard('android-picture', 'android', '?device=phone', { mobile: true, expectDeleted: false });
  await pictureGuard('control-picture', 'android', '?', { mobile: true, expectDeleted: true });
  await desktopControl();
} catch (e) {
  report.failed++; report.failures.push(`예외: ${String(e && e.stack || e).slice(0, 500)}`);
}
clearTimeout(deadline);
report.finishedAt = new Date().toISOString();
report.ok = report.failed === 0;
writeFileSync(join(here, 'phone.report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`[phone] ${report.ok ? '통과' : '실패'} 통과 ${report.passed} / 실패 ${report.failed} (gate/phone.report.json)`);
for (const f of report.failures) console.log(`[phone]  - ${f}`);
await browser.close();
server.close();
process.exit(report.ok ? 0 : 1);
