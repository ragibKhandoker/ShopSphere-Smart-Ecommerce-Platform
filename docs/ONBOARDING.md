# Welcome, site tour and setup checklist

What a new customer or seller sees in the first days, and how to change it.

## Customers

1. **At sign-up** (email code verified, or first Google sign-in) `services/welcome.ts` makes the onboarding record,
   the welcome coupon, then one unread notification ("Welcome to ShopSphere! 🎉", link `/account?tour=start`) and the
   welcome email, which has a "Take the site tour" button. Signing in later sends nothing.
2. **Welcome dialog** (`components/onboarding/WelcomeModal.tsx`), right after the first sign-in, with the coupons:
   *Start Tour*, *Set Up Profile* (goes to the checklist) or *Skip for Now*. However it is closed, the server
   remembers it (`welcomeModalSeen`) and it never comes back.
3. **Tour**, 8 steps on the real pages: dashboard, search on `/shop`, wishlist, cart, checkout in the open cart (cash on
   delivery), *My orders*, notifications, and a last step with *Start Shopping*.
4. **Checklist card** on `/account` ("Welcome to ShopSphere!"): percentage, a message for how far they are, done and
   left, *Start/Resume Site Tour*, *Complete Profile*, and a cross to hide it. It disappears once the profile is
   complete and the tour is done or skipped. Weights: [PROFILE.md](PROFILE.md).

## Sellers

1. **At sign-up** they are told to set up their shop. Saving its name and details (`/seller/shop`) sends it for review;
   products can be added after approval. No seller welcome before that: the shop isn't open.
2. **When an admin approves the shop for the first time** (`adminSellerController.reviewSeller` →
   `welcomeApprovedSeller`): the notification "Welcome to ShopSphere Seller Community! 🎉" (link `/seller?tour=start`)
   and the email of the same name, with *Start the seller tour* and *Complete your store profile*. Rejected and
   approved again sends nothing new. The record is flagged first (`sellerWelcomePending`), so an interrupted welcome
   is finished by `resumeWelcomes()` in the email worker.
3. **Welcome dialog** on `/seller` after the approval: *Start Seller Tour*, *Complete Store Profile*, *Skip for Now*.
   An approval that arrives live opens it when they are on the dashboard, never in the middle of a form.
4. **Tour**, 8 steps: dashboard, *Shop settings*, *My products*, *Inventory alerts*, *Shop orders*, notifications, the
   numbers on the dashboard, and *Go to Seller Dashboard*. A seller who is still waiting can take it too; the texts
   say what opens after approval.
5. **"Get Your Store Ready!"** on `/seller`, from sign-up on:

| Task | Weight | Required | Done when |
| --- | --- | --- | --- |
| `storeName` | 15 | yes | The shop has a name |
| `businessInformation` | 15 | yes | Individual or registered business is chosen |
| `sellerVerification` | 15 | yes | An admin approved the shop |
| `firstProduct` | 15 | yes | The shop has a product |
| `storeLogo` | 10 | no | A logo is uploaded |
| `storeDescription` | 10 | no | There is a description |
| `contactInformation` | 10 | no | A contact email or phone |
| `storeSettings` | 10 | no | Location and main category |

`STORE_TASKS` in `backend/src/services/storeSetup.ts`. Same rule as the profile: 100% when everything required is
done (`services/setupProgress.ts`), calculated from the shop's data on every request, never stored.

## The tour

`components/onboarding/SiteTour.tsx`, with [driver.js](https://driverjs.com) (MIT, no dependencies). It and its
styles are loaded only when a tour starts. Steps: `components/onboarding/tourSteps.ts`; each points at an element
with `data-tour="…"`. A step opens its page first, waits until the element is there and stands still, and is left
out when it isn't (another screen size, say).

- *Next*, *Previous*, the arrow keys, "Step 3 of 8" and a bar; *Skip tour*; the cross or Escape pauses it.
- Every step is saved, so it resumes where it was, also after signing out or on another device.
- Going to another page by themselves (a link, the back button) pauses it. Closing it leaves the page as it was.
- The element is pointed at, not clickable, and a click beside the box does nothing.
- Reduced motion: no animation.
- **"Site tour"** in the account menu starts it again at any time (resumes, or restarts a finished one). The link
  `?tour=start` on `/account` or `/seller` does the same; notifications and emails use it. **"Setup checklist"**
  (`?setup=open`) brings back a checklist that was hidden.

## Accounts from before

Accounts without an onboarding record (everyone before this feature, admins) get no dialog, no notification and no
welcome card. They can start the tour from the menu; that makes a record without the dialog. Sellers who were
approved before are not welcomed as new sellers.

## Data

`UserOnboarding`, one per account and role (unique index): `welcomeModalSeen`, `tourStarted`, `tourCompleted`,
`skippedTour`, `currentTourStep`, `widgetDismissed`, `sellerWelcomePending`, `sellerWelcomedAt`, timestamps. Which
tasks are done and whether the setup is complete are worked out, not stored; that the welcome notification was sent
is guaranteed by its unique key. It is in the account's data download and deleted with the account
([ACCOUNT_DATA.md](ACCOUNT_DATA.md)).

## API

Signed-in customers and sellers only (`401` signed out, `403` admins). The account and its role always come from the
access token; a `role` in a body must be the account's own (else `403`). Every answer is
`{ success, onboarding: { role, showWelcome, showWidget, tour, setup, startedAt } }`.

| Method | Endpoint | Body |
| --- | --- | --- |
| GET | `/api/v1/onboarding/status` | – |
| PATCH | `/api/v1/onboarding/tour` | `{ role?, currentStep? (1–8), tourCompleted?, skippedTour? }`, at least one. A completed tour stays completed |
| POST | `/api/v1/onboarding/tour/restart` | – |
| PATCH | `/api/v1/onboarding/tasks` | `{ role?, taskId, completed }`. Saves nothing: checks the account's data, `409 CONFLICT` when it isn't done |
| PATCH | `/api/v1/onboarding/welcome` | – (the dialog was closed). A seller who isn't approved keeps theirs |
| PATCH | `/api/v1/onboarding/widget` | `{ role?, dismissed }` |

## Notification settings

Both welcome notifications and emails belong to *Account updates*, in the app and by email separately
([NOTIFICATION_PREFERENCES.md](NOTIFICATION_PREFERENCES.md)). The shop's approval itself is always told. The dialog
is not a notification: it shows either way. Email that can't be sent never stops a sign-up.

## Deployment

Nothing to set. The welcome emails link to the first address in `CLIENT_URL`. No migration: existing accounts are
left as they are.

## Tests

`backend/test/onboarding.test.ts` (21): both welcomes, once, with failing email, settings respected, accounts from
before, the tour saved/resumed/skipped/restarted, parallel requests, both checklists, claims refused, roles and
ownership, bad input, the data download.
