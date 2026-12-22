# Cookie and storage consent

Visitors choose what ShopSphere may store in their browser. Strictly necessary storage (sign-in, cart, checkout, the
choice itself) is always on. Functional, analytics and marketing storage is **off until the visitor turns it on**,
and nothing in those categories is read, written or loaded before then.

## What the visitor sees

- **Banner** (`components/consent/CookieBanner.tsx`): on every page until a decision is made. It sits at the bottom
  and doesn't block the page. It has a cookie icon, "We Value Your Privacy", links to the Privacy and Cookie Policy,
  and three buttons: *Customize Preferences*, *Reject Optional Cookies* and *Accept All*. Rejecting is as visible
  as accepting. It slides in, slides out after a decision, and doesn't animate under `prefers-reduced-motion`.
- **Preferences panel** (`components/consent/CookiePreferences.tsx`): a native `<dialog>`, so focus stays inside and
  Escape closes it. It shows one card per category with an explanation and a "What it stores" list (from
  `data/cookieCatalog.ts`). Necessary shows "Always Active"; the other three have `role="switch"` toggles, all off by
  default. Buttons: *Back* (or *Cancel* once decided) / *Reject Optional* / *Accept All* / *Save My Preferences*.
  Without a decision, closing returns to the banner. On phones it is a bottom sheet.
- **Footer → Company → "Cookie Preferences"** reopens the panel at any time, as do the buttons on the policy pages.
- **`/cookie-policy`** lists every cookie and storage key, with type, purpose, duration, who sets it and the visitor's
  current setting per category. **`/privacy-policy`** is a short privacy notice.

## Categories and what each controls

| Category | What it controls | When off |
|---|---|---|
| Necessary | `ss_refresh`, `ss_device` (httpOnly, API), `ss_consent`, `ss_cart`, `ss_session`, checkout and sign-in steps in session storage, Google Sign-In on the sign-in pages; only after the user turns on [push notifications](PUSH_NOTIFICATIONS.md): `ss_push`, the service worker and Firebase's token in IndexedDB | Always on |
| Functional | `shopsphere-theme` (day/night), `ss_recent_searches` (a guest's recent searches) | Applies to this visit only; the keys are deleted |
| Analytics | Counting searches, failed searches, product views and store visits; the `ss_guest` cookie (httpOnly, path `/api`, 30 days) | Nothing is counted; `ss_guest` is deleted |
| Marketing | Nothing today. Future advertising scripts go through the script loader | Never loaded |

Every item is listed once in `frontend/src/data/cookieCatalog.ts`, and both the panel and the Cookie Policy read it.
**When the code starts storing something new, add it there.**

## Architecture

```
ss_consent cookie ──▶ utils/consent.ts (store) ──▶ hasConsent('functional' | 'analytics' | 'marketing')
                          │   subscribeConsent()      ├─ ThemeContext / theme-init.js   (functional)
                          │                           ├─ utils/guestSearches.ts         (functional)
                          │                           ├─ api/client.ts → X-Analytics-Consent header (analytics)
                          │                           ├─ hooks useRecentSearches / useStore (analytics calls)
                          │                           └─ utils/consentScripts.ts        (optional third-party scripts)
                          ▼
              context/ConsentContext.tsx (React: banner, panel, server sync) ──▶ POST /api/v1/consent
```

### The consent cookie

`ss_consent`: first-party, `Path=/`, `SameSite=Lax`, `Secure` on HTTPS, `Max-Age` = `VITE_CONSENT_MAX_AGE_DAYS`
(default 180). The page can read it on purpose, because it holds nothing secret. Its value is URL-encoded JSON:

```json
{ "consentId": "9b2f…-uuid-v4", "necessary": true, "functional": true, "analytics": false, "marketing": false,
  "consentTimestamp": "2026-12-16T09:55:03.120Z", "consentVersion": "2026-12", "synced": true }
```

On load, `utils/consent.ts` checks the value. The record is treated as missing, the cookie is deleted and the banner
shows again, when any of these is true:

- the JSON is broken;
- the id isn't a UUID v4;
- `necessary` isn't `true`, or a choice isn't a boolean;
- the time is unreadable, or more than 10 minutes in the future;
- the record is older than the maximum age;
- the version isn't the current `VITE_CONSENT_VERSION`.

A record is never trusted in part.

**Re-asking everyone:** change `VITE_CONSENT_VERSION` (e.g. `2027-03`) and redeploy the frontend. The admin page shows
how many decisions each version has.

### Enforcement

- **Functional:** `ThemeContext` and `guestSearches` read and write only with consent. `public/theme-init.js` reads
  the consent cookie before reading the saved theme. A theme picked before consent is saved the moment functional is
  allowed. Refusing or withdrawing deletes both keys (`FUNCTIONAL_STORAGE_KEYS`).
- **Analytics:** enforced on the server, not only in the page. The frontend and the API run on different sites
  (Vercel / Render), so the consent cookie never reaches the API. Instead `api/client.ts` adds
  `X-Analytics-Consent: granted` to API calls while analytics is allowed.
  - `POST /api/v1/search/events`, `POST /api/v1/search/recent`, `POST /api/v1/search/results`, `POST /api/v1/homepage/events` and
    `POST /api/v1/stores/:slug/view` count only with that
    header. Without it, history is still saved and the answer is the same, but nothing is counted and no `ss_guest`
    cookie is set.
  - The frontend also skips those calls without consent.
  - Saving a decision with analytics off clears `ss_guest`.
- **Marketing and other third-party scripts:** never add a `<script>` tag for them. Register them instead:

  ```ts
  import { registerScript } from './utils/consentScripts.ts';
  registerScript({ id: 'ads', category: 'marketing', src: 'https://…', cookies: [/^_ads/], onRevoke: () => { /* stop it */ } });
  ```

  The script loads only once its category is allowed. On withdrawal its element is removed, the cookies it set are
  deleted, and `onRevoke` runs. The Content-Security-Policy in `frontend/vercel.json` must also allow its origin.

### Several tabs, failed saves

- Another tab's decision is picked up when this tab gets focus again.
- Every decision is sent to `POST /api/v1/consent`, one request at a time and always the latest decision. If the send
  fails, the cookie keeps `synced: false` and the decision is sent again on the next visit, on `online`, or on focus.
  What runs in the browser depends on the cookie only.

## Database: `ConsentRecord` (`backend/src/models/ConsentRecord.ts`)

| Field | Notes |
|---|---|
| `consentId` | UUID v4 made by the browser; unique, can't change |
| `functional`, `analytics`, `marketing` | The current choice |
| `status` | `accepted_all`, `rejected_optional` or `customized`, worked out from the choices |
| `version` | Policy version of the current choice |
| `consentedAt` | When the current choice was made |
| `history` | The last 20 decisions `{ choices, status, version, at }`: proof of consent over time |
| `createdAt` | First decision of this browser |
| `deleteAt` | TTL index: MongoDB deletes the record 365 days after the last decision |

Indexes: `consentId` (unique), `consentedAt`, `{ status, consentedAt }`, `version`, TTL on `deleteAt`.

**No personal data:** no account, IP address, user agent or location. Sending the same decision again writes nothing.

## API

All answers use the usual `{ success, … }` / `{ success: false, code, message, errors }` shapes.

### `POST /api/v1/consent`: save this browser's decision

Public. Rate limit `CONSENT_RATE_LIMIT` (60 per 15 minutes per IP).

```json
{ "consentId": "9b2f1c3e-…", "version": "2026-12", "functional": true, "analytics": false, "marketing": false }
```

- `201` if this is the browser's first decision, `200` if it updates one: `{ success, consent: { consentId,
  necessary: true, functional, analytics, marketing, status, version, consentedAt, createdAt } }`.
- `400 VALIDATION_ERROR` for a bad id or version, a missing or non-boolean choice, or unknown fields.
- With `analytics: false` the `ss_guest` cookie is cleared.

### `GET /api/v1/consent/:consentId`: one browser's current decision

Public, same limit. `404 NOT_FOUND` for an unknown or malformed id. The full id acts as the key, so only the
browser that made it knows it.

### `GET /api/v1/admin/consent`: records (admins only)

| Query | Values |
|---|---|
| `search` | Start of a consent id, 4–36 characters of `0-9a-f-` |
| `status` | `all` (default), `accepted_all`, `rejected_optional`, `customized` |
| `version` | A policy version |
| `granted` / `denied` | `functional`, `analytics` or `marketing` |
| `sortBy` / `sortOrder` | `consentedAt` (default) or `createdAt` / `desc` (default) or `asc` |
| `page` / `limit` | From 1 / `10`, `20` (default), `50`, `100` |

Answer: `{ success, records: [{ idPrefix, functional, analytics, marketing, status, version, consentedAt, createdAt,
changes }], total, page, pages }`. `idPrefix` is the first 8 characters only: an admin can tell records
apart, but can't look up or change a visitor's choice. `401` without sign-in, `403` for non-admins.

### `GET /api/v1/admin/consent/stats` (admins only)

`{ success, stats: { total, acceptedAll, rejectedOptional, customized, functionalEnabled, analyticsEnabled,
marketingEnabled, byVersion: [{ version, count }] } }`, newest version first.

## Admin page: `/admin/consent`

Sidebar → Store admin → **Cookie consent** (and the account menu). It has:

- six cards: total, accepted all, rejected optional, customized, analytics enabled, marketing enabled;
- tabs by decision;
- search by id prefix;
- filters by version and by category on/off;
- sort and page size.

Filters live in the URL. It shows loading skeletons, empty and error states, and works on phones and in dark mode.

## Configuration

| Variable | Where | Default |
|---|---|---|
| `VITE_CONSENT_VERSION` | frontend | `2026-12` |
| `VITE_CONSENT_MAX_AGE_DAYS` | frontend | `180` (1–395) |
| `CONSENT_RATE_LIMIT` | backend | `60` per 15 minutes |

## Files

- **Backend:**
  - `models/ConsentRecord.ts`
  - `validators/consentValidator.ts`
  - `services/consent.ts`
  - `controllers/consentController.ts`
  - `routes/consentRoutes.ts`
  - `routes/adminRoutes.ts`
  - `utils/visitor.ts` (`analyticsAllowed`, `forgetGuest`)
  - `controllers/searchController.ts` and `storeController.ts` (consent checks)
  - `test/consent.test.ts`
- **Shared:** `shared/src/consent.ts`.
- **Frontend:**
  - `config/consent.ts`, `utils/consent.ts`, `utils/consentScripts.ts`
  - `context/ConsentContext.tsx`
  - `components/consent/*`
  - `data/cookieCatalog.ts`
  - `pages/CookiePolicyPage.tsx`, `pages/PrivacyPolicyPage.tsx`, `pages/admin/AdminConsentPage.tsx`
  - `api/consentApi.ts`
  - `styles/consent.css`

## Limitations

- **The choice is per browser,** not per account: signing in on another device asks again. This is deliberate, since
  consent is about the device's storage.
- **The server copy is evidence, not control.** A visitor who deletes cookies is asked again and gets a new id; their
  old record stays until it expires.
- **Ad blockers or privacy settings** that refuse to store cookies make the banner show on every visit.
- **Google Sign-In, Google Fonts and image hosts** load regardless of consent. They count as strictly necessary or as
  content: Google Sign-In loads only on the sign-in pages, and the policy explains them.
- **Terms & Conditions, About and Careers** in the footer are still placeholders (`#`).
