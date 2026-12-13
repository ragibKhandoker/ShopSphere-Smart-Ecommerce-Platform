# Search suggestions

The search box in the header suggests products while you type. Press Enter for the normal results page
(`/shop?q=...`), where the [filters and sort orders](PRODUCT_FILTERS.md) work on the results as usual.

## Using it

Suggestions start at 2 characters, once typing pauses for 300 ms. Up to 8 products are shown, best match first.
With a category chosen next to the box, only products of that category and its sub-categories are suggested.

| Key | What it does |
| --- | --- |
| `↓` / `↑` | Choose the next / previous suggestion (or open the list again) |
| `Tab` | Put the chosen product's name in the box, without searching. With nothing chosen, Tab moves on as usual |
| `Enter` | Search for the chosen product's name, or for what is typed |
| `Esc` | Close the list and keep the text |

Clicking or tapping a suggestion opens the product.

## API

`GET /api/products/search-suggestions`: public, no sign-in.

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

## What matches

`productSearch` in `backend/src/services/productListing.ts` is used by both the suggestions and `/api/products`, so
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
| `frontend/src/components/search/` | The box, one suggestion, the highlighting |
| `frontend/src/hooks/useSearchSuggestions.ts` | Delay, cancelling old requests, one-minute cache |
| `frontend/src/styles/search.css` | Looks |
| `backend/src/controllers/productController.ts` | `getSearchSuggestions` |
| `shared/src/product.ts` | Types of the request and the answer |

## Limits

- No fields and no indexes were added. Text in the middle of a name can't use a normal MongoDB index, so each search
  reads all listed products. With tens of thousands of products, move to Atlas Search.
- Spelling mistakes are not corrected: `samsang` finds nothing.
- Products have no keywords field; tags do that job.

## Tests

```bash
cd backend
node --test --experimental-test-module-mocks test/searchSuggestions.test.ts
```
