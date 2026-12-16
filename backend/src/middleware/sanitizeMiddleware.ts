import type { NextFunction, Request, Response } from 'express';
import { fail } from '../utils/apiResponse.ts';

// Request checks against NoSQL injection and prototype pollution (docs/SECURITY.md). Three layers:
//
//   1. rejectUnsafeInput, before every route: refuses what no endpoint accepts and what Zod can't see well:
//      - keys that change JavaScript objects ("__proto__", "constructor", "prototype"), in the body and the URL;
//      - MongoDB operator keys ("$where", "$ne"…) in the query string;
//      - the NUL character in a key, and objects nested deeper than MAX_DEPTH.
//   2. Each endpoint's Zod schema (validateMiddleware.ts): a field that must be text, a number or an id can't be an
//      object, so {"email": {"$ne": null}} gets that field's own error ("Please enter a valid email address").
//   3. After the schema: if a MongoDB operator key is still anywhere in the checked values (a schema that takes
//      free-form objects), the request is refused (findOperator, called by validateRequest).
//
// It refuses rather than silently removing, so the client sees what was wrong, and never echoes the value.
// Text itself is left to the schemas, which turn control characters into spaces where it makes sense.

const MAX_DEPTH = 10;
const PROTOTYPE_KEY = /^(__proto__|constructor|prototype)$/;
const OPERATOR_KEY = /^\$/;

/** Arrays and plain objects only: a Buffer (an uploaded photo) or a Date has nothing to look at. */
const isContainer = (value: unknown): value is Record<string, unknown> => {
  if (Array.isArray(value)) return true;
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Where the first problem is, e.g. "body.items.1.__proto__", or null when there is none. */
export const findUnsafe = (value: unknown, path: string, { operators = false } = {}, depth = 0): string | null => {
  if (!isContainer(value)) return null;
  if (depth >= MAX_DEPTH) return path;
  // Object.keys also lists an own "__proto__" key, which JSON.parse creates.
  for (const key of Object.keys(value)) {
    const at = `${path}.${key}`;
    if (PROTOTYPE_KEY.test(key) || key.includes('\u0000') || (operators && OPERATOR_KEY.test(key))) return at;
    const inner = findUnsafe(value[key], at, { operators }, depth + 1);
    if (inner) return inner;
  }
  return null;
};

/** A MongoDB operator key anywhere in `value` (layer 3). */
export const findOperator = (value: unknown, path: string) => findUnsafe(value, path, { operators: true });

/** 400 naming the field the problem is under: "email" for body.email.$ne, "$where" for ?$where=. */
export const refuseUnsafe = (res: Response, problem: string) => {
  const [, first = problem] = problem.split('.');
  return fail(res, 400, 'VALIDATION_ERROR', 'Request validation failed.', {
    errors: { [first.slice(0, 60)]: 'This field isn’t allowed. Send plain values only.' },
  });
};

/** Layer 1. Goes after express.json(), and after multer for multipart forms. */
export const rejectUnsafeInput = (req: Request, res: Response, next: NextFunction) => {
  const problem = findUnsafe(req.query, 'query', { operators: true }) ?? findUnsafe(req.body, 'body');
  return problem ? refuseUnsafe(res, problem) : next();
};
