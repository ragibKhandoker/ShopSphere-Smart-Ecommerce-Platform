import * as z from 'zod';
import { ANNOUNCEMENT_AUDIENCES, ANNOUNCEMENT_CATEGORIES } from '../models/Announcement.ts';
import { paging, requiredLine } from './commonValidator.ts';

// Announcements from the ShopSphere team (/api/admin/announcements, admins only).

const PICK_CATEGORY = 'Choose Promotion or System update';
const PICK_AUDIENCE = 'Choose who gets it';
const BAD_LINK = 'The link must be a page of this site, like /shop or /category/phones';

/** A page of this site: starts with one "/", no spaces, no scheme. '' for none. */
const sitePage = z
  .string(BAD_LINK)
  .trim()
  .max(200, BAD_LINK)
  .refine((v) => !v || /^\/(?![/\\])[\w\-./?=&%#~+]*$/.test(v), BAD_LINK)
  .default('');

// POST /api/admin/announcements
export const createAnnouncementRequest = {
  body: z.strictObject({
    category: z.enum(ANNOUNCEMENT_CATEGORIES, PICK_CATEGORY),
    audience: z.enum(ANNOUNCEMENT_AUDIENCES, PICK_AUDIENCE),
    title: requiredLine('Title', { min: 3, max: 120 }),
    message: requiredLine('Message', { min: 10, max: 400 }),
    link: sitePage,
    email: z.boolean('email must be true or false').default(false),
  }),
};

// GET /api/admin/announcements?page=&limit=
export const listAnnouncementsRequest = { query: z.object({ ...paging(10) }) };
