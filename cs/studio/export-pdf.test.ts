import { describe, it, expect } from 'vitest';
import { buildPdf, exportPdf, mmToPt, mmToCanvasPx, PDF_MAX_PAGES } from './export-pdf';

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const page = (w: number, h: number) => ({ jpeg, widthPx: 10, heightPx: 10, widthPt: w, heightPt: h });
const text = (u: Uint8Array) => new TextDecoder('latin1').decode(u);

describe('buildPdf', () => {
  it('%PDF 로 시작하고 쪽마다 한 쪽, 쪽 크기를 그대로 담는다', () => {
    const t = text(buildPdf([page(595.276, 841.89), page(841.89, 595.276)]));
    expect(t.startsWith('%PDF-')).toBe(true);
    expect(t.match(/\/Type \/Page \/Parent/g)?.length).toBe(2);
    expect(t).toContain('/Count 2');
    expect(t).toContain('/MediaBox [0 0 595.276 841.89]');
    expect(t).toContain('/MediaBox [0 0 841.89 595.276]');
    expect(t.trimEnd().endsWith('%%EOF')).toBe(true);
  });
  it('xref 오프셋이 실제 객체 위치와 맞다', () => {
    const u = buildPdf([page(100, 200)]);
    const t = text(u);
    const m = /startxref\n(\d+)/.exec(t)!;
    expect(t.slice(Number(m[1]), Number(m[1]) + 4)).toBe('xref');
    const off = Number(/\n(\d{10}) 00000 n \n/.exec(t)![1]);
    expect(t.slice(off, off + 7)).toBe('1 0 obj');
  });
  it('쪽이 없으면 오류', () => { expect(() => buildPdf([])).toThrow(); });
});

describe('쪽 크기 환산', () => {
  it('A4 210mm → 595.276pt, 200dpi 1654px', () => {
    expect(mmToPt(210)).toBeCloseTo(595.276, 2);
    expect(mmToCanvasPx(210)).toBe(1654);
  });
});

describe('exportPdf 상한', () => {
  it('쪽 수가 상한을 넘으면 그리기 전에 오류', async () => {
    const wasm = { pageCount: PDF_MAX_PAGES + 1, getPageInfo: () => { throw new Error('호출되면 안 됨'); }, renderPageSvg: () => '' };
    await expect(exportPdf(wasm)).rejects.toThrow(/쪽 수가 너무 많습니다/);
  });
});
