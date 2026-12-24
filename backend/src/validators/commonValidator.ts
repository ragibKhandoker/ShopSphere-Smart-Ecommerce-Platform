import type { ApiErrorCode } from '@shopsphere/shared';
import * as z from 'zod';

// Building blocks for the request schemas in this folder (docs/VALIDATION.md).
//
// A field shows the first rule it breaks, so rules go from general to precise: "required" first.
// `overwrite` cleans a value before the rules after it look at it.

export const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Bangladeshi mobile numbers: 01XXXXXXXXX, optionally prefixed with +88 / 88.
export const PHONE_RE = /^(?:\+?88)?01[3-9]\d{8}$/;
// Characters that have no place in a name or an address and are common in injection attempts.
const MARKUP_RE = /[<>{}$]/;

export const PHONE_MESSAGE = 'Please enter a valid Bangladeshi mobile number (e.g. 017XXXXXXXX)';

/** Trimmed, with single spaces. */
export const oneLine = (value: string) => value.trim().replace(/\s+/g, ' ');

// HTML in free text (docs/SECURITY.md). The frontend always shows user text as text (React escapes it) and
// emails escape it too; removing tags here as well keeps stored data clean for any other reader.
const SCRIPT_LIKE_RE = /<(script|style|iframe|object|embed|svg|math|template|noscript)\b[\s\S]*?(<\/\1\s*>|$)/gi;
const COMMENT_RE = /<!--[\s\S]*?(-->|$)/g;
// A tag is "<" + a letter (or "/" + a letter, or "!"), then anything but angle brackets, then ">".
// So "price < 500", "a<3" and "-->" stay as they are.
const TAG_RE = /<\/?[a-z][^<>]*>|<![^<>]*>/gi;

/** Removes HTML tags (and the contents of <script>, <style>, <iframe>…) from a text, keeping everything else. */
export const withoutTags = (value: string) => {
  let text = value;
  // Again until nothing changes, so "<scr<script>ipt>" can't put a tag back together.
  for (let previous = ''; previous !== text; ) {
    previous = text;
    text = text.replace(SCRIPT_LIKE_RE, '').replace(COMMENT_RE, '').replace(TAG_RE, '');
  }
  return text;
};

/** In the options of a rule: the reply gets this code and status instead of 400 VALIDATION_ERROR. */
export const refuseWith = (code: ApiErrorCode, status = 400) => ({ params: { code, status } });

/**
 * For a rule about several fields: it also runs when other fields have problems, so the visitor
 * sees everything at once. Such a rule must cope with fields that are missing or wrong.
 */
export const ALWAYS = {
  when: ({ value }: { value: unknown }) => typeof value === 'object' && value !== null,
};

// ---------- Form fields ----------

/** One line of text within a length, without markup. '' is allowed when `min` is 0. */
export const lineOfText = (label: string, { min = 0, max }: { min?: number; max: number }) => {
  const length = min ? `${label} must be ${min}–${max} characters` : `${label} must be at most ${max} characters`;
  return z
    .string(length)
    .overwrite(oneLine)
    .min(min, length)
    .max(max, length)
    .refine((v) => !MARKUP_RE.test(v), `${label} contains invalid characters`);
};

/** The same, for a box that must be filled in: says so when it is empty. */
export const requiredLine = (label: string, { min, max }: { min: number; max: number }) => {
  const length = `${label} must be ${min}–${max} characters`;
  return z
    .string(`${label} is required`)
    .overwrite(oneLine)
    .min(1, `${label} is required`)
    .min(min, length)
    .max(max, length)
    .refine((v) => !MARKUP_RE.test(v), `${label} contains invalid characters`);
};

/** Text of several lines: tags and control characters are taken out, line breaks kept. '' is allowed when `min` is 0. */
export const plainText = (label: string, min: number, max: number) => {
  const top = max.toLocaleString('en-US');
  const length = min ? `${label} must be ${min}–${top} characters` : `${label} must be at most ${top} characters`;
  return z
    .string(`Write the ${label.toLowerCase()}`)
    .overwrite((v) =>
      withoutTags(v)
        .replace(/\r\n?/g, '\n')
        .replace(/[^\P{Cc}\n\t]/gu, ' ')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim(),
    )
    .min(min, length)
    .max(max, length);
};

export const personName = requiredLine('Full name', { min: 2, max: 60 });

export const email = z
  .string('Email is required')
  .overwrite((v) => v.trim().toLowerCase())
  .min(1, 'Email is required')
  .max(254, 'Please enter a valid email address')
  .regex(EMAIL_RE, 'Please enter a valid email address');

/** A phone number as typed, without its spaces and dashes. Not checked yet. */
export const phoneDigits = (message: string) => z.string(message).overwrite((v) => v.replace(/[\s-]/g, ''));

/** '' when there is none. */
export const optionalPhone = phoneDigits(PHONE_MESSAGE)
  .refine((v) => !v || PHONE_RE.test(v), PHONE_MESSAGE)
  .default('');

/** What a password still lacks, in words. */
export const passwordIssues = (password: string) => {
  const issues: string[] = [];
  if (password.length < 8) issues.push('at least 8 characters');
  if (!/[a-z]/.test(password)) issues.push('a lowercase letter');
  if (!/[A-Z]/.test(password)) issues.push('an uppercase letter');
  if (!/\d/.test(password)) issues.push('a number');
  return issues;
};

/** A password someone is choosing. The message tells what is missing, never what was typed. */
export const newPassword = (required: string) =>
  z
    .string(required)
    .min(1, required)
    .max(128, 'Password must be at most 128 characters')
    .superRefine((value, ctx) => {
      const issues = passwordIssues(value);
      if (issues.length) ctx.addIssue(`Password must contain ${issues.join(', ')}`);
    });

/** The "type it again" box: refine(...samePassword('password', message)). */
export const samePassword = (
  field: string,
  message: string,
): [(form: Record<string, unknown>) => boolean, { error: string; path: string[] } & typeof ALWAYS] => [
  (form) => {
    const [first, second] = [form[field], form.confirmPassword];
    // A missing one already has its own error.
    return !first || !second || first === second;
  },
  { error: message, path: ['confirmPassword'], ...ALWAYS },
];

/** A 6-digit code from an email, with or without spaces and dashes ("123 456"). */
export const emailCode = z
  .string('Enter the 6-digit code from the email')
  .overwrite((v) => v.replace(/[\s-]/g, ''))
  .min(1, 'Enter the 6-digit code from the email')
  .regex(/^\d{6}$/, 'The code is 6 digits');

const isWebUrl = (value: string) => {
  const url = URL.parse(value);
  return url !== null && ['http:', 'https:'].includes(url.protocol);
};

/** An http(s) address. */
export const webLink = (message: string) =>
  z.string(message).overwrite(oneLine).max(500, message).refine(isWebUrl, message);

/** The id of a document, as it appears in a body. */
export const objectId = (message: string) => z.string(message).regex(OBJECT_ID_RE, message).toLowerCase();

/** A number, also when a form sent it as text. Blank text is not a number. */
export const numeric = (message: string) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() ? Number(v) : v), z.number(message));

export const wholeNumber = (min: number, max: number, message: string) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() ? Number(v) : v),
    z.number(message).int(message).min(min, message).max(max, message),
  );

/** true or false, also as text from a form. */
export const flag = (message: string) =>
  z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean(message));

/** Without the fields that were left out, so saving the rest doesn't clear them. */
export const onlySent = <T extends object>(fields: T) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>;

const unreadable = Symbol('unreadable');

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return unreadable;
  }
};

/**
 * A form that may come with files: multipart requests carry the fields as one JSON text, "data", so
 * numbers, lists and true/false keep their types. Plain JSON requests are the fields themselves.
 */
export const formWithFiles = <S extends z.ZodType>(fields: S, message: string) =>
  z.preprocess((body, ctx) => {
    const data = (body as { data?: unknown } | null)?.data;
    if (typeof data !== 'string') return body;
    const value = parseJson(data);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    ctx.addIssue({ code: 'custom', path: ['data'], message });
    return z.NEVER;
  }, fields);

// ---------- URL parameters ----------

/** The id in the URL. `status` 404 answers like an id that doesn't exist. */
export const idInUrl = (message: string, code: ApiErrorCode, status = 400) =>
  z
    .string(message)
    .refine((v) => OBJECT_ID_RE.test(v), { error: message, ...refuseWith(code, status) })
    .toLowerCase();

// ---------- Query strings ----------
// Every value arrives as text. "?page=" counts as not sent. Parameters an endpoint doesn't know are
// left out of the result (trackers add their own to links).

export const optionalInUrl = <S extends z.ZodType>(schema: S) => z.preprocess((v) => (v === '' ? undefined : v), schema);

/** A day, YYYY-MM-DD. */
export const dayInUrl = (name: string) => optionalInUrl(z.iso.date(`${name} must be a date like 2026-12-31`).optional());

/** ?search=: at most 80 characters of it are used. Control characters (the database refuses a NUL)
 *  and several spaces count as one space. */
export const searchText = optionalInUrl(
  z
    .string('search must be a text')
    .transform((v) => v.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 80).trim())
    .default(''),
);

/** One of a fixed list. */
export const choice = <const T extends readonly string[], D extends T[number]>(name: string, options: T, fallback: D) =>
  optionalInUrl(z.enum(options, `${name} must be one of: ${options.join(', ')}`).default(fallback));

/** Several values: ?name=a&name=b or ?name=a,b. Without blanks and repeats; more than `max` are cut off. */
export const listInUrl = (message: string, max: number) =>
  z
    .union([z.string(), z.array(z.string())], message)
    .default([])
    .transform((v) => [...new Set([v].flat().flatMap((text) => text.split(',')).map((text) => text.trim()).filter(Boolean))].slice(0, max));

/** Several of a fixed list. */
export const choices = <T extends string>(name: string, options: readonly T[]) => {
  const message = `${name} must be one or more of: ${options.join(', ')}`;
  return listInUrl(message, 50)
    .refine((list) => list.every((v) => (options as readonly string[]).includes(v)), message)
    .transform((list) => list as T[]);
};

/** A whole number from 1. More than `max` gives `max`, so a link asking for too much still works. */
const countInUrl = (name: string, fallback: number, max: number) => {
  const message = `${name} must be a whole number, 1 or more`;
  return optionalInUrl(
    z
      .string(message)
      .trim()
      .regex(/^0*[1-9]\d*$/, message)
      .transform((v) => Math.min(Number(v), max))
      .default(fallback),
  );
};

/** ?page=&limit= */
export const paging = (defaultLimit: number, maxLimit = 50) => ({
  page: countInUrl('page', 1, 10_000),
  limit: countInUrl('limit', defaultLimit, maxLimit),
});

/** How many documents to skip for a page. */
export const skipFor = ({ page, limit }: { page: number; limit: number }) => (page - 1) * limit;

export const sortOrder = optionalInUrl(z.enum(['asc', 'desc'], 'sortOrder must be asc or desc').optional());
