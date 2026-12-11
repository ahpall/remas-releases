const MAX_SOURCE_BYTES = 22 * 1024 * 1024;
const MAX_SELECTED_PAGES = 80;
const MIN_SOURCE_TEXT_LENGTH = 80;

function reconstructPageText(items) {
  const lines = new Map();
  for (const item of items || []) {
    if (!item || typeof item.str !== 'string' || !item.str.trim()) continue;
    const transform = item.transform || [];
    const y = Math.round(Number(transform[5]) || 0);
    if (!lines.has(y)) lines.set(y, []);
    lines.get(y).push(item);
  }

  return [...lines.keys()]
    .sort((a, b) => b - a)
    .map((y) => {
      const line = lines.get(y);
      const rtlCount = line.filter((item) => item.dir === 'rtl').length;
      const ltrCount = line.filter((item) => item.dir === 'ltr').length;
      const rtl = rtlCount >= ltrCount;
      line.sort((a, b) => {
        const ax = Number((a.transform || [])[4]) || 0;
        const bx = Number((b.transform || [])[4]) || 0;
        return rtl ? bx - ax : ax - bx;
      });
      return line.map((item) => item.str.trim()).filter(Boolean).join(' ');
    })
    .filter(Boolean)
    .join('\n');
}

function normalizeText(text) {
  return String(text || '')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function selectTextPageRange(text, startPage = 1, endPage = null) {
  const pages = String(text || '').split('\f');
  const start = Number.isInteger(startPage) && startPage > 0 ? startPage : 1;
  const end = Number.isInteger(endPage) && endPage > 0 ? endPage : pages.length;

  if (pages.length === 1 && (start !== 1 || end !== 1)) {
    throw new Error('SOURCE_PAGE_RANGE_UNAVAILABLE: لا توجد حدود صفحات في النص المستخرج؛ اختر ملف PDF قابلًا لقراءة الصفحات.');
  }
  if (end < start || end > pages.length) {
    throw new Error(`INVALID_PAGE_RANGE: نطاق الصفحات (${start}-${end}) خارج الصفحات المتاحة (${pages.length}).`);
  }
  if (end - start + 1 > MAX_SELECTED_PAGES) {
    throw new Error(`PAGE_RANGE_TOO_LARGE: اختر نطاقًا لا يتجاوز ${MAX_SELECTED_PAGES} صفحة.`);
  }

  return {
    text: normalizeText(pages.slice(start - 1, end).join('\n\n')),
    startPage: start,
    endPage: end,
    totalPages: pages.length,
  };
}

async function extractSelectedPdfText(bytes, {
  startPage = 1,
  endPage = null,
  pdfjs = null,
} = {}) {
  if (!bytes || bytes.length < 5 || Buffer.from(bytes).subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('INVALID_SOURCE: المصدر المحدد ليس ملف PDF صالحًا.');
  }
  if (bytes.length > MAX_SOURCE_BYTES) {
    throw new Error('FILE_TOO_LARGE_FOR_EXTRACTION: حجم ملف PDF يتجاوز 22 ميجابايت.');
  }

  const parser = pdfjs || await import('pdfjs-dist/legacy/build/pdf.mjs');
  let document;
  try {
    const data = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    document = await parser.getDocument({
      data,
      isEvalSupported: false,
      useSystemFonts: true,
    }).promise;
  } catch (error) {
    throw new Error(`CORRUPT_SOURCE: تعذر فتح ملف PDF (${String(error && error.message || error).slice(0, 120)}).`);
  }

  try {
    const start = Number.isInteger(startPage) && startPage > 0 ? startPage : 1;
    const end = Number.isInteger(endPage) && endPage > 0 ? endPage : document.numPages;
    if (!Number.isInteger(document.numPages) || document.numPages < 1) {
      throw new Error('INVALID_SOURCE: ملف PDF لا يحتوي على صفحات.');
    }
    if (end < start || end > document.numPages) {
      throw new Error(`INVALID_PAGE_RANGE: نطاق الصفحات (${start}-${end}) خارج الصفحات المتاحة (${document.numPages}).`);
    }
    if (end - start + 1 > MAX_SELECTED_PAGES) {
      throw new Error(`PAGE_RANGE_TOO_LARGE: اختر نطاقًا لا يتجاوز ${MAX_SELECTED_PAGES} صفحة.`);
    }

    const pageTexts = [];
    for (let pageNumber = start; pageNumber <= end; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      pageTexts.push(reconstructPageText(content.items));
      if (typeof page.cleanup === 'function') page.cleanup();
    }

    const text = normalizeText(pageTexts.join('\n\n'));
    if (text.length < MIN_SOURCE_TEXT_LENGTH) {
      throw new Error('SOURCE_TEXT_NOT_FOUND: لم يُستخرج نص كافٍ من الصفحات المحددة؛ قد يكون الملف مصورًا ويحتاج إلى OCR أو نطاق صفحات آخر.');
    }
    return { text, startPage: start, endPage: end, totalPages: document.numPages };
  } finally {
    if (document && typeof document.destroy === 'function') {
      await document.destroy();
    }
  }
}

function assertUsableSourceText(text) {
  const normalized = normalizeText(text);
  if (normalized.length < MIN_SOURCE_TEXT_LENGTH) {
    throw new Error('SOURCE_TEXT_NOT_FOUND: النص المستخرج من المصدر أقصر من أن يدعم شرحًا موثوقًا.');
  }
  return normalized;
}

module.exports = {
  MAX_SELECTED_PAGES,
  MIN_SOURCE_TEXT_LENGTH,
  assertUsableSourceText,
  extractSelectedPdfText,
  reconstructPageText,
  selectTextPageRange,
};
