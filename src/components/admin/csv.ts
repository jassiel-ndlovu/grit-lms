/**
 * CSV for admin exports, built in the browser from rows a list already
 * loaded (or an export query returned). RFC 4180 quoting, CRLF line ends,
 * a BOM so spreadsheet apps read UTF-8, and cells that start with = + - @
 * (or a tab or carriage return) prefixed with ' so a spreadsheet never runs
 * them as formulas. Pure (scripts/check-admin-ui.ts).
 */

export interface CsvColumn<T> {
  header: string;
  value: (row: T) => string | number | boolean | null | undefined;
}

const FORMULA = /^[=+\-@\t\r]/;

export function csvCell(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (typeof v === "string" && FORMULA.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv<T>(rows: readonly T[], columns: readonly CsvColumn<T>[]): string {
  const lines = [columns.map((c) => csvCell(c.header)).join(",")];
  for (const r of rows) lines.push(columns.map((c) => csvCell(c.value(r))).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}

/** `accounts-2026-12-05.csv`: a safe file name with today's date. */
export function csvFileName(stem: string, now = new Date()): string {
  const safe = stem.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "export";
  return `${safe}-${now.toISOString().slice(0, 10)}.csv`;
}
