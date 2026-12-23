# Fake COD Order Risk Detection

Cash on delivery (COD) is ShopSphere's only payment method. A COD order that is cancelled at the last moment, or refused at the door, still costs the seller packing and delivery. This feature scores every COD order from **the customer's own history**. Depending on the score, it then lets the order go ahead, asks the customer to confirm it or to verify their phone, or holds it for an admin.

Some rules apply throughout:

- A score is a reason to look closer, never proof.
- Nobody is blacklisted.
- Nothing ever charges a customer.
- Customers never see a score, a risk level or the word "risk". They only see polite requests to confirm or verify.

## How it works for each role

| Who | Where | What they see |
| --- | --- | --- |
| Customer | Order page (`/my-orders/:id`); a badge on My Orders | Nothing, for most orders. Otherwise one of the following: **Please confirm your order**; **Verify your phone number** (a 6-digit code); **Your order is awaiting verification**. Afterwards they see the outcome. |
| Seller | Seller Center order list and details | **Awaiting COD check.** The order can't be moved on until the check is settled. Cancelling still works. |
| Admin | Admin › **COD risk** (`/admin/cod-risk`) | Summary cards, the queue with filters and sorting, and each order in detail. Details include the score breakdown, the reasons, the customer's history, calls logged by staff, and the review actions. |
| Admin, seller | Marking a delivery as failed | A **Reason** list: customer unavailable, refused, wrong address, courier issue, weather or outside cause, other. |

## The score (0–100)

The score is the sum of six categories. Each category has a maximum, configurable through `COD_RISK_WEIGHT_*`.

Each fact counts in one category only, so nothing is counted twice. Cancellations count only under cancellations, failed calls only under unreachable, and so on.

| Category | Max | Counts | Never counts |
| --- | --- | --- | --- |
| Cancellations | 25 | The customer's own cancellations as a share of their COD orders, recent ones (last 7 and 30 days), and quick ones (within 30 minutes) | Cancellations by a seller or admin, unless an admin cancelled at the customer's request. Returns. A single cancellation (`COD_RISK_MIN_CANCELLATIONS`). |
| Unreachable phone | 20 | Calls logged as no answer, switched off or unreachable; invalid or wrong numbers; being unreachable about several orders. Calls that got through take points off. | A single missed call (`COD_RISK_MIN_FAILED_CONTACTS`) |
| Failed deliveries | 20 | Customer unavailable, refused, wrong address (full weight); other or unrecorded reason (light). Softened for customers who usually accept their parcels. | Courier issues, weather or other outside causes |
| Order frequency | 15 | Many orders in one hour or one day; many open COD orders at once | |
| Unverified phone | 10 | A delivery phone that was never verified and never used for a delivered order; an invalid number; a phone used by several other accounts (a hint only: families share phones) | A phone verified before, or used for a delivered order |
| Recent behaviour | 10 | A new account placing a high-value COD order, or several COD orders; frequent changes of delivery phone or address; wrong phone codes on earlier orders | |

### Levels and what happens at checkout

Thresholds and actions are configurable (`COD_RISK_*_THRESHOLD`, `COD_RISK_*_ACTION`).

| Score | Level | Default action | Status | Order |
| --- | --- | --- | --- | --- |
| 0–24 | LOW | allow | APPROVED | goes ahead |
| 25–49 | MEDIUM | confirm | APPROVED | goes ahead; the customer is asked to confirm it |
| 50–74 | HIGH | otp | VERIFICATION_REQUIRED | held until the phone code is entered. Too many wrong codes send it to an admin. |
| 75–100 | CRITICAL | review | PENDING_REVIEW | held for an admin. Verifying the phone helps, but doesn't release it. |

A first-time customer with a valid phone scores about 5, which is LOW.

The decision is made **before the order is saved**, so a held order is held from its first moment. If the check itself fails, for example because of a database error, the order goes ahead normally and the error is logged. A broken check never stops anyone from shopping.

Paying in advance can't be offered yet, because there is no payment gateway (`PAYMENT_METHODS = ['cod']`). The interface offers it automatically once one exists.

## Phone verification

The phone code reuses the sign-up OTP helpers (`utils/otp.ts`):

- **The code:** 6 digits from the operating system's secure random generator. Only an HMAC of it is stored, bound to the order's row, and it can be used once.
- **Limits:** the code expires after `COD_OTP_EXPIRY_MINUTES`. It allows `COD_OTP_MAX_ATTEMPTS` wrong tries, counted atomically. There is a resend cooldown, a limit of codes per hour, and a rate limit per IP address.
- **Secrecy:** the code is never logged, never returned by the API, and never shown to admins.
- **Delivery:** codes go through `COD_SMS_WEBHOOK_URL` when it is set. That is any HTTP SMS gateway that accepts `POST {to, message}`. Without it, the code goes to the account's email address, naming the last two digits of the delivery phone. The project has no SMS provider built in.
- **Lock-out:** when the wrong tries for one code run out, codes are locked for that order. The order moves to PENDING_REVIEW and admins are alerted once.

## Admin review

`PATCH /admin/cod-risk/:id/review` accepts these actions:

| Action | Effect |
| --- | --- |
| approve | Releases the order. The customer is told it is confirmed. |
| reject (reason required) | Cancels the order through the normal admin cancellation: stock, coupon and campaign units come back. The customer is told politely. **No blacklist:** their next order is assessed like any other. |
| request_phone_verification | Starts a new round of phone codes. The order waits. |
| request_confirmation | The customer has to confirm. The order waits. |
| false_positive (reason required) | Releases the order and records that the flag was wrong. |
| note | Adds an internal note. |
| override (level and reason required) | Sets the level by hand. The level's action applies. A later re-analysis keeps it. |

Every action is added to the assessment's history and to the audit log. The audit log records `cod_risk.reviewed`, `cod_risk.contact_logged`, `cod_risk.reanalyzed` and `cod_risk.reconciled`.

Reviews use optimistic concurrency. If two admins act at once, or an admin acts while the customer enters their code, only one of them wins. The other gets `409 COD_REVIEW_CONFLICT`.

**Analyse again** (`POST /cod-risk/analyze {orderId}`) scores the order again with new calls and failed deliveries. It updates the same assessment, so there is only ever one assessment per order. The status only moves when nobody has decided yet and the new level asks for more than before.

## Notifications

Each notification has a unique key per event, so none is sent twice.

**To customers:**

| Type | When |
| --- | --- |
| `cod_verification_required` | Phone code needed, or the order is waiting for verification |
| `cod_confirmation_requested` | The customer is asked to confirm |
| `cod_order_approved` | The order was approved |
| `cod_order_rejected` | The order was rejected |

Requests and rejections are always delivered. Approvals follow the customer's *order updates* setting.

**To admins (`cod_risk_alert`, always delivered):**

- a critical order;
- several high-risk orders from one customer in 24 hours (`COD_RISK_ALERT_REPEAT_COUNT`);
- a customer who ran out of tries for their phone code;
- a spike of critical orders in one hour (`COD_RISK_ALERT_SPIKE_COUNT`).

## Data

| Collection | One row per | Holds |
| --- | --- | --- |
| `codriskassessments` | order (unique) | Score, levels, status, signals, reasons, breakdown, override, history, alerts sent, and keyed hashes (HMAC) of the delivery phone and address |
| `customercodriskprofiles` | customer (unique) | Counts and rates of the history, current score and level, `reconciledAt` |
| `codcontactattempts` | call | Order, customer, result, channel, note, by, at. Only ever added to. |
| `codphoneverifications` | order (unique) | Code HMAC, expiry, attempts, send counters, `verifiedAt` / `lockedAt`, phone hash |
| `orders.codVerification` | order | `state`, `hold` and the assessment |
| `orders.fulfillments.statusHistory.failureReason` | failed delivery | Why it failed |

No phone number or street is copied into these collections. Admins see the city and the last two digits of the phone only.

The profile is a summary only. Every number in it is recounted from the orders, calls and codes at each assessment, after each call is logged, and by **Reconcile from orders** (`POST /admin/cod-risk/customers/:customerId/reconcile`). It can't drift from the source data.

Every query is indexed and reads only the one customer's own records: orders by `user, createdAt`; assessments by `customer, createdAt` and `phoneHash`; calls by `customer, at`.

## Endpoints

| Method | Path | Who |
| --- | --- | --- |
| POST | `/api/v1/cod-risk/analyze` | Customer `{addressId, total?}`: a checkout preview, with no score. Admin `{orderId}`: analyse the order again. |
| GET | `/api/v1/orders/:orderId/verification-status` | The order's customer |
| POST | `/api/v1/orders/:orderId/verification/send-code` | The order's customer |
| POST | `/api/v1/orders/:orderId/verification/verify` `{code}` | The order's customer |
| POST | `/api/v1/orders/:orderId/verification/confirm` | The order's customer |
| GET | `/api/v1/admin/cod-risk?level&status&search&minScore&from&to&sort&page&limit` | Admin |
| GET | `/api/v1/admin/cod-risk/:id` | Admin |
| PATCH | `/api/v1/admin/cod-risk/:id/review` | Admin |
| POST | `/api/v1/admin/cod-risk/contact-attempt` `{orderId, result, channel?, note?}` | Admin (ShopSphere's staff are admin accounts) |
| GET | `/api/v1/admin/cod-risk/customers/:customerId` | Admin |
| POST | `/api/v1/admin/cod-risk/customers/:customerId/reconcile` | Admin |

All request bodies are strict. A client can't send a score, a level, a status or a verification result: everything is worked out on the server. Someone else's order answers exactly like a missing one (404).

## Edge cases

| Case | Behaviour |
| --- | --- |
| A retried checkout (same `requestId`) | Returns the same order and does no second assessment (the unique index on the order). |
| The customer cancels a held order | Allowed. The hold never blocks a cancellation. |
| A rejected order couldn't be cancelled, for example because it was cancelled meanwhile | The rejection still stands, and the cause is logged. |
| Delivered or cancelled orders | Can only be marked as a false positive or given a note. |
| Failed deliveries from before reasons were kept | Count lightly as "unrecorded". |
| Thresholds set in the wrong order in `.env` | Corrected so that each level starts above the one before it. |

## Files

- **Backend:**
  - `config/codRisk.ts`
  - models: `CODRiskAssessment`, `CustomerCODRiskProfile`, `CODContactAttempt`, `CODPhoneVerification`
  - services in `services/codRisk/`:
    - `codRiskDetection.service.ts`: the pure scoring and the signal loading
    - `codRiskRecords.service.ts`: checkout, profile, reviews, alerts
    - `phoneVerification.service.ts`: the customer's steps
    - `codRiskAdmin.service.ts`: the queue, details and calls
  - `controllers/codRiskController.ts`, `validators/codRiskValidator.ts`, `routes/codRiskRoutes.ts`, `routes/adminCodRiskRoutes.ts`
  - `views/notifications/codRisk.ts`; the code email in `views/emails/authEmails.ts`
- **Frontend:**
  - `api/codRiskApi.ts`
  - `components/orders/CodVerificationPanel.tsx`, `components/orders/FailureReasonField.tsx`
  - `components/codRisk/*`
  - `pages/admin/AdminCodRiskPage.tsx`
  - `styles/codRisk.css`
- **Tests:** `backend/test/codRisk.test.ts`
