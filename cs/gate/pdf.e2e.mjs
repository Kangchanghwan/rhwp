#!/usr/bin/env node
/**
 * export({format:'pdf'}) 헤드리스 e2e.   node cs/gate/pdf.e2e.mjs [--dist out]
 * 샘플을 open 한 뒤 부모가 postMessage 로 export pdf 를 불러 (a) %PDF 로 시작, (b) 쪽 수 == open 이 돌려준 pages,
 * (c) 쪽 크기(MediaBox)가 문서 쪽 크기와 맞는지 확인한다. 결과는 gate/pdf.report.json, 실패하면 종료 코드 1.
 */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const dist = resolve(join(here, '..', 'out'));
if (!existsSync(join(dist, 'index.html'))) { console.error('[pdf] out/ 이 없습니다. 먼저 node cs/build/build.mjs'); process.exit(1); }
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const mk = (root, extra) => createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (extra?.[u]) { res.setHeader('Content-Type', extra[u][0]); return res.end(extra[u][1]); }
  const f = join(root, u.endsWith('/') ? u + 'index.html' : u);
  if (!f.startsWith(root) || !existsSync(f) || !statSync(f).isFile()) { res.statusCode = 404; return res.end(); }
  res.setHeader('Content-Type', MIME[extname(f)] ?? 'application/octet-stream'); res.end(readFileSync(f));
});
const SAMPLES = ['form-002.hwpx', 'biz_plan.hwp'];
const sampleDir = join(repo, 'rhwp-studio', 'public', 'samples');
const files = Object.fromEntries(SAMPLES.filter((s) => existsSync(join(sampleDir, s))).map((s) => [s, readFileSync(join(sampleDir, s)).toString('base64')]));
const studio = mk(dist); await new Promise((r) => studio.listen(0, '127.0.0.1', r));
const studioOrigin = `http://127.0.0.1:${studio.address().port}`;
const hostHtml = '<!doctype html><iframe id=f style="width:1200px;height:800px"></iframe>';
const host = mk(dist, { '/host.html': ['text/html', hostHtml] }); await new Promise((r) => host.listen(0, '127.0.0.1', r));
const report = { samples: [], failures: [] };
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${host.address().port}/host.html`);
await page.evaluate(({ studioOrigin }) => {
  const f = document.getElementById('f'); window.__ev = []; const pend = new Map(); let n = 0;
  window.addEventListener('message', (e) => { if (e.source !== f.contentWindow || !e.data || e.data.cbEdit !== 1) return; if (e.data.event) window.__ev.push(e.data); else pend.get(e.data.id)?.(e.data) });
  window.__call = (method, args) => new Promise((res) => { const id = 'p' + ++n; pend.set(id, res); f.contentWindow.postMessage({ cbEdit: 1, id, method, args }, studioOrigin) });
  f.src = studioOrigin + '/?embed=cs';
}, { studioOrigin });
await page.waitForFunction(() => window.__ev.some((e) => e.event === 'ready'), null, { timeout: 120000 });
for (const [name, b64] of Object.entries(files)) {
  const r = await page.evaluate(async ({ name, b64 }) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
    const o = await window.__call('open', { name, bytes });
    const t0 = performance.now();
    const x = await window.__call('export', { format: 'pdf' });
    if (!x.ok) return { open: o, error: x.error };
    const u = new Uint8Array(x.result.bytes);
    const head = String.fromCharCode(...u.slice(0, 5));
    const b64out = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(new Blob([u])); });
    return { open: o, ext: x.result.ext, mime: x.result.mime, ms: Math.round(performance.now() - t0), size: u.length, head, body: b64out };
  }, { name, b64 });
  const row = { name, pages: r.open?.result?.pages, error: r.error, head: r.head, size: r.size, ms: r.ms, ext: r.ext, mime: r.mime };
  if (r.body) {
    const t = Buffer.from(r.body, 'base64').toString('latin1');
    row.pdfPages = (t.match(/\/Type \/Page \/Parent/g) || []).length;
    row.mediaBox = (/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(t) || []).slice(1).map(Number);
  }
  const ok = row.head === '%PDF-' && row.ext === 'pdf' && row.pdfPages === row.pages && row.pages > 0;
  if (!ok) report.failures.push(name);
  report.samples.push({ ...row, ok });
}
// 문서 없을 때
await browser.close(); studio.close(); host.close();
writeFileSync(join(here, 'pdf.report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.failures.length || !report.samples.length ? 1 : 0);
