// Product Q&A (docs/PRODUCT_QA.md): the product page, the customer's own questions, Seller Center and admin.
import type {
  AdminQuestionQuery,
  AdminQuestionsResponse,
  AnswerQuestionRequest,
  AnswerQuestionResponse,
  ApiOk,
  AskQuestionRequest,
  AskQuestionResponse,
  HelpfulResponse,
  ModerateQuestionRequest,
  ModerateQuestionResponse,
  MyQuestionsResponse,
  PageOptions,
  ProductQuestionQuery,
  ProductQuestionsResponse,
  ReportQuestionRequest,
  SellerQuestionQuery,
  SellerQuestionsResponse,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

export const questionApi = {
  forProduct: (productId: string, query: ProductQuestionQuery = {}) =>
    request<ProductQuestionsResponse>(`/products/${productId}/questions${toQuery(query)}`),
  ask: (productId: string, question: string) =>
    send<AskQuestionResponse>('POST', `/products/${productId}/questions`, { question } satisfies AskQuestionRequest),
  toggleHelpful: (questionId: string) => send<HelpfulResponse>('POST', `/questions/${questionId}/helpful`),
  report: (questionId: string, body: ReportQuestionRequest) => send<ApiOk<{ message: string }>>('POST', `/questions/${questionId}/report`, body),
  mine: (query: PageOptions = {}) => request<MyQuestionsResponse>(`/questions/my-questions${toQuery(query)}`),
};

export const sellerQuestionApi = {
  list: (query: SellerQuestionQuery = {}) => request<SellerQuestionsResponse>(`/seller/questions${toQuery(query)}`),
  answer: (questionId: string, answer: string) =>
    send<AnswerQuestionResponse>('POST', `/seller/questions/${questionId}/answer`, { answer } satisfies AnswerQuestionRequest),
  edit: (questionId: string, answer: string) =>
    send<AnswerQuestionResponse>('PUT', `/seller/questions/${questionId}/answer`, { answer } satisfies AnswerQuestionRequest),
};

export const adminQuestionApi = {
  list: (query: AdminQuestionQuery = {}) => request<AdminQuestionsResponse>(`/admin/questions${toQuery(query)}`),
  moderate: (questionId: string, body: ModerateQuestionRequest) => send<ModerateQuestionResponse>('PATCH', `/admin/questions/${questionId}`, body),
  answer: (questionId: string, answer: string) =>
    send<AnswerQuestionResponse>('POST', `/admin/questions/${questionId}/answer`, { answer } satisfies AnswerQuestionRequest),
  edit: (questionId: string, answer: string) =>
    send<AnswerQuestionResponse>('PUT', `/admin/questions/${questionId}/answer`, { answer } satisfies AnswerQuestionRequest),
};
