import type { ApiErrorCode, ValidationErrors } from '@shopsphere/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type * as z from 'zod';
import { fail } from '../utils/apiResponse.ts';
import { findOperator, refuseUnsafe } from './sanitizeMiddleware.ts';

// Checks a request against a Zod schema before its controller runs (docs/VALIDATION.md):
//
//   router.put('/shop', validateRequest(updateShopRequest), updateShop);   // route
//   const { body } = validated(req, updateShopRequest);                    // controller
//
// The controller only ever sees the checked, cleaned values: never req.body, req.params or req.query.
// This says nothing about who may do what: authMiddleware and authorize stay in charge of that.

/** What one endpoint accepts. Parts that are left out aren't read. */
export interface RequestSchema {
  params?: z.ZodType;
  query?: z.ZodType;
  body?: z.ZodType;
}

/** The cleaned values a schema produces. */
export type Validated<S extends RequestSchema> = {
  [Part in keyof S]: S[Part] extends z.ZodType ? z.output<S[Part]> : undefined;
};

/** For an endpoint whose rules depend on the request, e.g. on the role set by authMiddleware. */
export type SchemaPicker<S extends RequestSchema = RequestSchema> = (req: Request) => S;

type Part = keyof RequestSchema;
// The URL first: when it names nothing that can exist, the body doesn't matter.
const PARTS: readonly Part[] = ['params', 'query', 'body'];

// Kept outside `req`, so a controller can't read the values of a schema its route doesn't check.
const results = new WeakMap<Request, Map<object, unknown>>();

/** How an error names a field: "email", "items.0.quantity". */
const fieldName = (path: PropertyKey[], part: Part) => path.map(String).join('.') || part;

/** Field -> the first thing wrong with it. Never contains what was sent. */
export const fieldErrors = (error: z.ZodError, part: Part = 'body'): ValidationErrors => {
  const errors: ValidationErrors = {};
  const add = (field: string, message: string) => {
    if (!Object.hasOwn(errors, field)) errors[field] = message;
  };
  for (const issue of error.issues) {
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        const field = fieldName([...issue.path, key], part);
        add(field, part === 'query' ? `Unknown filter: ${field}` : `“${field}” can’t be set here`);
      }
    } else if (!issue.path.length && issue.code === 'invalid_type') {
      add(part, 'The request could not be read');
    } else {
      add(fieldName(issue.path, part), issue.message);
    }
  }
  return errors;
};

/** A rule can ask for its own error code and status: see `refuseWith` in commonValidator.ts. */
interface Refusal {
  code: ApiErrorCode;
  status: number;
}

const refusalOf = (issue: z.core.$ZodIssue): Refusal | undefined => {
  const params = issue.code === 'custom' ? (issue.params as Partial<Refusal> | undefined) : undefined;
  return params?.code ? { code: params.code, status: params.status ?? 400 } : undefined;
};

const refuse = (res: Response, part: Part, error: z.ZodError) => {
  const errors = fieldErrors(error, part);
  const [message] = Object.values(errors);
  const refusal = refusalOf(error.issues[0]);
  if (refusal) {
    // "Not found" must look the same whether the id is malformed or simply unknown.
    return fail(res, refusal.status, refusal.code, message, refusal.status === 404 ? {} : { errors });
  }
  return fail(res, 400, part === 'query' ? 'INVALID_QUERY' : 'VALIDATION_ERROR', message, { errors });
};

const VALIDATES = Symbol('validates');

/** The schema a middleware made by validateRequest checks; undefined for any other function. */
export const schemaOf = (handler: unknown) => (handler as { [VALIDATES]?: RequestSchema | SchemaPicker } | undefined)?.[VALIDATES];

/**
 * Answers 400 (or the rule's own status) when the request doesn't match, else keeps the cleaned
 * values for `validated`. Goes after the rate limit, authentication and upload middleware.
 */
export const validateRequest = (schema: RequestSchema | SchemaPicker): RequestHandler => {
  const check = async (req: Request, res: Response, next: NextFunction) => {
    const parts = typeof schema === 'function' ? schema(req) : schema;
    const values: Partial<Record<Part, unknown>> = {};
    for (const part of PARTS) {
      const rules = parts[part];
      if (!rules) continue;
      // Express leaves req.body undefined when nothing was sent.
      const result = await rules.safeParseAsync(req[part] ?? {});
      if (!result.success) return refuse(res, part, result.error);
      // A MongoDB operator key that the schema let through (a free-form object) never reaches a query.
      const operator = findOperator(result.data, part);
      if (operator) return refuseUnsafe(res, operator);
      values[part] = result.data;
    }
    const kept = results.get(req) ?? new Map<object, unknown>();
    results.set(req, kept.set(schema, values));
    next();
  };
  return Object.assign(check, { [VALIDATES]: schema });
};

/** The cleaned values of this request. `schema`: the one its route passes to validateRequest. */
export function validated<S extends RequestSchema>(req: Request, schema: SchemaPicker<S>): Validated<S>;
export function validated<S extends RequestSchema>(req: Request, schema: S): Validated<S>;
export function validated(req: Request, schema: object): unknown {
  const values = results.get(req)?.get(schema);
  // A mistake in the code, not in the request: the route is missing its validateRequest.
  if (!values) throw new Error(`${req.method} ${req.baseUrl}${req.route?.path ?? ''} reads a schema its route doesn't check`);
  return values;
}
