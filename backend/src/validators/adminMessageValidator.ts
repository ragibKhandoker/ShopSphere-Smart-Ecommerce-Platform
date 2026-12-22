import * as z from 'zod';
import { DELIVERY_CHANNELS, DELIVERY_STATUSES } from '../models/MessageDelivery.ts';
import { CONTENT_MAX, MAX_PICKED, MESSAGE_CATEGORIES, MESSAGE_ROLES, MESSAGE_SEGMENTS, MESSAGE_STATUSES, SUBJECT_MAX, TITLE_MAX } from '../models/AdminMessage.ts';
import { safeHref } from '../utils/messageFormat.ts';
import { choice, dayInUrl, idInUrl, lineOfText, objectId, optionalInUrl, paging, refuseWith, requiredLine, searchText, withoutTags } from './commonValidator.ts';

// Admin Messages (docs/ADMIN_MESSAGES.md): /api/v1/admin/messages for admins, /api/v1/messages/:id for the recipient.

const messageId = { params: z.object({ id: idInUrl('Message not found', 'MESSAGE_NOT_FOUND', 404) }) };

const CONTENT_LENGTH = `The message must be 10–${CONTENT_MAX} characters`;
const BAD_LINK = 'The button link must be a page of this site (like /shop) or an https:// address';

/** Several lines kept as lines: no HTML, no control characters, at most one empty line in a row. */
const content = z
  .string('The message is required')
  .overwrite((v) =>
    withoutTags(v)
      .replace(/\r\n?/g, '\n')
      .replace(/[^\S\n]*\n/g, '\n')
      .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  )
  .min(1, 'The message is required')
  .min(10, CONTENT_LENGTH)
  .max(CONTENT_MAX, CONTENT_LENGTH);

const cta = z
  .strictObject({
    label: requiredLine('Button text', { min: 2, max: 40 }),
    link: z.string(BAD_LINK).trim().max(300, BAD_LINK).refine(safeHref, BAD_LINK),
  })
  .nullable()
  .optional();

const audience = z
  .strictObject({
    type: z.enum(['all', 'roles', 'segment', 'users'], 'Choose who gets the message'),
    roles: z.array(z.enum(MESSAGE_ROLES, 'Roles must be customer, seller or admin'), 'Choose one or more roles').max(3).optional(),
    segment: z.enum(MESSAGE_SEGMENTS, 'Choose a group').optional(),
    userIds: z
      .array(objectId('Each picked account must be an account id'), 'Pick one or more accounts')
      .max(MAX_PICKED, `At most ${MAX_PICKED} accounts can be picked one by one: choose a group instead`)
      .optional(),
  })
  .superRefine((a, ctx) => {
    if (a.type === 'roles' && !a.roles?.length) ctx.addIssue({ code: 'custom', path: ['roles'], message: 'Choose one or more roles' });
    if (a.type === 'segment' && !a.segment) ctx.addIssue({ code: 'custom', path: ['segment'], message: 'Choose a group' });
    if (a.type === 'users' && !a.userIds?.length) ctx.addIssue({ code: 'custom', path: ['userIds'], message: 'Pick one or more accounts' });
  });

const channels = z
  .strictObject({
    inApp: z.boolean('inApp must be true or false'),
    email: z.boolean('email must be true or false'),
  })
  .refine((c) => c.inApp || c.email, 'Choose in-app, email or both');

const category = z.enum(MESSAGE_CATEGORIES, 'Choose a category');

const saveBody = z.strictObject({
  title: requiredLine('Title', { min: 3, max: TITLE_MAX }),
  subject: lineOfText('Email subject', { max: SUBJECT_MAX }).optional(),
  content,
  category,
  channels,
  audience,
  cta,
});

// POST /api/v1/admin/messages   (a draft)
export const createMessageRequest = { body: saveBody };

// PATCH /api/v1/admin/messages/:id
export const updateMessageRequest = { ...messageId, body: saveBody };

// GET / DELETE /api/v1/admin/messages/:id, POST /:id/cancel, POST /:id/retry-failed
export const messageIdRequest = messageId;

/** Nothing is sent by mistake: the request has to say so. */
const confirm = z.unknown().refine((v) => v === true, {
  error: 'Confirm that the message should be sent',
  ...refuseWith('MESSAGE_CONFIRM_REQUIRED'),
});

// POST /api/v1/admin/messages/:id/send   { confirm: true }
export const sendMessageRequest = { ...messageId, body: z.object({ confirm }) };

// POST /api/v1/admin/messages/:id/schedule   { confirm: true, scheduledAt }
export const scheduleMessageRequest = {
  ...messageId,
  body: z.object({
    confirm,
    scheduledAt: z.iso
      .datetime({ offset: true, error: 'scheduledAt must be a date and time like 2026-12-31T18:00:00+06:00' })
      .transform((v) => new Date(v)),
  }),
};

// GET /api/v1/admin/messages?status=&q=&from=&to=&page=&limit=
export const listMessagesRequest = {
  query: z.object({
    status: choice('status', ['all', ...MESSAGE_STATUSES] as const, 'all'),
    q: searchText,
    from: dayInUrl('from'),
    to: dayInUrl('to'),
    ...paging(10),
  }),
};

// POST /api/v1/admin/messages/preview-recipients
export const previewRecipientsRequest = { body: z.strictObject({ audience, channels, category }) };

// GET /api/v1/admin/messages/recipients?q=
export const searchRecipientsRequest = { query: z.object({ q: searchText }) };

// GET /api/v1/admin/messages/:id/deliveries?channel=&status=&page=&limit=
export const listDeliveriesRequest = {
  ...messageId,
  query: z.object({
    channel: optionalInUrl(z.enum(DELIVERY_CHANNELS, 'channel must be inApp or email').optional()),
    status: optionalInUrl(z.enum(DELIVERY_STATUSES, `status must be one of: ${DELIVERY_STATUSES.join(', ')}`).optional()),
    ...paging(20, 100),
  }),
};

// GET /api/v1/messages/:id, PATCH /api/v1/messages/:id/read
export const receivedMessageRequest = messageId;
