/**
 * cbEdit v1 export({format:'pdf'}) 구현. WASM 에는 PDF 출력이 없으므로
 * 쪽마다 renderPageSvg → SVG → canvas(200dpi) → JPEG 로 만들어 쪽 크기 그대로 PDF 한 쪽씩 넣는다.
 * 쪽 크기(mm)는 인쇄 경로의 createPrintPage 를 그대로 쓴다. 외부 라이브러리 없이 최소 PDF 를 직접 쓴다.
 */
import { createPrintPage, type PrintPageInfo } from '../../rhwp-studio/src/command/print-pages';

export const PDF_MAX_PAGES = 300;
export const PDF_RENDER_DPI = 200;
const MM_PER_INCH = 25.4;

export interface PdfPageImage { jpeg: Uint8Array; widthPx: number; heightPx: number; widthPt: number; heightPt: number }

export const mmToPt = (mm: number): number => (mm / MM_PER_INCH) * 72;
export const mmToCanvasPx = (mm: number): number => Math.max(1, Math.round((mm / MM_PER_INCH) * PDF_RENDER_DPI));

const enc = new TextEncoder();
const num = (n: number): string => String(Math.round(n * 1000) / 1000);

/** JPEG 쪽들을 한 쪽씩 담은 PDF 바이트를 만든다 */
export function buildPdf(pages: PdfPageImage[]): Uint8Array {
  if (pages.length === 0) throw new Error('PDF 로 만들 쪽이 없습니다');
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;
  const push = (b: Uint8Array | string) => { const u = typeof b === 'string' ? enc.encode(b) : b; chunks.push(u); len += u.length; };
  const obj = (id: number, body: () => void) => { offsets[id] = len; push(`${id} 0 obj\n`); body(); push('\nendobj\n'); };

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const n = pages.length;
  // 번호: 1 카탈로그, 2 쪽 목록, 이후 쪽마다 (쪽, 내용, 이미지) 3개
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`));
  pages.forEach((p, i) => {
    const pg = 3 + i * 3, ct = pg + 1, im = pg + 2;
    obj(pg, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(p.widthPt)} ${num(p.heightPt)}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${ct} 0 R >>`));
    const content = `q ${num(p.widthPt)} 0 0 ${num(p.heightPt)} 0 0 cm /Im0 Do Q`;
    obj(ct, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    obj(im, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${p.widthPx} /Height ${p.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      push(p.jpeg);
      push('\nendstream');
    });
  });
  const total = 3 + n * 3;
  const xref = len;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let id = 1; id < total; id++) push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

export interface PdfExportWasm {
  pageCount: number;
  getPageInfo(i: number): PrintPageInfo;
  renderPageSvg(i: number): string;
}

async function svgToJpeg(svg: string, w: number, h: number): Promise<Uint8Array> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('쪽 SVG 를 그리지 못했습니다')); img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 를 만들지 못했습니다');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); // JPEG 는 투명이 없다
    ctx.drawImage(img, 0, 0, w, h);
    const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
    if (!blob) throw new Error('쪽 이미지를 만들지 못했습니다');
    return new Uint8Array(await blob.arrayBuffer());
  } finally { URL.revokeObjectURL(url); }
}

export async function exportPdf(wasm: PdfExportWasm, max = PDF_MAX_PAGES): Promise<Uint8Array> {
  const count = wasm.pageCount;
  if (!(count > 0)) throw new Error('문서가 로드되지 않았습니다');
  if (count > max) throw new Error(`쪽 수가 너무 많습니다 (${count}쪽, 최대 ${max}쪽)`);
  if (typeof document !== 'undefined' && document.fonts?.ready) await document.fonts.ready; // 글꼴이 로드된 뒤 그린다
  const pages: PdfPageImage[] = [];
  for (let i = 0; i < count; i++) {
    const page = createPrintPage(wasm.renderPageSvg(i), wasm.getPageInfo(i), i);
    const widthPx = mmToCanvasPx(page.widthMm), heightPx = mmToCanvasPx(page.heightMm);
    pages.push({ jpeg: await svgToJpeg(page.svg, widthPx, heightPx), widthPx, heightPx, widthPt: mmToPt(page.widthMm), heightPt: mmToPt(page.heightMm) });
  }
  return buildPdf(pages);
}
