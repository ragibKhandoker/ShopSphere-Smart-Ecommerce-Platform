import type { AnswerQuestionRequest, AskQuestionRequest, ModerateQuestionRequest, ReportQuestionRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { ANSWER_MAX, ANSWER_MIN, MODERATION_ACTIONS, QUESTION_MAX, QUESTION_MIN } from '../models/ProductQuestion.ts';
import { REPORT_REASONS, REPORT_TARGETS } from '../models/QuestionReport.ts';
import { choice, idInUrl, objectId, optionalInUrl, paging, searchText, withoutTags } from './commonValidator.ts';

// Product Q&A (docs/PRODUCT_QA.md). Who asks, answers or votes always comes from the access token, never
// from here. Everything is shown as plain text: tags are taken out, line breaks kept, other control
// characters become spaces.

/** Text with line breaks, at least `min` and at most `max` characters once tidied. */
const multiline = (label: string, min: number, max: number) => {
  const length = `${label} must be ${min}–${max} characters`;
  return z
    .string(`Write ${label.toLowerCase()}`)
    .overwrite((v) =>
      withoutTags(v)
        .replace(/\r\n?/g, '\n')
        .replace(/[^\P{Cc}\n\t]/gu, ' ')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim(),
    )
    .min(min, length)
    .max(max, length);
};

const productParams = z.object({ productId: idInUrl('Product not found', 'PRODUCT_NOT_FOUND', 404) });
const questionParams = z.object({ questionId: idInUrl('Question not found', 'NOT_FOUND', 404) });

const publicQuery = {
  sort: choice('sort', ['newest', 'oldest', 'answered', 'unanswered'], 'newest'),
  search: searchText,
  ...paging(5, 20),
};

// GET /api/v1/products/:productId/questions?sort=&search=&page=&limit=
export const productQuestionsRequest = { params: productParams, query: z.object(publicQuery) };

// GET /api/v1/products/:productId/questions/search?q=&sort=&page=&limit=  (q is the same as search)
export const searchProductQuestionsRequest = {
  params: productParams,
  query: z
    .object({ ...publicQuery, q: searchText })
    .transform(({ q, search, ...rest }) => ({ ...rest, search: q || search })),
};

// POST /api/v1/products/:productId/questions
export const askQuestionRequest = {
  params: productParams,
  body: z.strictObject({ question: multiline('Your question', QUESTION_MIN, QUESTION_MAX) } satisfies Record<keyof AskQuestionRequest, z.ZodType>),
};

// POST /api/v1/questions/:questionId/helpful
export const helpfulRequest = { params: questionParams };

// POST /api/v1/questions/:questionId/report
export const reportQuestionRequest = {
  params: questionParams,
  body: z.strictObject({
    target: choice('target', REPORT_TARGETS, 'question'),
    reason: z.enum(REPORT_REASONS, `Choose a reason: ${REPORT_REASONS.join(', ')}`),
    note: multiline('The note', 0, 500).optional(),
  } satisfies Record<keyof ReportQuestionRequest, z.ZodType>),
};

// GET /api/v1/questions/my-questions?page=&limit=
export const myQuestionsRequest = { query: z.object(paging(10, 50)) };

// ---------- Seller Center ----------

const sellerQuery = {
  status: choice('status', ['all', 'unanswered', 'answered', 'recent'], 'all'),
  product: optionalInUrl(objectId('product must be a product id').optional()),
  search: searchText,
  sort: choice('sort', ['newest', 'oldest'], 'newest'),
  /** One question, from a notification's link. */
  question: optionalInUrl(objectId('question must be a question id').optional()),
  ...paging(10, 50),
};

// GET /api/v1/seller/questions
export const sellerQuestionsRequest = { query: z.object(sellerQuery) };

// GET /api/v1/seller/questions/unanswered : the same list, unanswered only.
export const unansweredQuestionsRequest = {
  query: z.object(sellerQuery).transform((q) => ({ ...q, status: 'unanswered' as const })),
};

// POST / PUT /api/v1/seller/questions/:questionId/answer, and /api/v1/admin/questions/:questionId/answer
export const answerQuestionRequest = {
  params: questionParams,
  body: z.strictObject({ answer: multiline('The answer', ANSWER_MIN, ANSWER_MAX) } satisfies Record<keyof AnswerQuestionRequest, z.ZodType>),
};

// ---------- Admin ----------

// GET /api/v1/admin/questions?status=&search=&question=&page=&limit=
export const adminQuestionsRequest = {
  query: z.object({
    status: choice('status', ['reported', 'all', 'hidden', 'unanswered'], 'reported'),
    search: searchText,
    question: optionalInUrl(objectId('question must be a question id').optional()),
    ...paging(20, 50),
  }),
};

// PATCH /api/v1/admin/questions/:questionId
export const moderateQuestionRequest = {
  params: questionParams,
  body: z.strictObject({
    action: z.enum(MODERATION_ACTIONS, `action must be one of: ${MODERATION_ACTIONS.join(', ')}`),
    note: multiline('The note', 0, 500).optional(),
  } satisfies Record<keyof ModerateQuestionRequest, z.ZodType>),
};
