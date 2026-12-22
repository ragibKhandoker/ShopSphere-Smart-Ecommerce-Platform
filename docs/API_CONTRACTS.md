# API contracts (shared types)

The types of every request and response live in one place, and both the backend and the frontend use them.
Change a field there and TypeScript points at every place, on both sides, that no longer fits.

## Where things are

| What | Where |
| ---- | ----- |
| The contract | `shared/src/*.ts`, one file per module (`auth`, `user`, `product`, `category`, `order`, `coupon`, `promoCode`, `wishlist`, `search`, `seller`, `dashboard`, `content`) |
| Building blocks | `shared/src/common.ts` (`ApiOk`, `ApiResponse`, `PaginatedResponse`, `SortOptions`, `FilterOptions`), `shared/src/error.ts` (`ApiError`, `ApiErrorCode`, `ValidationErrors`) |
| Backend helpers | `backend/src/utils/apiResponse.ts` (`Reply`, `fail`, `validationError`), `backend/src/utils/modelJson.ts` (database document → contract type) |
| Frontend API layer | `frontend/src/api/v1/*.ts` (`request<T>`, `send<T>`, `ApiError`) |
| Check of the real replies | `backend/test/contracts.test.ts` |

`shared` is the package `@shopsphere/shared`, linked into both apps as a dev dependency (`"file:../shared"`).
It holds **only types**: nothing of it exists when the app runs. So always use `import type`, and never put
constants or functions in it.

After pulling this for the first time, run `npm install` in `backend` and in `frontend`.

## How replies look

```ts
{ success: true, order: { … } }                       // ApiOk<{ order: Order }>: most endpoints
{ success: true, message: '…', data: { … } }          // ApiResponse<T>: sign-in, sessions, saving a product
[ … ]                                                 // bare: /products, /categories, /banners (older endpoints)

{ success: false, code: 'VALIDATION_ERROR', message: 'Enter a valid email', errors: { email: '…' } }   // every error
```

The three styles of success are kept so that existing clients keep working. Use `ApiOk` for new endpoints.

Every error has a `code` to act on and a `message` that can be shown as it is:

| Status | General code | Extra |
| ------ | ------------ | ----- |
| 400 | `VALIDATION_ERROR`, `INVALID_QUERY`, `BAD_REQUEST` | `errors`: field → message (with `VALIDATION_ERROR` and `INVALID_QUERY`) |
| 401 | `NO_TOKEN`, `TOKEN_EXPIRED`, `TOKEN_INVALID`, `INVALID_CREDENTIALS` | |
| 403 | `FORBIDDEN` | |
| 404 | `NOT_FOUND` | |
| 409 | `CONFLICT` | `errors` when one field is the cause |
| 429 | `RATE_LIMITED` | `retryAfter` in seconds |
| 500 | `INTERNAL_ERROR` | a general message only; the details go to the server's log |

The more precise codes (`COUPON_EXPIRED`, `DUPLICATE_SKU`…) are listed in `shared/src/error.ts`.

## Using it

**Backend.** Type the handler's `res` with the response. Errors go through `fail` or `validationError`.

```ts
import type { OrderResponse } from '@shopsphere/shared';
import { validated } from '../middleware/validateMiddleware.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { orderJson } from '../utils/modelJson.ts';

export const getOrderById = async (req: Request, res: Reply<OrderResponse>) => {
  const { id } = validated(req, orderRequest).params;
  const order = await Order.findOne({ _id: id, user: currentUserId(req) });
  if (!order) return fail(res, 404, 'NOT_FOUND', 'Order not found');
  res.json({ success: true, order: orderJson(order) }); // a missing or wrong field is a type error
};
```

A type does not check what a visitor sends. Request bodies are always checked at run time in
`backend/src/validators/` (Zod, see [VALIDATION.md](VALIDATION.md)); `satisfies z.ZodType<CreateOrderRequest>` ties a schema
to the contract's request type.

**Frontend.** Components call `api/*.ts`; those functions carry the types.

```ts
import type { CreateOrderRequest, SaveOrderResponse } from '@shopsphere/shared';
import { send } from './client.ts';

export const ordersApi = {
  place: (data: CreateOrderRequest) => send<SaveOrderResponse>('POST', '/orders', data),
};
```

```ts
try {
  const { order } = await ordersApi.place(input);
} catch (err) {
  if (err instanceof ApiError && err.code === 'PRODUCT_UNAVAILABLE') …  // codes are checked and autocompleted
  const { message, fields } = readApiError(err);                          // for forms
}
```

Components may keep importing from `frontend/src/types/`. Those files only pass the contract's types on, some
under the app's own names (`PlaceOrderInput` = `CreateOrderRequest`), next to types that never reach the API
(`CartItem`, `AuthContextValue`). Don't write an API type there by hand.

## Adding or changing a contract

Example: `POST /api/v1/products/:id/reviews`.

1. **Contract.** Add the types to the module's file in `shared/src`, or to a new file exported from `index.ts`:

   ```ts
   export interface CreateReviewRequest { rating: number; text: string }
   export interface Review { id: string; rating: number; text: string; createdAt: IsoDate }
   export type SaveReviewResponse = ApiOk<{ message: string; review: Review }>;
   ```

   Use `IsoDate` for moments: the backend may pass a `Date`, the frontend gets ISO text. A new error code goes in `error.ts`.
2. **Validator.** Write `createReviewRequest` and put `validateRequest(createReviewRequest)` on the route: see [VALIDATION.md](VALIDATION.md).
3. **Controller.** `res: Reply<SaveReviewResponse>`. If it sends a whole document, add a `reviewJson` to `modelJson.ts`.
4. **Frontend.** Add the call to `frontend/src/api/v1/`.
5. **Test.** Add the shape to `backend/test/contracts.test.ts` and call the endpoint. This matters most for
   documents from the database: TypeScript can't see what `toJSON` sends.

To change a type, edit it in `shared/src` and run both type checks; they list what has to follow. Adding an optional
field is safe. Removing or renaming one breaks clients that are still open, so add the new one first.

## Checks

```bash
cd backend  && npm run typecheck && npm test   # the backend has no build step
cd frontend && npm run typecheck && npm run build
```

## Deploying

- **Backend (Render):** nothing to change. The types are erased, so it runs without the `shared` folder.
- **Frontend (Vercel):** `npm run build` type-checks first, so it needs `shared/` next to `frontend/`. With the project
  connected to Git and Root Directory `frontend`, keep *Include source files outside of the Root Directory in the Build
  Step* on (the default). With the Vercel CLI, deploy from the repository root, not from inside `frontend/`.
