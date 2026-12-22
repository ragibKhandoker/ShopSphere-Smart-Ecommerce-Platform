import type { ApiErrorCode, ValidationErrors } from '@shopsphere/shared';
import type { NextFunction, Request, Response } from 'express';
import { reportServerError } from '../services/monitoring.ts';
import { fail } from '../utils/apiResponse.ts';

export const notFound = (req: Request, res: Response) => fail(res, 404, 'NOT_FOUND', `Not found: ${req.originalUrl}`);

/** The parts of the errors thrown by Mongoose, MongoDB and Express that are read here. */
interface ThrownError {
  name?: string;
  message?: string;
  code?: unknown;
  type?: string;
  /** Set by Express and its body parsers; `expose`: the message is safe to send. */
  status?: number;
  expose?: boolean;
  errors?: Record<string, { message: string }>;
  keyValue?: Record<string, unknown>;
}

/** Everything that isn't listed here is a bug or an outage: the details go to the log, never to the visitor. */
const describe = (err: ThrownError): { status: number; code: ApiErrorCode; message: string; errors?: ValidationErrors } => {
  if (err.name === 'CastError') return { status: 404, code: 'NOT_FOUND', message: 'Resource not found' };
  if (err.name === 'ValidationError' && err.errors) {
    const errors = Object.fromEntries(Object.entries(err.errors).map(([field, e]) => [field, e.message]));
    return { status: 400, code: 'VALIDATION_ERROR', message: Object.values(errors).join(', '), errors };
  }
  if (err.code === 11000) {
    return { status: 409, code: 'CONFLICT', message: `${Object.keys(err.keyValue ?? {}).join(', ') || 'Value'} already exists` };
  }
  if (err.type === 'entity.too.large') return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'The upload is too large' };
  if (err.type === 'entity.parse.failed') return { status: 400, code: 'BAD_REQUEST', message: 'Request body is not valid JSON' };
  // Other requests Express itself refuses, e.g. a broken %-code in the URL.
  if (err.status && err.status >= 400 && err.status < 500) {
    return { status: err.status, code: 'BAD_REQUEST', message: (err.expose && err.message) || 'The request could not be read' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', message: 'Something went wrong on our side. Please try again in a moment.' };
};

// Express 5 forwards errors thrown in async handlers here automatically. It knows this is an error
// handler by its four parameters.
export const errorHandler = (err: ThrownError, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  const { status, code, message, errors } = describe(err);
  if (status !== 500) return fail(res, status, code, message, errors && { errors });
  // A bug or an outage: logged here, and reported to monitoring when it is on (docs/MONITORING.md). The visitor
  // gets the report's id as a reference only when there is a report to find; otherwise nothing is promised.
  console.error(`[error] ${req.method} ${req.path}:`, err);
  const reference = reportServerError(err, req);
  fail(res, status, code, message, reference ? { reference } : {});
};
