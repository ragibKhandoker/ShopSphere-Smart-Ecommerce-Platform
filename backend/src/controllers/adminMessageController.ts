import type {
  AdminMessageActionResponse,
  AdminMessageListResponse,
  AdminMessageResponse,
  ApiMessage,
  MessageDeliveryListResponse,
  MessageUserSearchResponse,
  ReadMessageResponse,
  ReceivedMessageResponse,
  RecipientPreviewResponse,
  RetryFailedResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import {
  audienceLabel,
  cancelMessage,
  createMessage,
  deleteMessage,
  getMessage,
  listDeliveries,
  listMessages,
  markMessageRead,
  previewRecipients,
  receivedMessage,
  retryFailed,
  scheduleMessage,
  searchRecipients,
  sendMessage,
  updateMessage,
  type Problem,
} from '../services/adminMessages.ts';
import { audit } from '../services/auditLog.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import {
  createMessageRequest,
  listDeliveriesRequest,
  listMessagesRequest,
  messageIdRequest,
  previewRecipientsRequest,
  receivedMessageRequest,
  scheduleMessageRequest,
  searchRecipientsRequest,
  sendMessageRequest,
  updateMessageRequest,
} from '../validators/adminMessageValidator.ts';

// Admin Messages (docs/ADMIN_MESSAGES.md). Admins write and send them under /api/v1/admin/messages; a recipient opens
// their own copy under /api/v1/messages/:id (the link of the notification and of the email).

const userId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

const notFound = (res: Response) => fail(res, 404, 'MESSAGE_NOT_FOUND', 'Message not found');

const refuse = (res: Response, problem: Problem) => {
  switch (problem) {
    case 'not_found':
      return notFound(res);
    case 'locked':
      return fail(res, 409, 'MESSAGE_LOCKED', 'This message is being sent or was sent already, so it can’t be changed');
    case 'no_recipients':
      return fail(res, 422, 'MESSAGE_NO_RECIPIENTS', 'Nobody in this audience can receive messages. Choose other recipients.');
    case 'in_past':
      return fail(res, 400, 'VALIDATION_ERROR', 'Choose a time in the future', { errors: { scheduledAt: 'Choose a time in the future' } });
  }
};

const people = (n: number) => `${n} ${n === 1 ? 'account' : 'accounts'}`;

// GET /api/v1/admin/messages?status=&q=&from=&to=&page=&limit=
export const getMessages = async (req: Request, res: Reply<AdminMessageListResponse>) => {
  res.json({ success: true, ...(await listMessages(validated(req, listMessagesRequest).query)) });
};

// GET /api/v1/admin/messages/:id
export const getOneMessage = async (req: Request, res: Reply<AdminMessageResponse>) => {
  const message = await getMessage(validated(req, messageIdRequest).params.id);
  if (!message) return notFound(res);
  res.json({ success: true, message });
};

// POST /api/v1/admin/messages   A draft: nothing is sent yet.
export const postMessage = async (req: Request, res: Reply<AdminMessageActionResponse>) => {
  const { body } = validated(req, createMessageRequest);
  const message = await createMessage(userId(req), body);
  audit(req, {
    action: 'message.created',
    category: 'business',
    description: `Admin message “${body.title}” saved as a draft`,
    resourceType: 'message',
    resourceId: message.id,
    metadata: { category: body.category, channels: body.channels, audience: audienceLabel({ ...body.audience, users: body.audience.userIds as never }) },
  });
  res.status(201).json({ success: true, notice: 'Draft saved', message });
};

// PATCH /api/v1/admin/messages/:id   Only while nothing was sent.
export const patchMessage = async (req: Request, res: Reply<AdminMessageActionResponse>) => {
  const { params, body } = validated(req, updateMessageRequest);
  const result = await updateMessage(userId(req), params.id, body);
  if (!result.ok) return refuse(res, result.problem);
  audit(req, {
    action: 'message.updated',
    category: 'business',
    description: `Admin message “${body.title}” edited`,
    resourceType: 'message',
    resourceId: params.id,
    metadata: { status: result.value.status, channels: body.channels, audience: result.value.audienceLabel },
  });
  res.json({ success: true, notice: result.value.status === 'scheduled' ? 'Scheduled message saved' : 'Draft saved', message: result.value });
};

// DELETE /api/v1/admin/messages/:id   Drafts and cancelled messages only.
export const removeMessage = async (req: Request, res: Reply<ApiMessage>) => {
  const { id } = validated(req, messageIdRequest).params;
  const result = await deleteMessage(id);
  if (!result.ok) return refuse(res, result.problem);
  audit(req, {
    action: 'message.deleted',
    category: 'business',
    severity: 'low',
    description: `Admin message “${result.value.title}” deleted`,
    resourceType: 'message',
    resourceId: id,
  });
  res.json({ success: true, message: 'Message deleted' });
};

// POST /api/v1/admin/messages/preview-recipients   { audience, channels, category }
export const postPreviewRecipients = async (req: Request, res: Reply<RecipientPreviewResponse>) => {
  res.json({ success: true, preview: await previewRecipients(validated(req, previewRecipientsRequest).body) });
};

// GET /api/v1/admin/messages/recipients?q=
export const getRecipientOptions = async (req: Request, res: Reply<MessageUserSearchResponse>) => {
  const { q } = validated(req, searchRecipientsRequest).query;
  res.json({ success: true, users: q.length < 2 ? [] : await searchRecipients(q) });
};

// POST /api/v1/admin/messages/:id/send   { confirm: true }   Sending runs in the background.
export const postSend = async (req: Request, res: Reply<AdminMessageActionResponse>) => {
  const { params } = validated(req, sendMessageRequest);
  const result = await sendMessage(userId(req), params.id);
  if (!result.ok) return refuse(res, result.problem);
  audit(req, {
    action: 'message.sent',
    category: 'business',
    severity: 'low',
    description: `Admin message “${result.value.title}” sent to ${result.value.audienceLabel}`,
    resourceType: 'message',
    resourceId: params.id,
    metadata: { channels: result.value.channels, category: result.value.category },
  });
  res.status(202).json({ success: true, notice: 'Sending started. The numbers update as it goes.', message: result.value });
};

// POST /api/v1/admin/messages/:id/schedule   { confirm: true, scheduledAt }
export const postSchedule = async (req: Request, res: Reply<AdminMessageActionResponse>) => {
  const { params, body } = validated(req, scheduleMessageRequest);
  const result = await scheduleMessage(userId(req), params.id, body.scheduledAt);
  if (!result.ok) return refuse(res, result.problem);
  audit(req, {
    action: 'message.scheduled',
    category: 'business',
    description: `Admin message “${result.value.title}” scheduled for ${body.scheduledAt.toISOString()}`,
    resourceType: 'message',
    resourceId: params.id,
    metadata: { scheduledAt: body.scheduledAt.toISOString(), audience: result.value.audienceLabel },
  });
  res.json({ success: true, notice: 'Message scheduled', message: result.value });
};

// POST /api/v1/admin/messages/:id/cancel   Scheduled ones only.
export const postCancel = async (req: Request, res: Reply<AdminMessageActionResponse>) => {
  const { id } = validated(req, messageIdRequest).params;
  const result = await cancelMessage(userId(req), id);
  if (!result.ok) return refuse(res, result.problem);
  audit(req, {
    action: 'message.cancelled',
    category: 'business',
    description: `Scheduled admin message “${result.value.title}” cancelled`,
    resourceType: 'message',
    resourceId: id,
  });
  res.json({ success: true, notice: 'Schedule cancelled. The message is kept, and can be edited and sent later.', message: result.value });
};

// POST /api/v1/admin/messages/:id/retry-failed   Failed deliveries only.
export const postRetryFailed = async (req: Request, res: Reply<RetryFailedResponse>) => {
  const { id } = validated(req, messageIdRequest).params;
  const result = await retryFailed(userId(req), id);
  if (!result.ok) return refuse(res, result.problem);
  const { inApp, email, message } = result.value;
  const total = inApp + email;
  audit(req, {
    action: 'message.retried',
    category: 'business',
    description: `Failed deliveries of admin message “${message.title}” retried (${total})`,
    resourceType: 'message',
    resourceId: id,
    metadata: { inApp, email },
  });
  res.json({
    success: true,
    notice: total ? `Trying again: ${people(inApp)} in the app, ${people(email)} by email` : 'Nothing failed: there is nothing to try again',
    retried: { inApp, email },
    message,
  });
};

// GET /api/v1/admin/messages/:id/deliveries?channel=&status=&page=&limit=
export const getDeliveries = async (req: Request, res: Reply<MessageDeliveryListResponse>) => {
  const { params, query } = validated(req, listDeliveriesRequest);
  if (!(await getMessage(params.id))) return notFound(res);
  res.json({ success: true, ...(await listDeliveries(params.id, query)) });
};

// ---------- The recipient ----------

// GET /api/v1/messages/:id   Only a message sent to this account.
export const getReceivedMessage = async (req: Request, res: Reply<ReceivedMessageResponse>) => {
  const message = await receivedMessage(userId(req), validated(req, receivedMessageRequest).params.id);
  if (!message) return notFound(res);
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, message });
};

// PATCH /api/v1/messages/:id/read
export const patchMessageRead = async (req: Request, res: Reply<ReadMessageResponse>) => {
  const result = await markMessageRead(userId(req), validated(req, receivedMessageRequest).params.id);
  if (!result) return notFound(res);
  res.json({ success: true, unread: result.unread });
};
