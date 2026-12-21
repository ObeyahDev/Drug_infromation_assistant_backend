// Stable error codes shared with the frontend (reference guide, section 5).
export const ERROR_CODES = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  INVALID_CREDENTIALS: 401,
  GOOGLE_TOKEN_INVALID: 401,
  REFRESH_TOKEN_INVALID: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  EMAIL_TAKEN: 409,
  PASSWORD_NOT_SET: 409,
  MESSAGE_IN_PROGRESS: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  RAG_UNAVAILABLE: 502,
  OCR_FAILED: 502,
  GOOGLE_AUTH_DISABLED: 503,
  OCR_DISABLED: 503,
  RAG_TIMEOUT: 504,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface ErrorBody {
  success: false;
  error: { code: ErrorCode; message: string; details: unknown };
}

/** Throw from services/controllers; the error middleware turns it into the standard response. */
export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details: unknown = null,
  ) {
    super(message);
    this.name = "AppError";
    this.status = ERROR_CODES[code];
  }
}

export function errorBody(
  code: ErrorCode,
  message: string,
  details: unknown = null,
): ErrorBody {
  return { success: false, error: { code, message, details } };
}
