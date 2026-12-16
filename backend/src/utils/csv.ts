// CSV for data downloads (RFC 4180): comma-separated, CRLF line ends, UTF-8 with a byte order mark so
// spreadsheet programs read Bangla and the taka sign correctly.
//
// A cell that starts with = + - @ (or a tab / carriage return) is prefixed with an apostrophe: a
// spreadsheet would otherwise run it as a formula ("CSV injection"). Values are the user's own data,
// but a product title or a seller's reply could still have been written by someone else.

export type CsvValue = string | number | boolean | Date | null | undefined;

const FORMULA_START = /^[=+\-@\t\r]/;

export const csvCell = (value: CsvValue): string => {
  if (value === null || value === undefined) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (typeof value === 'string' && FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** The whole file: a header row, then one row per record, in the order of `columns`. */
export const toCsv = <T extends Record<string, CsvValue>>(columns: { key: keyof T & string; label: string }[], rows: T[]): string =>
  '﻿' + [columns.map((c) => csvCell(c.label)), ...rows.map((r) => columns.map((c) => csvCell(r[c.key])))].map((line) => line.join(',')).join('\r\n') + '\r\n';
