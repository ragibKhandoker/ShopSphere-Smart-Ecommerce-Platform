# Search: suggestions, recent and popular searches

The search box in the header shows your recent searches and the popular ones when you open it, and suggests products
while you type. Press Enter for the normal results page
(`/shop?q=...`), where the [filters and sort orders](PRODUCT_FILTERS.md) work on the results as usual.

With the ✦ **AI** switch on, the box searches by meaning instead: see [Semantic product search](SEMANTIC_SEARCH.md).
When meaning can't be used it falls back to keywords; shoppers can rate results, and admins see it all under Search analytics: see [SEARCH_ANALYTICS.md](SEARCH_ANALYTICS.md).
This page describes the keyword search, which stays the default when Smart search isn't set up.

## Using it

Suggestions start at 2 characters, once typing pauses for 300 ms. Up to 8 products are shown, best match first.
With a category chosen next to the box, only products of that category and its sub-categories are suggested.

| Key | What it does |
| --- | --- |
| `↓` / `↑` | Choose the next / previous suggestion (or open the list again) |
| `Tab` | Put the chosen product's name in the box, without searching. With nothing chosen, Tab moves on as usual |
| `Enter` | Search for the chosen product's name, or for what is typed |
| `Del` | Remove the chosen recent search |
| `Esc` | Close the list and keep the text |

Clicking or tapping a suggestion opens the product.

## API

`GET /api/v1/products/search-suggestions`: public, no sign-in.

| Query | |
| --- | --- |
| `search` | What is typed. Under 2 characters gives an empty list; only the first 80 are used |
| `category` | Optional category slug, or several with commas |
| `limit` | 1 to 10, default 8 |

```json
{
  "success": true,
  "suggestions": [
    {
      "id": "665f...",
      "title": "Samsung Galaxy S24 Ultra",
      "brand": "Samsung",
      "categoryName": "Smartphones",
      "price": 139900,
      "oldPrice": 154900,
      "discount": 10,
      "image": "https://...",
      "stock": 12,
      "availability": "in_stock"
    }
  ]
}
```

`oldPrice` is only there when there is a discount. Drafts, archived and unlisted products are never suggested.

## Recent searches

The last 8 searches, newest first. A search is saved when it is really made (Enter, the Search button, "See all
results", or a click on a recent or popular one), not while typing. Searching for the same thing again, whatever the
capitals and spaces, moves it to the top. Clicking one searches the whole shop, not just the chosen category.

- **Guests**: in the browser (`localStorage`, `ss_recent_searches`).
- **Signed in**: in the account, so on every device. Searches made before signing in move into the account.

## Popular searches

Up to 10 terms, from real searches of accounts and guests. Nothing is made up: a new shop shows none.

- **One person counts once per term per 24 hours.** Accounts are known by their access token, guests by a random id in
  a signed, httpOnly cookie (`ss_guest`). Ids made up by the client are ignored, and at most 10 guests of one network
  count for one term per day.
- **Only with analytics consent** (docs/COOKIE_CONSENT.md): a search counts only when the request carries
  `X-Analytics-Consent: granted`, which the frontend adds once the visitor allowed analytics. Without it the history
  is still saved, but nothing is counted and no `ss_guest` cookie is set.
- **Only searches that find products count**, so typing mistakes, phone numbers and abuse never become public.
- **Recent searches weigh more**: one from today counts twice as much as one from 14 days ago. Terms searched in the
  same days rank by how often. `trendScore` stores this so that it never has to be worked out again: see
  `backend/src/services/popularSearches.ts`.
- The list is kept in memory for 60 seconds (`POPULAR_SEARCH_CACHE_SECONDS`), and in the browser for 60 more.

## Search history API

| Method | Endpoint | |
| --- | --- | --- |
| GET | `/api/v1/search/recent` | 🔒 Own searches |
| POST | `/api/v1/search/recent` | 🔒 `{ keyword }`: saves it, and counts it |
| POST | `/api/v1/search/recent/merge` | 🔒 `{ keywords }`, newest first: searches made before signing in. Not counted again |
| DELETE | `/api/v1/search/recent/:id` | 🔒 Removes one. Also fine when it isn't there |
| DELETE | `/api/v1/search/recent/clear` | 🔒 Removes all |
| POST | `/api/v1/search/events` | `{ keyword }`: counts a guest's search. Needs `X-Requested-With: XMLHttpRequest` |
| GET | `/api/v1/search/popular` | `limit` 1 to 10, default 8 |

Every `/recent` call answers with the whole list: `{ success, searches: [{ id, keyword, searchedAt }] }`. The account
always comes from the access token. Limits per 15 minutes: 300 `/recent` calls per account
(`RECENT_SEARCH_RATE_LIMIT`), 100 guest searches per IP (`SEARCH_EVENT_RATE_LIMIT`).

## Search history collections

Created with their indexes on the first start; there is nothing to migrate.

| Model | Holds | Indexes |
| --- | --- | --- |
| `RecentSearch` | `userId`, `keyword`, `normalizedKeyword`, `searchedAt` | unique (`userId`, `normalizedKeyword`); (`userId`, `searchedAt`) |
| `SearchAnalytics` | `keyword`, `normalizedKeyword`, `searchCount`, `trendScore`, `lastSearchedAt` | unique `normalizedKeyword`; `trendScore`; deleted 180 days after its last search |
| `SearchClaim` | Who was already counted today, as keyed hashes: no account ids or IP addresses | unique (`visitor`, `normalizedKeyword`); deleted after 24 hours |

## What matches

`productSearch` in `backend/src/services/productListing.ts` is used by both the suggestions and `/api/v1/products`, so
the list and the results page agree. A product matches when

- the whole text is anywhere in its name, brand or category (or sub-category) name, or starts a word of a tag; or
- every word typed starts a word in one of those, in any order: `ultra galaxy` finds "Galaxy S24 Ultra".

Upper and lower case make no difference. Matches in the name rank first, then brand, tags and category. Typed text is
escaped before it goes in a regular expression.

`frontend/src/utils/highlight.ts` marks the matching letters by the same rule: **change both together**. The marks
are React text inside `<mark>`, never HTML, so a product name or a search can't inject markup.

## Where things are

| | |
| --- | --- |
| `frontend/src/components/search/` | The box, one suggestion, the highlighting, recent and popular searches |
| `frontend/src/hooks/useRecentSearches.ts`, `usePopularSearches.ts` | Account or browser history, popular list |
| `frontend/src/utils/guestSearches.ts` | A guest's history in the browser |
| `backend/src/services/recentSearches.ts`, `popularSearches.ts` | Saving the history; counting and ranking |
| `frontend/src/hooks/useSearchSuggestions.ts` | Delay, cancelling old requests, one-minute cache |
| `frontend/src/styles/search.css` | Looks |
| `backend/src/controllers/productController.ts` | `getSearchSuggestions` |
| `shared/src/product.ts` | Types of the request and the answer |

## Limits

- Text in the middle of a name can't use a normal MongoDB index, so each search
  reads all listed products. With tens of thousands of products, move to Atlas Search.
- Spelling mistakes are not corrected: `samsang` finds nothing.
- Products have no keywords field; tags do that job.

## Tests

```bash
cd backend
node --test --experimental-test-module-mocks test/searchSuggestions.test.ts test/searchHistory.test.ts
```
