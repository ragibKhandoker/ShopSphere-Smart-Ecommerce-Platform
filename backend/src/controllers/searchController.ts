import type { ApiOk, PopularSearchesResponse, RecentSearchesResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { countSearch, popularSearches } from '../services/popularSearches.ts';
import { clearRecent, listRecent, removeRecent, saveRecent } from '../services/recentSearches.ts';
import { recordSearchResult } from '../services/searchTracking.ts';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { deviceTypeOf, looksLikeBot } from '../utils/userAgent.ts';
import type { Reply } from '../utils/apiResponse.ts';
import { accountVisitor, analyticsAllowed, guestVisitor } from '../utils/visitor.ts';
import { mergeSearchesRequest, popularSearchesRequest, recentSearchRequest, searchedRequest, searchResultRequest } from '../validators/searchValidator.ts';

// Recent searches of the signed-in user, and the searches that are popular with everyone.
// The account always comes from the access token: a user id sent by the client is never read.

const userId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

/** Every change answers with the whole list, so the page can't get out of step. */
const sendRecent = async (req: Request, res: Reply<RecentSearchesResponse>) => {
  res.json({ success: true, searches: await listRecent(userId(req)) });
};

// GET /api/v1/search/recent
export const getRecentSearches = sendRecent;

// POST /api/v1/search/recent   { keyword }   Saves a search, and counts it for the popular ones.
export const addRecentSearch = async (req: Request, res: Reply<RecentSearchesResponse>) => {
  const { keyword } = validated(req, searchedRequest).body;
  await saveRecent(userId(req), [keyword]);
  await sendRecent(req, res);
  // After the answer: the visitor doesn't wait for it, and it can't make saving fail. Analytics: only with consent.
  if (!analyticsAllowed(req)) return;
  await countSearch(accountVisitor('search', userId(req)), keyword).catch((err) => console.error('[search] not counted:', err));
};

// POST /api/v1/search/recent/merge   { keywords }   Searches made before signing in. They were counted back then.
export const mergeRecentSearches = async (req: Request, res: Reply<RecentSearchesResponse>) => {
  await saveRecent(userId(req), validated(req, mergeSearchesRequest).body.keywords);
  await sendRecent(req, res);
};

// DELETE /api/v1/search/recent/:id   Also fine when it isn't there. Someone else's id looks the same as none.
export const removeRecentSearch = async (req: Request, res: Reply<RecentSearchesResponse>) => {
  await removeRecent(userId(req), validated(req, recentSearchRequest).params.id);
  await sendRecent(req, res);
};

// DELETE /api/v1/search/recent/clear
export const clearRecentSearches = async (req: Request, res: Reply<RecentSearchesResponse>) => {
  await clearRecent(userId(req));
  res.json({ success: true, searches: [] });
};

// POST /api/v1/search/events   { keyword }   A guest's search: only counted, their history stays in their browser.
// Without analytics consent nothing is counted and no guest cookie is set; the answer is the same.
export const countGuestSearch = async (req: Request, res: Reply<ApiOk>) => {
  if (analyticsAllowed(req)) await countSearch(guestVisitor('search', req, res), validated(req, searchedRequest).body.keyword);
  res.status(202).json({ success: true });
};

// POST /api/v1/search/results   { keyword, filters }   The first page of a search's results was shown: counted for
// failed-search analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md). The API counts the results itself. Only with analytics
// consent, never for bots, sellers or admins; the answer is the same either way.
export const countSearchResult = async (req: Request, res: Reply<ApiOk>) => {
  const { keyword, filters } = validated(req, searchResultRequest).body;
  const agent = req.get('user-agent');
  const user = (req as Request & { user?: AuthUser }).user ?? null;
  if (analyticsAllowed(req) && !looksLikeBot(agent) && (!user || user.role === 'customer')) {
    const who = user ? accountVisitor('search', user.id) : guestVisitor('search', req, res);
    await recordSearchResult(keyword, filters ?? {}, { who, signedIn: Boolean(user), platform: deviceTypeOf(agent) });
  }
  res.status(202).json({ success: true });
};

// GET /api/v1/search/popular?limit
export const getPopularSearches = async (req: Request, res: Reply<PopularSearchesResponse>) => {
  res.json({ success: true, searches: await popularSearches(validated(req, popularSearchesRequest).query.limit) });
};
