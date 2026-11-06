import postgres from 'postgres';
import { ImportFileError } from './reader.js';

export type CliErrorCode =
  | 'USAGE'
  | 'WRONG_LOGIN'
  | 'CONFIRM_REQUIRED'
  | 'OPERATOR_ID'
  | 'PATH_IN_REPO'
  | 'REPORT_WRITE_FAILED'
  | 'NOT_FOUND'
  | 'CHECKSUM_MISMATCH'
  | 'LOCK_BUDGET'
  | 'IMPORT_ALREADY_EXISTS'
  | 'IMPORT_NOT_VALIDATED'
  | 'IMPORT_APPROVAL_REQUIRED'
  | 'IMPORT_COLLISION'
  | 'IMPORT_STALE'
  | 'IMPORT_INVALID';

/** An error the CLI raises itself. Its message is never printed: only the code and any row numbers are. */
export class ImportCliError extends Error {
  readonly code: CliErrorCode;
  readonly rows: number[];
  constructor(code: CliErrorCode, rows: number[] = []) {
    super(code);
    this.name = 'ImportCliError';
    this.code = code;
    this.rows = rows;
  }
}

/**
 * One error line with no names, phones, client IDs or connection details: a CLI code, an importer file code, a
 * business-rule code (P0001) or a bare SQLSTATE with the constraint name.
 */
export function formatError(err: unknown): string {
  if (err instanceof ImportCliError) {
    return err.rows.length > 0 ? `error ${err.code} rows ${err.rows.join(', ')}` : `error ${err.code}`;
  }
  if (err instanceof ImportFileError) return `error IMPORT_INVALID ${err.code}`;
  if (err instanceof postgres.PostgresError) {
    if (err.code === 'P0001') return `error ${err.message}`;
    const constraint = typeof err.constraint_name === 'string' && err.constraint_name !== '' ? ` ${err.constraint_name}` : '';
    return `error SQLSTATE ${err.code}${constraint}`;
  }
  return 'error unexpected';
}

const USAGE_CODES: readonly CliErrorCode[] = ['USAGE', 'WRONG_LOGIN', 'CONFIRM_REQUIRED', 'OPERATOR_ID', 'PATH_IN_REPO'];

/** 2 for a mistake in how the CLI was called or configured, 1 for everything that failed while running. */
export function exitCodeOf(err: unknown): 1 | 2 {
  return err instanceof ImportCliError && USAGE_CODES.includes(err.code) ? 2 : 1;
}
