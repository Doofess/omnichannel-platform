import type ExcelJS from 'exceljs';

export type CellRead =
  | { kind: 'blank' }
  | { kind: 'text'; text: string }
  | { kind: 'number'; value: number }
  | { kind: 'date'; date: Date }
  | { kind: 'error' };

/** Direction marks and the byte-order mark are removed; no-break spaces become spaces; whitespace is collapsed and trimmed. */
export function normaliseText(s: string): string {
  return s
    .replace(/[‎‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/[   ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function textCell(s: string): CellRead {
  const text = normaliseText(s);
  return text === '' ? { kind: 'blank' } : { kind: 'text', text };
}

/**
 * Reads one exceljs cell value. Rich text, formula results and hyperlinks read as their text;
 * a boolean reads as the text `true` or `false` so that the normalisers refuse it.
 */
export function readCell(value: ExcelJS.CellValue | { error: string }): CellRead {
  if (value === null || value === undefined) return { kind: 'blank' };
  if (typeof value === 'string') return textCell(value);
  if (typeof value === 'number') return { kind: 'number', value };
  if (typeof value === 'boolean') return { kind: 'text', text: String(value) };
  if (value instanceof Date) return { kind: 'date', date: value };
  if ('error' in value) return { kind: 'error' };
  if ('richText' in value) return textCell(value.richText.map((part) => part.text).join(''));
  if ('formula' in value || 'sharedFormula' in value) {
    return value.result === undefined ? { kind: 'blank' } : readCell(value.result);
  }
  if ('hyperlink' in value) return readCell(value.text as ExcelJS.CellValue);
  return { kind: 'error' };
}
