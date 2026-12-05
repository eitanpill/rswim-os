/**
 * Reading the uploaded file into a table of strings: Excel (.xlsx), CSV in UTF-8 or the Windows Hebrew encoding that
 * Excel still saves, with commas, semicolons or tabs, and a Google sheet shared by link (one tab as CSV, or every tab
 * as a workbook for the smart import).
 */
import ExcelJS from 'exceljs';
import { IMPORT_MAX_ROWS, UPLOAD_MAX_BYTES } from '@rswim/contracts';
import { DomainError } from '@rswim/domain-core';
import { shapeSheet } from './layout-policies';

export interface Table {
  headers: string[];
  rows: string[][];
}

/** UTF-8 when it is valid UTF-8, otherwise Windows-1255 (Hebrew Excel's "CSV"). A BOM is dropped. */
export function decodeText(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1255').decode(bytes);
  }
  return text.replace(/^\uFEFF/, '');
}

/** The separator the first line uses most: comma, semicolon or tab. */
function separatorOf(text: string): string {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const counts = [',', ';', '\t'].map((s) => [s, first.split(s).length] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return (counts[0] as readonly [string, number])[0];
}

/** RFC 4180 CSV: quoted fields may hold separators, line breaks and doubled quotes. */
export function parseCsv(text: string): string[][] {
  const sep = separatorOf(text);
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === '') {
      quoted = true;
    } else if (ch === sep) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      out.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    out.push(row);
  }
  return out;
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    if ('richText' in value) return value.richText.map((r) => r.text).join('');
    if ('text' in value) return String(value.text);
    if ('error' in value) return '';
    return '';
  }
  return String(value);
}

async function loadBook(bytes: Uint8Array): Promise<ExcelJS.Workbook> {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    );
  } catch {
    throw new DomainError('imports.errors.unreadable');
  }
  return book;
}

function sheetRows(sheet: ExcelJS.Worksheet): string[][] {
  const out: string[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row, n) => {
    const cells: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      cells[col - 1] = cellText(cell.value).trim();
    });
    out[n - 1] = Array.from(cells, (c) => c ?? '');
  });
  return Array.from(out, (r) => r ?? []);
}

/** The first worksheet of an .xlsx file, as strings (dates as YYYY-MM-DD). */
export async function parseXlsx(bytes: Uint8Array): Promise<string[][]> {
  const sheet = (await loadBook(bytes)).worksheets[0];
  return sheet ? sheetRows(sheet) : [];
}

/** Every visible worksheet of an .xlsx file with its name, as strings. */
export async function parseXlsxSheets(
  bytes: Uint8Array,
): Promise<{ name: string; rows: string[][] }[]> {
  const book = await loadBook(bytes);
  return book.worksheets
    .filter((s) => s.state !== 'hidden' && s.state !== 'veryHidden')
    .map((s) => ({ name: s.name, rows: sheetRows(s) }));
}

/**
 * Rows into a table: the first row with text is the header row, empty rows and empty trailing columns go, and a file
 * too long for one import is refused.
 */
export function toTable(raw: string[][], maxRows: number = IMPORT_MAX_ROWS): Table {
  const rows = raw.map((r) => r.map((c) => (c ?? '').trim()));
  const start = rows.findIndex((r) => r.some(Boolean));
  if (start < 0) throw new DomainError('imports.errors.empty');
  const body = rows.slice(start + 1).filter((r) => r.some(Boolean));
  if (body.length === 0) throw new DomainError('imports.errors.empty');
  if (body.length > maxRows) {
    throw new DomainError('imports.errors.tooManyRows', { max: maxRows });
  }
  const header = rows[start] as string[];
  const width = Math.max(
    ...[header, ...body].map((r) => {
      let w = r.length;
      while (w > 0 && !r[w - 1]) w--;
      return w;
    }),
  );
  const headers = Array.from({ length: width }, (_, i) => header[i] || `#${i + 1}`);
  return { headers, rows: body.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? '')) };
}

/** Reads an uploaded file by its name: .xlsx, or anything else as CSV text. */
export async function readTable(fileName: string, bytes: Uint8Array): Promise<Table> {
  if (/\.xlsx$/i.test(fileName)) return toTable(await parseXlsx(bytes));
  if (/\.(xls|numbers|ods)$/i.test(fileName)) throw new DomainError('imports.errors.format');
  return toTable(parseCsv(decodeText(bytes)));
}

export interface NamedTable {
  /** The worksheet's name in a workbook; null for a CSV file or a Google sheet. */
  sheetName: string | null;
  table: Table;
  /** Each row's number in the sheet (a title above the header and empty seats are not rows of the table). */
  rowNumbers?: number[];
}

/**
 * Reads every sheet of an uploaded file for the smart import: each worksheet of an .xlsx file, or the one table of a
 * CSV, shaped as people keep them (`shapeSheet`: a title above the header, no header row, a roster in sections).
 * Empty sheets are left out; a file with nothing in any sheet is refused. Row limits are checked by the caller across
 * the whole upload.
 */
export async function readSheets(fileName: string, bytes: Uint8Array): Promise<NamedTable[]> {
  if (/\.(xls|numbers|ods)$/i.test(fileName)) throw new DomainError('imports.errors.format');
  const raw = /\.xlsx$/i.test(fileName)
    ? await parseXlsxSheets(bytes)
    : [{ name: null as string | null, rows: parseCsv(decodeText(bytes)) }];
  const out: NamedTable[] = [];
  for (const sheet of raw) {
    const shaped = shapeSheet(sheet.rows);
    // An empty sheet (a cover page, a blank tab) is simply not offered.
    if (!shaped) continue;
    out.push({
      sheetName: sheet.name,
      table: { headers: shaped.headers, rows: shaped.rows },
      rowNumbers: shaped.rowNumbers,
    });
  }
  if (out.length === 0) throw new DomainError('imports.errors.empty');
  return out;
}

/**
 * A Google Sheets share link into its CSV export address (the sheet must be shared "anyone with the link"). Only
 * docs.google.com spreadsheet links are accepted; anything else is null.
 */
export function sheetsCsvUrl(link: string): string | null {
  let u: URL;
  try {
    u = new URL(link.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== 'docs.google.com') return null;
  const m = /^\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/.exec(u.pathname);
  if (!m) return null;
  const gid = /gid=(\d+)/.exec(u.hash + u.search)?.[1];
  return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${gid ? `&gid=${gid}` : ''}`;
}

/**
 * A Google Sheets share link into the export address of the whole workbook as .xlsx, every tab in it (the smart
 * import reads them all). Same rules as `sheetsCsvUrl`.
 */
export function sheetsXlsxUrl(link: string): string | null {
  const csv = sheetsCsvUrl(link);
  return csv ? csv.replace(/\/export\?format=csv.*$/, '/export?format=xlsx') : null;
}

/** A downloaded workbook may be larger than an upload: the server fetches it, and the rows are limited anyway. */
export const SHEET_DOWNLOAD_MAX_BYTES = 20 * 1024 * 1024;

async function download(url: string, fetchImpl: typeof fetch, maxBytes: number) {
  let res: Response;
  try {
    res = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new DomainError('imports.errors.sheetPrivate');
  }
  // A sheet that is not shared by link answers with a sign-in page.
  if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) {
    throw new DomainError('imports.errors.sheetPrivate');
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > maxBytes) throw new DomainError('imports.errors.tooLarge');
  return bytes;
}

/** Downloads a shared Google sheet (the tab the link points at) as CSV. */
export async function fetchSheet(
  link: string,
  fetchImpl: typeof fetch = fetch,
  maxRows: number = IMPORT_MAX_ROWS,
): Promise<Table> {
  const url = sheetsCsvUrl(link);
  if (!url) throw new DomainError('imports.errors.sheetLink');
  const bytes = await download(url, fetchImpl, UPLOAD_MAX_BYTES);
  return toTable(parseCsv(decodeText(bytes)), maxRows);
}

/**
 * Downloads a shared Google sheet with every tab, for the smart import: each visible tab becomes a sheet with its own
 * name (the name often says what it holds, a group or "צוות"), empty tabs are left out.
 */
export async function fetchWorkbook(
  link: string,
  fetchImpl: typeof fetch = fetch,
): Promise<NamedTable[]> {
  const url = sheetsXlsxUrl(link);
  if (!url) throw new DomainError('imports.errors.sheetLink');
  const bytes = await download(url, fetchImpl, SHEET_DOWNLOAD_MAX_BYTES);
  return readSheets('google-sheets.xlsx', bytes);
}
