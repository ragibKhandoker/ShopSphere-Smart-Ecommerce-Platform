# Request validation (Zod)

Every request that carries input is checked against a [Zod](https://zod.dev) schema before its controller runs.
The controller only gets the checked, cleaned values.

```
rate limit → authMiddleware → authorize → file upload → validateRequest(schema) → controller
```

Who may do something is decided before the form is looked at. Validation never replaces that, nor the unique
indexes and rules of the database.

## Where things are

| What | Where |
| ---- | ----- |
| The middleware: `validateRequest`, `validated`, `fieldErrors` | `backend/src/middleware/validateMiddleware.ts` |
| Building blocks: email, phone, password, OTP, ids, paging, search… | `backend/src/validators/commonValidator.ts` |
| Sign-up, sign-in, Google, sessions | `authValidator.ts`, `registrationValidator.ts`, `passwordResetValidator.ts` |
| Profile, photo, addresses, change password | `accountValidator.ts` |
| Products (create, edit, lists, filters) and categories | `productValidator.ts`, `categoryValidator.ts` |
| Cart lines, orders, coupons, wishlist | `cartValidator.ts`, `orderValidator.ts`, `couponValidator.ts`, `promoCodeValidator.ts`, `wishlistValidator.ts` |
| Seller Center, seller review, dashboard | `sellerValidator.ts`, `dashboardValidator.ts` |
| Banners, testimonials, newsletter | `contentValidator.ts` |
| Tests | `backend/test/validation.test.ts` |

Zod is a dependency of the backend only (`zod` 4, no configuration). The schemas are never imported by the
frontend, so they add nothing to its bundle. Both sides share the **types** in `@shopsphere/shared`.

## Creating a schema

A schema describes one endpoint: `params`, `query` and `body`, each optional. Name it after the action, ending in `Request`.

```ts
// validators/reviewValidator.ts
import type { CreateReviewRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { idInUrl, lineOfText, paging, wholeNumber } from './commonValidator.ts';

const params = z.object({ id: idInUrl('Invalid product id', 'INVALID_PRODUCT_ID') });

// POST /api/v1/products/:id/reviews
export const createReviewRequest = {
  params,
  body: z.strictObject({
    rating: wholeNumber(1, 5, 'Choose 1 to 5 stars'),
    text: lineOfText('Your review', { min: 10, max: 1000 }),
  }) satisfies z.ZodType<CreateReviewRequest>,
};

// GET /api/v1/products/:id/reviews?page=&limit=
export const listReviewsRequest = { params, query: z.object(paging(10)) };
```

- **Bodies use `z.strictObject`.** A field that isn't listed is refused, so nobody can slip in `role`, `price` or
  `paymentStatus`. Queries use `z.object`: unknown parameters (`utm_source`…) are left out.
- **Give every rule a message** written for the visitor: `z.string('Email is required')`.
- **Clean before checking** with `.overwrite(...)` (trim, lowercase) and convert at the end with `.transform(...)`.
- **An edit** uses `.partial()`. Don't put `.default()` on its fields: a default would overwrite saved data that wasn't sent.
- **A rule about two fields** goes on the object with `...ALWAYS`, so it is reported together with other problems:

  ```ts
  z.strictObject({ from: day, to: day }).refine((v) => !v.from || !v.to || v.from <= v.to, {
    error: 'The end is before the start',
    path: ['to'],
    ...ALWAYS,
  });
  ```

- **Async rules** work (`.refine(async …)`), e.g. "this category exists". Rules that depend on a saved document
  (its owner, its current status, the stock) stay in the controller.

## Attaching it to a route

```ts
// routes/productRoutes.js
router.post('/:id/reviews', authMiddleware, validateRequest(createReviewRequest), createReview);
```

```ts
// controllers/reviewController.ts
export const createReview = async (req: Request, res: Reply<SaveReviewResponse>) => {
  const { params, body } = validated(req, createReviewRequest); // typed: params.id, body.rating, body.text
  …
};
```

Never read `req.body`, `req.query` or `req.params` in a controller: those are what was sent, unchecked. A test makes
sure of it. `validated` throws when the route doesn't have that `validateRequest`.

When the rules depend on the request, pass a function. Products do this, since an admin may set more than a seller:

```ts
export const updateProductRequest = (req: Request) => ({ params, body: isAdmin(req) ? updateByAdmin : updateBySeller });
```

## Types

```ts
type Filters = z.output<typeof listProductsRequest.query>; // after cleaning: what the controller gets
type Sent = z.input<typeof createReviewRequest.body>;      // what may be sent
```

Request types used by the frontend stay in `shared/src`. `satisfies z.ZodType<CreateReviewRequest>` makes TypeScript
complain when the schema and the shared type no longer agree. Types only the backend needs are inferred from the schema.

## Errors

The same shape as every other error of the API ([API_CONTRACTS.md](API_CONTRACTS.md)). `errors` maps each field to its
first problem; nested fields and list entries are written with dots. `message` is the first problem.

```json
{
  "success": false,
  "code": "VALIDATION_ERROR",
  "message": "Please enter a valid email address",
  "errors": {
    "email": "Please enter a valid email address",
    "items.0.quantity": "Your cart has an item that is not valid. Please remove it and try again.",
    "role": "“role” can’t be set here"
  }
}
```

| Case | Status | Code |
| ---- | ------ | ---- |
| Body | 400 | `VALIDATION_ERROR` |
| Query | 400 | `INVALID_QUERY` |
| Malformed product / category id | 400 | `INVALID_PRODUCT_ID` / `INVALID_CATEGORY_ID` |
| Malformed id of something private (order, address, session, coupon…) | 404 | `NOT_FOUND`, as for an id that doesn't exist |
| Photo too large / not a photo | 413 / 400 or 415 | `IMAGE_TOO_LARGE` / `UNSUPPORTED_IMAGE_TYPE` |
| Not JSON at all | 400 | `BAD_REQUEST` |

A rule gets its own code with `refuseWith`: `.refine(check, { error: 'Coupon not found', ...refuseWith('NOT_FOUND', 404) })`.
New codes go in `shared/src/error.ts`. Errors never contain what was typed, and nothing is logged.

On the frontend, `readApiError(err)` gives `{ message, fields }` for a form.

## Worth knowing

- `page` and `limit` must be whole numbers from 1, otherwise `400`. A `limit` above the maximum is cut to it (50, or 100 for
  product and wishlist lists). `?page=` with nothing after it counts as not sent.
- Multipart forms (product and category photos) carry their fields as JSON in `data`: wrap the schema in `formWithFiles`.
  The files are checked by `middleware/uploadMiddleware.ts` (count, size, type) and `services/imageStorage.ts`
  (the real bytes, dimensions, duplicates). The photo order is checked in `utils/productImages.ts`, which knows both the
  files and the product's current photos.
- Prices, discounts and totals of an order are worked out by the server. Sending them is refused.
- The refresh token arrives in a cookie. Its format is checked in `utils/refreshCookie.ts`.

## Testing

```bash
cd backend
npm run typecheck
npm test                                                              # everything
node --test --experimental-test-module-mocks test/validation.test.ts  # only validation
```

`validation.test.ts` also walks through every route. A new route fails that test until it has a schema, or is listed
under `NO_INPUT` because it reads nothing from the request.

```ts
it('refuses a review without stars', async () => {
  refused(await call('post', `/products/${ids.product}/reviews`, 'customer').send({ text: 'Works very well' }), ['rating']);
});
```

By hand:

```bash
curl -i -X POST http://localhost:3000/api/v1/newsletter -H "Content-Type: application/json" -d '{"email":"nope"}'
curl -i "http://localhost:3000/api/v1/products?page=0"
```
