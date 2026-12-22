export type MavrenErrorCode =
  | 'CONFIG_INVALID'
  | 'CONFIG_NOT_FOUND'
  | 'CHAIN_MISMATCH'
  | 'RPC_ERROR'
  | 'NOT_FOUND'
  | 'FIXTURE_MISSING'
  | 'USAGE'
  | 'STORE_ERROR'
  | 'SYNC_ERROR'
  | 'NOTIFY_ERROR';

/** An expected, explainable failure. Anything else is a bug. */
export class MavrenError extends Error {
  readonly code: MavrenErrorCode;

  constructor(code: MavrenErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'MavrenError';
    this.code = code;
  }
}
