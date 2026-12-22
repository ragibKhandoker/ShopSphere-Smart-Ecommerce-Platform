# How It Works: the customer and seller guides

Two step-by-step guides, with saved progress, a checklist and questions and answers. Anybody can read both, also
without an account.

| Page | Content |
| --- | --- |
| `/how-it-works` | The way to both guides. The one for your role is marked "Recommended for you" |
| `/how-it-works/customer` | 8 steps: join, explore, wishlist, cart, checkout, payment, tracking, review |
| `/how-it-works/seller` | 8 steps: join, shop profile, products, stock, orders, delivery, sales, reputation |

They are linked from the top bar, the mobile menu, the footer and the account menu.

## How a guide behaves

- One step at a time. **Next** completes the step; **Previous** and the step list move without completing anything.
- The step is in the address (`?step=wishlist`, `?step=done`), so it can be linked to. Without it, the guide goes on
  where the visitor stopped.
- The bar above a step shows the position (step 3 of 8 = 38%). The list shows how many steps are completed.
- After the last step comes the completion screen. Steps that were skipped are offered there.
- **Restart** clears the completed steps and the ticked boxes, after asking.

The button of a step leads to the real page. What it does depends on the visitor:

| Visitor | Button |
| --- | --- |
| Guest, page that needs an account | Sign-in first, then that page |
| Customer or admin, Seller Center page | No button; a note says it is for seller accounts |
| Seller waiting for approval, "Add a Product" | Seller Center, with a note |
| Cart empty, checkout step | The shop instead of the checkout |

This is only convenience. The pages and the API check the role themselves.

## Checklist

Eight optional tasks per guide, separate from the steps. A task is done if the user **ticked** it, or if the account's
data **confirms** it. Confirmed tasks are looked up on every request, never stored, and can't be unticked.

| Guide | Confirmed from the data | Only by hand |
| --- | --- | --- |
| Customer | account, wishlist, cart (or an order), order, paid order, review | explore products, track an order |
| Seller | seller account, shop profile (logo, description and a contact), product, stock, order received, order confirmed or further, delivery | look at the sales figures |

## Where progress is kept

| Who | Where |
| --- | --- |
| Signed in | MongoDB, `userguideprogresses`. The same on every device, also after signing out and in |
| Guest | `sessionStorage` (`ss_guide`), until the tab is closed. Nothing is sent to the server |

When a guest signs in or registers and opens a guide, the progress of that guide is added to the account and removed
from the browser. Changes show at once and are sent one after the other. If saving fails, the page says so, keeps
the changes and sends them again with **Try again** or the next change.

## Database

`UserGuideProgress` is a new collection. Nothing existing changes and no migration is needed.

| Field | |
| --- | --- |
| `userId`, `guideType` | Unique together: one document per account and guide |
| `completedSteps`, `tickedTasks` | Names, each at most once |
| `currentStep` | From 1 |
| `completionPercentage`, `isCompleted`, `completedAt` | Worked out by the server in the same write |

The document goes away with a restart and when the account is closed. It is part of the data export
([ACCOUNT_DATA.md](ACCOUNT_DATA.md)).

## API

All need a signed-in account (`401` otherwise) and only ever touch that account's own progress. `:guideType` is
`customer` or `seller`; anything else is `404`. The answer is always `{ success, progress }`.

| Method | Route | |
| --- | --- | --- |
| GET | `/api/v1/guide/progress/:guideType` | Progress; the start of the guide if nothing is saved |
| PATCH | `/api/v1/guide/progress/:guideType` | Saves changes |
| POST | `/api/v1/guide/progress/:guideType/reset` | Starts over |

`PATCH` body, with at least one of:

```json
{
  "currentStep": 4,
  "completedSteps": ["account", "discover", "wishlist"],
  "tasks": { "explore-products": true, "track-order": false }
}
```

`completedSteps` are added to the saved ones. `tasks` ticks (`true`) or unticks (`false`) only the tasks named.
A step or task the guide doesn't have, or any other field (such as a percentage), is `400`.

```json
{
  "success": true,
  "progress": {
    "guideType": "customer",
    "currentStep": 4,
    "completedSteps": ["account", "discover", "wishlist"],
    "completionPercentage": 38,
    "isCompleted": false,
    "completedAt": null,
    "tickedTasks": ["explore-products"],
    "confirmedTasks": ["create-account"],
    "updatedAt": "2026-12-20T09:30:00.000Z"
  }
}
```

## Changing the content

Texts, buttons and questions are in `frontend/src/data/guides.ts`, the drawings in
`frontend/src/components/guide/GuideScene.tsx`. Describe only what the shop can do: when a feature changes (a new
payment method, online returns), change the guide with it.

A new step or task needs its name in `shared/src/guide.ts` and `backend/src/config/guideConfig.ts` too. Type checking
fails until the drawing is there as well.

Tests: `backend/test/guide.test.ts`.
