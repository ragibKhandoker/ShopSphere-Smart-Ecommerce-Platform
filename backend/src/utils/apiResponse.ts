import type { ApiError, ApiErrorCode, ApiErrorDetails, ValidationErrors } from '@shopsphere/shared';
import type { Response } from 'express';

// How controllers answer, checked against the shared contract (docs/API_CONTRACTS.md).

/**
 * What a controller hands to res.json for the contract type T. The same, except that moments
 * (IsoDate) may still be Dates: JSON writes them as ISO text.
 */
export type BeforeJson<T> = T extends string
  ? '__isoDate' extends keyof T
    ? T | Date
    : T
  : T extends object
    ? { [K in keyof T]: BeforeJson<T[K]> }
    : T;

/** The `res` of a handler that answers with T, or with an error. */
export type Reply<T> = Response<BeforeJson<T> | ApiError>;

/** Every error reply goes through here (or errorMiddleware), so they all look the same. */
export const fail = (res: Response, status: number, code: ApiErrorCode, message: string, details: ApiErrorDetails = {}) => {
  const body: ApiError = { success: false, code, message, ...details };
  return res.status(status).json(body);
};

/** The first problem as the message, and each one under its field's name. */
export const validationError = (res: Response, errors: ValidationErrors, status = 400) =>
  fail(res, status, status === 409 ? 'CONFLICT' : 'VALIDATION_ERROR', Object.values(errors)[0], { errors });
