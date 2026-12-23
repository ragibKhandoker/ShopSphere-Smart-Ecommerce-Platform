# Odd-price detection

When a seller creates or edits a listing, its price is compared with similar products. Prices that are unusually
low, unusually high, or changed by an extreme amount get a **risk score from 0 to 100** with plain reasons.

- **Sellers** see the check while they type the price, on the product form. It shows the typical price range, and
  they can correct the price or explain it.
- **Admins** review unusual prices at **`/admin/price-anomaly`** (Store admin → Price anomalies).

A flag is a question about the price, not an accusation. Prices are never changed automatically, and nothing is
decided on too little data.

- [How it works](#how-it-works)
- [Files](#files)
- [Comparable products](#comparable-products)
- [Statistics and scoring](#statistics-and-scoring)
- [Risk levels and what happens](#risk-levels-and-what-happens)
- [Seller experience](#seller-experience)
- [Admin guide](#admin-guide)
- [Price history](#price-history)
- [Data model and indexes](#data-model-and-indexes)
- [API](#api)
- [Performance](#performance)
- [Edge cases](#edge-cases)
- [Security](#security)
- [Environment variables](#environment-variables)
- [Tests and calibration](#tests-and-calibration)
- [Assumptions and limitations](#assumptions-and-limitations)

## How it works

The feature is part of the existing listing moderation ([LISTING_MODERATION.md](LISTING_MODERATION.md)), not a
second review system:

```
seller saves a listing
  └─ moderateBeforeSave
       └─ analyzePrice()            similar products + the product's price history → risk score
       └─ rules PRICE-RISK-HIGH / PRICE-RISK-MEDIUM turn the score into review / flag
  └─ product.save()
  └─ recordModeration → savePriceAnalysis()   one PriceAnomaly per product (medium risk or more)
  └─ price changed? → ProductPriceHistory entry, category statistics refreshed
```

Admin decisions are shared both ways:

- An admin's decision in **Price anomalies** goes through the same moderation decision as in **Listing
  moderation**. That covers the listing status, the audit trail and the seller notification.
- A decision made in Listing moderation also updates the open price alert.

## Files

| File | What it does |
| --- | --- |
| `backend/src/config/priceAnomaly.ts` | Thresholds and weights, from the environment |
| `backend/src/services/priceAnomaly/priceAnomalyDetection.service.ts` | The engine: robust statistics, comparable-product selection, scoring, the category cache |
| `backend/src/services/priceAnomaly/priceAnomalyRecords.service.ts` | Alerts, price history, the admin list, statistics, review records |
| `backend/src/models/PriceAnomaly.ts`, `ProductPriceHistory.ts` | Models |
| `backend/src/controllers/priceAnomalyController.ts` | Endpoints |
| `backend/src/validators/priceAnomalyValidator.ts` | Zod schemas |
| `backend/src/routes/priceAnomalyRoutes.ts`, `adminPriceAnomalyRoutes.ts` | Routes; the price history route is in `productRoutes.js` |
| `backend/src/services/listingModeration/engine.ts`, `defaultRules.ts`, `listing-moderation.service.ts`, `reviews.ts` | Moderation integration |
| `shared/src/priceAnomaly.ts` | API types |
| `frontend/src/components/seller/PriceCheck.tsx` | The seller's price check |
| `frontend/src/pages/admin/AdminPriceAnomalyPage.tsx`, `components/priceAnomaly/*` | Price Anomaly Monitoring |
| `backend/test/priceAnomaly.test.ts` | Tests |

## Comparable products

Products in the same broad category are not simply lumped together: a ৳15,000 phone is not compared with a
৳150,000 one when better data exists. The most specific level with enough products wins:

1. **Same brand and model.** The same brand, and the same model word ("A54", "S23", "15") or mostly the same title
   words, with compatible specifications.
2. **Same category and specifications.** Specifications are read from the title and highlights: `128GB`, `8GB`,
   `6.5 inch`, `5000mAh`, `65W`, `1.5L`. At least half of them must match.
3. **Same category**, including the categories under it.
4. **The wider category**: the main category above it. This needs 3 more products than the other levels.
5. **None of these:** the result is `INSUFFICIENT_DATA`, and the listing is never held for its price.

Every level follows these rules:

- **Condition.** Only products in the same condition count. New, used ("used", "second hand", "pre-owned") and
  refurbished ("refurbished", "renewed") products are never mixed.
- **What is left out:**
  - the seller's own listings;
  - listings that aren't on sale (drafts, held or rejected by moderation);
  - listings whose price alert is open or rejected;
  - prices of 0 or above the maximum price.
- **No seller can move the reference prices.** Each seller counts for at most `PRICE_ANOMALY_MAX_PER_SELLER` (3)
  listings. ShopSphere's own products all count.
- **How many are needed.** At least `PRICE_ANOMALY_MIN_COMPARABLES` (5) at levels 1–3, and 8 at level 4.

## Statistics and scoring

All statistics are robust, and they are computed on **log prices**, because prices spread by multiples (×2, ÷2)
rather than by fixed amounts. The average is never used.

| Measure | Used for |
| --- | --- |
| Median | The reference price, and the deviation: `(price / median − 1) × 100` |
| 25th–75th percentile | The "typical range" shown to sellers |
| IQR (interquartile range) and Tukey fences | Outlier tests: outside `k × IQR` (k = 1.5) is an outlier; outside `2k × IQR` is an extreme outlier |
| MAD (median absolute deviation) | Robust z = `0.6745 × (ln price − ln median) / MAD`; above 3.5 is an extreme outlier |
| Previous price and price history | Extreme changes, and repeated changes |

The score adds up these parts, all configurable:

- **Distance from the median:** `40 × |ln(price / median)|`, at most 80. Twice or half the median gives about 28
  points; 7.4 times, or 1/7.4 of it, gives 80.
- **Outlier:** 10 points outside the fences, 20 points for an extreme outlier.
- **Reliability.** These first two parts are multiplied by `0.5 + 0.5 × confidence`. Confidence (0–1) depends on:
  - the comparison level: 1, 0.95, 0.9 or 0.75;
  - how many comparable products there are: 0.7 at a few, rising to 1 at 30;
  - how wide their prices spread: × 0.85 when the third quartile is more than 3.3 times the first.
- **Promotion.** A discount from a regular price that is itself in the usual range, of at most 60 % off, is
  treated as a promotion: its points are halved.
- **Extreme change.** A change by a factor of 3 or more (+200 % or −67 %) gives `14 × |ln(new / old)|`, at most 40.
  - It is measured against the previous price **and** the oldest price of the last 7 days, so small steps that add
    up are caught.
  - Turning the old price into the crossed-out regular price, within a normal discount, halves these points.
- **Repeated changes.** More than 3 price changes in 24 hours add 10 points.
- **Too little data.** Without comparable products the score is capped at 49, so a price is never flagged on too
  little data.

`anomalyType` names what the score is mostly about: `UNUSUALLY_LOW_PRICE`, `UNUSUALLY_HIGH_PRICE`,
`EXTREME_PRICE_CHANGE`, `INVALID_PRICE` (0, negative, or above ৳1 crore) or `INSUFFICIENT_DATA`. It is `NONE`
otherwise.

## Risk levels and what happens

| Score | Level | Listing | How |
| --- | --- | --- | --- |
| 0–29 | Normal | Approved: goes through the usual moderation | — |
| 30–49 | Low | Approved, with a warning on the form | — |
| 50–69 | Medium | **Flagged** (hidden until an admin checks it). With the seller's explanation it is **published with a warning** instead (`PRICE_ANOMALY_MEDIUM_ALLOW_WITH_EXPLANATION`). | Rule `PRICE-RISK-MEDIUM`: action flag, softened one step by an explanation |
| 70–89 | High | **Pending price review**: hidden until an admin decides | Rule `PRICE-RISK-HIGH`: action review |
| 90–100 | Critical | **Pending price review**: hidden until an admin decides | `PRICE-RISK-HIGH`, with severity critical |

The thresholds are environment variables. The actions are ordinary moderation rules, so admins can change them in
**Listing moderation → Rules**: for example, send medium risk to review, or turn a rule off.

Some rules about confidence and earlier decisions:

- If the comparison's confidence is under 50 %, the rule's action is softened one step.
- A price an admin approved, or marked a false positive, is not held again when the seller edits something else.
  A *new* unusual price opens the same alert again: there is one alert per product, never duplicates.

The listing statuses map to the moderation statuses like this:

| Odd-price status | Moderation status |
| --- | --- |
| APPROVED | `approved` |
| FLAGGED | `flagged` |
| PENDING_PRICE_REVIEW | `pending_review` (with a price finding) |
| REJECTED | `rejected` |

## Seller experience

On **Add / Edit product**, the price is checked about 0.7 s after the seller stops typing. The check reads the
title, category, brand, price, regular price and highlights:

- **Normal:** "Your price is in line with similar products", with the typical range.
- **Unusual:** "Your listed price appears significantly lower than similar products. Comparable products typically
  cost ৳20,000–৳25,000. Please verify your price before publishing." There is a matching message for higher
  prices, and one for extreme changes. The reasons are listed, along with what will happen if the price is saved.
- **Medium risk or more:** an optional **explanation** box appears, for example "Clearance of last year's model".
  The text is saved with the listing, and only admins read it.

What the check never does:

- change the price;
- block saving;
- show another seller's listing, name or price. Only the aggregate range and the median are shown.

After saving, a held listing shows the moderation status and the rule's message ("The price looks unusual compared
with similar products, so an admin will check it…"). Admin decisions are sent to the seller as a notification by
the existing moderation workflow.

## Admin guide

Open **Store admin → Price anomalies** (Price Anomaly Monitoring).

- **Summary cards:**
  - total flagged;
  - pending price review;
  - high risk and critical risk (open alerts);
  - flagged (medium);
  - approved after review, rejected, false positives.
- **Most frequently flagged categories.** Click a category to filter by it.
- **Filters:** status (Open by default: pending, flagged and clarification requested), risk level, category,
  date range, seller (shop or name).
- **Sorting:** highest risk score, largest price deviation, most recently flagged.
- **The table:** product image and name, seller, category, listed price, reference median, deviation, risk score
  and level, the main reason, review status, date flagged.
- **Review**, for one alert:
  - the listed price against the median and the typical range;
  - the deviation and the price change;
  - every reason;
  - the seller's explanation;
  - how the comparison was made: level, number of comparable products, condition, specifications, robust z,
    outlier tests, promotion;
  - the product's price history and the internal notes.

| Action | Effect |
| --- | --- |
| **Approve** | The price is fine. If only the price held the listing, it goes live, and the seller is notified. |
| **Reject** | Rejects the listing. The reason, which is required, is sent to the seller. |
| **Request clarification** | The listing becomes "changes requested". The seller is asked, with your reason, to explain or correct the price. |
| **False positive** | Like approve, and recorded as a detection error. |
| **Add note** | An internal note; the seller never sees it. |

Every decision records the admin, the time, the decision and the reason, on the alert and in the moderation and
general audit logs. If the listing has other moderation findings, approving the price says so, and the listing
waits for those to be decided in Listing moderation.

## Price history

`ProductPriceHistory` gets one entry per price change, from sellers and admins alike. It records the product, the
seller, the previous price, the new price, the percentage change, who made the change (seller or admin) and when.
Saving without a price change writes nothing. The history is shown in the admin review, and it is available at
`GET /api/v1/products/:id/price-history` to the product's seller and to admins.

## Data model and indexes

**`PriceAnomaly`**: one record per product (unique index on `product`).

| Field | What it holds |
| --- | --- |
| `product`, `seller`, `category`, `categoryId` | The listing |
| `listedPrice`, `oldPrice`, `previousPrice` | Its prices |
| `referenceMedianPrice`, `referenceLow`, `referenceHigh` | The comparable products |
| `deviationPercentage`, `absDeviation` | The deviation; `absDeviation` is for sorting |
| `priceChangePercentage` | The change from the previous price |
| `riskScore`, `riskLevel`, `anomalyType`, `confidence`, `reasons` | The analysis |
| `details` | How the comparison was made (admins only) |
| `reviewStatus` | `pending`, `flagged`, `clarification_requested`, `approved`, `rejected`, `false_positive`, or `resolved` (the seller corrected the price) |
| `sellerExplanation` | The seller's explanation |
| `adminReview` | `{ decision, reason, reviewedBy, reviewedAt }` |
| `notes` | Internal notes |
| `detectionCount`, `flaggedAt`, `lastDetectedAt` | Detection history |
| `createdAt`, `updatedAt` | Timestamps |

**`PriceAnomaly` indexes:**

- `{ product }` unique;
- `{ seller, lastDetectedAt }`;
- `{ reviewStatus, riskScore }`, `{ reviewStatus, absDeviation }`, `{ reviewStatus, lastDetectedAt }`: the list,
  in each sort order;
- `{ riskLevel, reviewStatus }`;
- `{ categoryId, reviewStatus }`;
- `{ createdAt }`.

**`ProductPriceHistory`:**

- **Fields:** `product`, `seller`, `previousPrice`, `newPrice`, `changePercentage`, `changedBy`, `createdAt`.
- **Indexes:** `{ product, createdAt }` and `{ seller, createdAt }`.

The comparable products are read with the existing product index `{ categoryId, price }`.

**Setting up the indexes.** Mongoose builds the indexes when the app starts (`autoIndex`, which the app leaves
on), as for every other model. Nothing needs to be run by hand. If a deployment turns `autoIndex` off, create the
indexes above once, for example with `PriceAnomaly.syncIndexes()` and `ProductPriceHistory.syncIndexes()` from a
Node shell.

## API

All requests are validated with Zod. The schemas are strict, so a client-sent `riskScore`, level or status is
refused with 400.

| Method & path | Who | What |
| --- | --- | --- |
| `POST /api/v1/price-anomaly/analyze` | Approved sellers, admins | Body: `{ title, category, price, oldPrice?, brand? \| brandId?, highlights?, productId? }`. Returns `{ analysis }`: `riskScore, riskLevel, anomalyType, status, listedPrice, referenceMedianPrice, typicalRange, deviationPercentage, priceChangePercentage, previousPrice, confidence, message, reasons, explanationRecommended`. Admins also get `details`. `productId` must be the seller's own (404 otherwise); its saved price and price history are used. Rate limit: `PRICE_ANOMALY_ANALYZE_RATE_LIMIT`. |
| `GET /api/v1/admin/price-anomaly` | Admin | Query: `status=open\|all\|pending\|flagged\|clarification_requested\|approved\|rejected\|false_positive\|resolved`, `riskLevel`, `category` (slug, includes the categories under it), `seller` (id or text), `from`, `to` (YYYY-MM-DD), `sort=risk\|deviation\|recent`, `page`, `limit` (20 by default, at most 100). Returns `items`, the pages and `stats`. |
| `GET /api/v1/admin/price-anomaly/:id` | Admin | `{ item, details, notes, adminReview, history, otherFindings }` |
| `PATCH /api/v1/admin/price-anomaly/:id/review` | Admin | Body: `{ action: approve\|reject\|request_clarification\|false_positive\|note, reason? }`. A reason of at least 5 characters is required for reject and request_clarification; the text is required for note. Returns `{ item, message }`. 409 `PRICE_REVIEW_CONFLICT` if the listing changed meanwhile. Rate limit: the moderation write limit. |
| `GET /api/v1/products/:id/price-history` | The product's seller, admins | `?page&limit`. Returns `history[]`. Another seller's product answers 404. |

The seller's product save accepts `priceExplanation` (at most 1000 characters) next to the other fields.

**Error codes:** `PRICE_ANOMALY_NOT_FOUND` (404), `PRICE_REVIEW_CONFLICT` (409), `PRODUCT_NOT_FOUND` (404),
`VALIDATION_ERROR` (400). The full route list is in [API_ENDPOINTS.md](API_ENDPOINTS.md).

## Performance

- **No collection scans.** Comparable products come from one indexed query per category: listed products of the
  category (and the categories under it), newest first, at most `PRICE_ANOMALY_MAX_COMPARABLES` (400). A second
  query, on `{ product }`, leaves out products with open price alerts.
- **Cache.** The result is cached per category for `PRICE_ANOMALY_CACHE_MS` (10 minutes). A price change, a new
  product or a deletion in the category clears its entries straight away.
- **Model and specification matching** run in memory on that small set.
- **Cost per check:** the price history query uses its index (`{ product, createdAt }`) and the brand lookup uses
  `nameKey`. A check takes a few milliseconds when cached, and adds only that to a save.
- **One record per product,** updated in place: there are no duplicate alerts.

## Edge cases

| Case | Handling |
| --- | --- |
| New category, or no comparable products | `INSUFFICIENT_DATA`; never flagged (score capped at 49) |
| No brand | The brand-and-model level is skipped |
| No specifications | The specifications level is skipped |
| Price 0, negative, or extremely high | 0 and very high prices are `INVALID_PRICE` (critical). The form and the API refuse negative prices with 400. |
| Promotions | A discount from a regular price in the usual range weighs half. An inflated regular price doesn't count as a promotion (MANIP-DISCOUNT handles those). |
| Flash sales | Flash prices are set by admins on top of the product's price, so they aren't seller prices and aren't analysed |
| Used or refurbished | Compared only with products in the same condition |
| Currency | Every price is in ৳ (BDT), the shop's only currency |
| Repeated changes to get past the check | Changes are measured against the oldest price of 7 days too; more than 3 changes in 24 h add points; each change is in the history |
| Seller listing many fake prices to move the reference | Their own listings are never their reference, and each seller counts at most 3 times |

## Security

- **Server-side analysis.** Every analysis is made on the server. The API refuses client-sent risk fields.
- **Sellers:**
  - can analyse only their own listings, and see only their own price history;
  - never see another seller's data, or how the comparison was made;
  - can't approve their own listing: reviews are admin-only, and the listing's status can never be set by a
    request.
- **Input validation:** numbers are finite and bounded, text is cleaned, and the schemas are strict.
- **Accountability:** every decision is audited, and the endpoints are rate limited.

## Environment variables

All of them are optional; they are also listed in `backend/.env.example`.

| Variable | Default | What it does |
| --- | --- | --- |
| `PRICE_ANOMALY_ENABLED` | `true` | `false` turns the analysis off; FRAUD-PRICE applies again |
| `PRICE_ANOMALY_LOW_THRESHOLD` / `_MEDIUM_` / `_HIGH_` / `_CRITICAL_THRESHOLD` | 30 / 50 / 70 / 90 | Where the levels start |
| `PRICE_ANOMALY_MEDIUM_ALLOW_WITH_EXPLANATION` | `true` | A medium-risk price with an explanation is published |
| `PRICE_ANOMALY_MIN_COMPARABLES` | 5 | Comparable products needed |
| `PRICE_ANOMALY_MAX_COMPARABLES` | 400 | Products read per category |
| `PRICE_ANOMALY_MAX_PER_SELLER` | 3 | Listings per seller in the reference |
| `PRICE_ANOMALY_CACHE_MS` | 600000 | Category statistics cache |
| `PRICE_ANOMALY_DEVIATION_SCALE` / `_DEVIATION_MAX` | 40 / 80 | Points for the distance from the median |
| `PRICE_ANOMALY_IQR_K` / `PRICE_ANOMALY_MAD_Z` | 1.5 / 3.5 | Outlier tests |
| `PRICE_ANOMALY_OUTLIER_POINTS` / `_EXTREME_OUTLIER_POINTS` | 10 / 20 | Outlier points |
| `PRICE_ANOMALY_CHANGE_FACTOR` / `_CHANGE_SCALE` / `_CHANGE_MAX` | 3 / 14 / 40 | Extreme changes |
| `PRICE_ANOMALY_CHANGE_WINDOW_DAYS` | 7 | Window for changes made in steps |
| `PRICE_ANOMALY_MAX_CHANGES_PER_DAY` / `_REPEAT_POINTS` | 3 / 10 | Repeated changes |
| `PRICE_ANOMALY_MAX_PROMO_DISCOUNT` / `_PROMO_FACTOR` | 0.6 / 0.5 | Promotions |
| `PRICE_ANOMALY_NO_DATA_MAX_SCORE` | 49 | Cap without comparable products |
| `PRICE_ANOMALY_MAX_PRICE` | 10000000 | Highest valid price (৳) |
| `PRICE_ANOMALY_ANALYZE_RATE_LIMIT` | 300 | Price checks per IP per 15 minutes |

## Tests and calibration

`backend/test/priceAnomaly.test.ts` (`npm test`) covers:

- **The engine:**
  - robust statistics;
  - normal, unusually high and unusually low prices;
  - extreme, step-by-step and repeated changes;
  - insufficient data;
  - invalid prices;
  - promotions, including an inflated regular price;
  - specifications, condition and model parsing, and the fallback levels;
  - condition separation and the per-seller cap.
- **The API:**
  - the seller check: what sellers see versus admins, refused client fields, roles;
  - other sellers' products;
  - a held listing opening an alert, and a normal one opening none;
  - admin approval, including no duplicate alert and no re-flagging;
  - rejection, which needs a reason;
  - review refused for sellers and customers;
  - price history, and who may read it;
  - a medium-risk price with an explanation.

**Calibration.** The project's seed data has only about 40 products, too few to calibrate on. The defaults were
calibrated on synthetic price sets instead:

- 300 sets per comparison level and spread;
- 5–45 comparable products each;
- prices log-normally spread at σ = 0.2 (tight), 0.35 or 0.6 (wide).

The results:

| Listed price vs similar products | Medium or more | High or critical |
| --- | --- | --- |
| A normal price | 0 % (tight), 0 % (σ 0.35), 2 % (wide) | 0 % |
| A 40 %-off promotion | 1 % | ≤ 1 % |
| 0.5× or 2× the median | 1–2 % | 0 % |
| 0.3× / 3× | 60–99 % (tight / σ 0.35), 20–35 % (wide) | ≤ 5 % |
| 0.2× / 5× | 80–100 % (tight / σ 0.35), 60–90 % (wide) | 80–90 % (tight / σ 0.35), 35–40 % (wide) |
| 0.1× or 10× | 100 % | 97–100 % (about half of them critical) |
| Price change ×10 without comparable products | Low (32): a warning only | — |

Recalibrate on real data once there are enough listings: raise or lower the thresholds and the weights above.

## Assumptions and limitations

- **No specifications or condition fields.** Products have neither, so both are read from the title and
  highlights. Missing specifications simply skip that level.
- **No model numbers.** The brand-and-model match uses model-looking words in the title ("A54", "15", "X1") and
  title similarity.
- **Sales history isn't used.** Order and review data exist, but sold prices are campaign and flash prices, so
  they would mix in prices the sellers didn't set.
- **Admin products aren't analysed.** Admins set their own prices; their products are only the store's reference
  data. Their price changes are still recorded in the history.
- **The examples in the spec.** "Banacci" in the original specification is this project, ShopSphere. The
  statuses APPROVED, FLAGGED, PENDING_PRICE_REVIEW and REJECTED map to the existing moderation statuses.
