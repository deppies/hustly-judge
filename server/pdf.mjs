import { readFile } from 'node:fs/promises';
import { getDocumentProxy } from 'unpdf';
import data from '../mock-data.json' with { type: 'json' };

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_BASE64 = Math.ceil(MAX_BYTES / 3) * 4;
let embeddedFixtures;

function invalid(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

export function useEmbeddedFixtures(files) {
  embeddedFixtures = files;
}

export async function loadFixture(fixtureId) {
  const fixture = Object.hasOwn(data.fixtures, fixtureId) ? data.fixtures[fixtureId] : null;
  if (!fixture) throw invalid(404, 'FIXTURE_NOT_FOUND', 'Không tìm thấy PDF mẫu.');
  const base64 = embeddedFixtures?.[fixtureId] ?? (await readFile(new URL(`../${fixture.path}`, import.meta.url))).toString('base64');
  return { name: fixture.name, base64, pages: fixture.pages };
}

function decode(file) {
  if (!file || typeof file.name !== 'string' || typeof file.base64 !== 'string' || !/\.pdf$/iu.test(file.name)) {
    throw invalid(400, 'PDF_REQUIRED', 'Vui lòng chọn tệp PDF.');
  }
  if (file.base64.length > MAX_BASE64) throw invalid(413, 'PDF_SIZE', 'Tệp PDF vượt giới hạn 2 MiB.');
  const buffer = Buffer.from(file.base64, 'base64');
  if (buffer.length > MAX_BYTES) throw invalid(413, 'PDF_SIZE', 'Tệp PDF vượt giới hạn 2 MiB.');
  if (!buffer.length || buffer.toString('base64') !== file.base64 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw invalid(422, 'PDF_INVALID', 'Tệp không có cấu trúc PDF hợp lệ.');
  }
  return buffer;
}

export async function readPdf(file, { maxPages = 1 } = {}) {
  const bytes = decode(file);
  let document;
  try {
    document = await getDocumentProxy(new Uint8Array(bytes), {
      isEvalSupported: false, stopAtErrors: true, useSystemFonts: false, useWorkerFetch: false,
      disableFontFace: true, verbosity: 0,
    });
    if (document.numPages < 1 || document.numPages > maxPages) {
      throw invalid(422, 'PDF_PAGES', `PDF phải có từ 1 đến ${maxPages} trang.`);
    }
    const pages = [];
    let characters = 0;
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      const text = content.items.map((item) => 'str' in item ? `${item.str}${item.hasEOL ? '\n' : ' '}` : '')
        .join('').normalize('NFC').replace(/[^\S\n]+/gu, ' ').replace(/ *\n */gu, '\n').trim();
      characters += text.length;
      if (characters > 45_000) throw invalid(413, 'PDF_TEXT_SIZE', 'Nội dung PDF vượt giới hạn 45.000 ký tự.');
      pages.push({ page: number, text });
      page.cleanup();
    }
    if (!pages.some((page) => /[\p{L}\p{N}]/u.test(page.text))) {
      throw invalid(422, 'PDF_EMPTY', 'Không tìm thấy văn bản có thể đọc. Hãy xuất lại PDF với lớp văn bản.');
    }
    const safeName = file.name.normalize('NFC').replace(/[\x00-\x1f\x7f\\/]/gu, '').slice(-140) || 'memo.pdf';
    return { name: safeName, base64: file.base64, pages };
  } catch (error) {
    if (Number.isInteger(error?.status) && error.status >= 400) throw error;
    throw invalid(422, 'PDF_INVALID', 'Không đọc được PDF. Hãy kiểm tra tệp và bỏ khóa nếu có.');
  } finally {
    if (document?.loadingTask) await document.loadingTask.destroy().catch(() => {});
  }
}
