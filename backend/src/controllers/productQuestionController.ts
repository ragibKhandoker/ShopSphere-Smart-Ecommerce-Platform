import type {
  AdminQuestionsResponse,
  AnswerQuestionResponse,
  ApiOk,
  AskQuestionResponse,
  HelpfulResponse,
  ModerateQuestionResponse,
  MyQuestionsResponse,
  ProductQuestionsResponse,
  QuestionModerationAction,
  SellerQuestionsResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { audit } from '../services/auditLog.ts';
import {
  adminQuestions,
  answerQuestion,
  askQuestion,
  moderateQuestion,
  myQuestions,
  productQuestions,
  reportQuestion,
  sellerQuestions,
  toggleHelpful,
  type Answerer,
} from '../services/productQuestions.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import {
  adminQuestionsRequest,
  answerQuestionRequest,
  askQuestionRequest,
  helpfulRequest,
  moderateQuestionRequest,
  myQuestionsRequest,
  productQuestionsRequest,
  reportQuestionRequest,
  searchProductQuestionsRequest,
  sellerQuestionsRequest,
  unansweredQuestionsRequest,
} from '../validators/productQuestionValidator.ts';

// Product Q&A (docs/PRODUCT_QA.md). The signed-in account always comes from the access token (authMiddleware).

const me = (req: Request) => (req as Request & { user: AuthUser }).user;
const viewer = (req: Request) => (req as Request & { user?: AuthUser }).user?.id ?? null;

const notOnSale = (res: Response) => fail(res, 404, 'PRODUCT_NOT_FOUND', 'This product is not available, so its questions can’t be shown');

// ---------- Customers ----------

// GET /api/v1/products/:productId/questions?sort=&search=&page=&limit=   (anyone; signed in: votedByMe, mine)
export const getProductQuestions = async (req: Request, res: Reply<ProductQuestionsResponse>) => {
  const { params, query } = validated(req, productQuestionsRequest);
  const result = await productQuestions(params.productId, viewer(req), query);
  if (!result) return notOnSale(res);
  res.json({ success: true, ...result });
};

// GET /api/v1/products/:productId/questions/search?q=
export const searchProductQuestions = async (req: Request, res: Reply<ProductQuestionsResponse>) => {
  const { params, query } = validated(req, searchProductQuestionsRequest);
  const result = await productQuestions(params.productId, viewer(req), query);
  if (!result) return notOnSale(res);
  res.json({ success: true, ...result });
};

// POST /api/v1/products/:productId/questions   { question }   customers only
export const postQuestion = async (req: Request, res: Reply<AskQuestionResponse>) => {
  const { params, body } = validated(req, askQuestionRequest);
  const result = await askQuestion(me(req).id, params.productId, body.question);
  if ('problem' in result) {
    switch (result.problem) {
      case 'product_unavailable':
        return fail(res, 404, 'PRODUCT_NOT_FOUND', 'This product is not available, so it can’t take questions');
      case 'own_product':
        return fail(res, 403, 'FORBIDDEN', 'You can’t ask about your own product');
      case 'duplicate':
        return fail(res, 409, 'CONFLICT', 'You already asked this question about this product');
      case 'too_many_pending':
        return fail(res, 409, 'CONFLICT', 'You have several questions about this product waiting for an answer. Please wait for the seller to answer them first.');
      case 'spam':
        return fail(res, 400, 'VALIDATION_ERROR', 'Your question looks like spam. Please ask about the product without links or repeated characters.', {
          errors: { question: 'Please ask about the product without links or repeated characters' },
        });
    }
  }
  res.status(201).json({ success: true, message: 'Your question was sent. You’ll be notified when it’s answered.', question: result.question });
};

// POST /api/v1/questions/:questionId/helpful   turns the vote on or off
export const postHelpful = async (req: Request, res: Reply<HelpfulResponse>) => {
  const result = await toggleHelpful(me(req).id, validated(req, helpfulRequest).params.questionId);
  if (!result) return fail(res, 404, 'NOT_FOUND', 'Question not found');
  res.json({ success: true, ...result });
};

// POST /api/v1/questions/:questionId/report   { target, reason, note? }
export const postReport = async (req: Request, res: Reply<ApiOk<{ message: string }>>) => {
  const { params, body } = validated(req, reportQuestionRequest);
  const result = await reportQuestion(me(req).id, params.questionId, body);
  if ('problem' in result) {
    switch (result.problem) {
      case 'not_found':
        return fail(res, 404, 'NOT_FOUND', 'Question not found');
      case 'no_answer':
        return fail(res, 404, 'NOT_FOUND', 'This question has no answer to report');
      case 'own_content':
        return fail(res, 403, 'FORBIDDEN', 'You can’t report your own question or answer');
      case 'duplicate':
        return fail(res, 409, 'CONFLICT', 'You already reported this. Our team will review it.');
    }
  }
  res.status(201).json({ success: true, message: 'Thanks for letting us know. Our team will review it.' });
};

// GET /api/v1/questions/my-questions?page=&limit=
export const getMyQuestions = async (req: Request, res: Reply<MyQuestionsResponse>) => {
  res.json({ success: true, ...(await myQuestions(me(req).id, validated(req, myQuestionsRequest).query)) });
};

// ---------- Sellers ----------

const sellerOf = (req: Request): Answerer => new mongoose.Types.ObjectId(me(req).id);

// GET /api/v1/seller/questions?status=&product=&search=&sort=&page=&limit=
export const getSellerQuestions = async (req: Request, res: Reply<SellerQuestionsResponse>) => {
  res.json({ success: true, ...(await sellerQuestions(sellerOf(req), validated(req, sellerQuestionsRequest).query)) });
};

// GET /api/v1/seller/questions/unanswered
export const getUnansweredQuestions = async (req: Request, res: Reply<SellerQuestionsResponse>) => {
  res.json({ success: true, ...(await sellerQuestions(sellerOf(req), validated(req, unansweredQuestionsRequest).query)) });
};

const answer = (whose: (req: Request) => Answerer, edit: boolean) => async (req: Request, res: Reply<AnswerQuestionResponse>) => {
  const { params, body } = validated(req, answerQuestionRequest);
  const result = await answerQuestion(whose(req), me(req).id, params.questionId, body.answer, edit);
  if ('problem' in result) {
    switch (result.problem) {
      case 'not_found':
        return fail(res, 404, 'NOT_FOUND', 'Question not found');
      case 'forbidden':
        return fail(res, 403, 'FORBIDDEN', 'You can only answer questions about your own products');
      case 'already_answered':
        return fail(res, 409, 'CONFLICT', 'This question is already answered. Edit the answer instead.');
      case 'not_answered':
        return fail(res, 409, 'CONFLICT', 'This question has no answer to edit yet');
      case 'conflict':
        return fail(res, 409, 'EDIT_CONFLICT', 'The question changed meanwhile. Reload it and try again.');
    }
  }
  res.status(edit ? 200 : 201).json({
    success: true,
    message: edit ? (result.changed ? 'Your answer was updated' : 'Nothing changed') : 'Your answer is published',
    question: result.question,
  });
};

// POST /api/v1/seller/questions/:questionId/answer   { answer }
export const postSellerAnswer = answer(sellerOf, false);
// PUT /api/v1/seller/questions/:questionId/answer   { answer }
export const putSellerAnswer = answer(sellerOf, true);

// ---------- Admin ----------

// GET /api/v1/admin/questions?status=&search=&question=&page=&limit=
export const getAdminQuestions = async (req: Request, res: Reply<AdminQuestionsResponse>) => {
  res.json({ success: true, ...(await adminQuestions(validated(req, adminQuestionsRequest).query)) });
};

/** ShopSphere's own products (no seller) are answered by the team. */
const official = (): Answerer => null;
// POST / PUT /api/v1/admin/questions/:questionId/answer
export const postOfficialAnswer = answer(official, false);
export const putOfficialAnswer = answer(official, true);

const DONE: Record<QuestionModerationAction, string> = {
  hide_question: 'The question is hidden',
  restore_question: 'The question is visible again',
  hide_answer: 'The answer is hidden',
  restore_answer: 'The answer is visible again',
  dismiss_reports: 'The reports were dismissed',
};

// PATCH /api/v1/admin/questions/:questionId   { action, note? }
export const patchQuestion = async (req: Request, res: Reply<ModerateQuestionResponse>) => {
  const { params, body } = validated(req, moderateQuestionRequest);
  const result = await moderateQuestion(me(req).id, params.questionId, body.action, body.note);
  if ('problem' in result) {
    return result.problem === 'no_answer'
      ? fail(res, 409, 'CONFLICT', 'This question has no answer')
      : fail(res, 404, 'NOT_FOUND', 'Question not found');
  }
  audit(req, {
    action: 'question.moderated',
    category: 'business',
    severity: body.action.startsWith('hide') ? 'low' : 'info',
    description: `${DONE[body.action]} (product question)`,
    resourceType: 'product_question',
    resourceId: params.questionId,
    metadata: { moderation: body.action, product: result.question.product.id, ...(body.note && { note: body.note.slice(0, 200) }) },
  });
  res.json({ success: true, message: DONE[body.action], question: result.question });
};
