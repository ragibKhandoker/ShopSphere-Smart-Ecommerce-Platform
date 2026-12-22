# Product Q&A

Customers ask questions about a product from its page. The product's seller answers, and the answer is
shown publicly on the product page. For ShopSphere's own products (products with no seller), the
ShopSphere team (admins) answers. Shoppers can mark questions helpful and report bad questions or answers.
Admins moderate reported content by hiding it. Nothing is deleted by moderation.

Everything is plain text. Tags are removed on the server, and the pages always show text, never HTML.

## Who can do what

| Action | Who |
| --- | --- |
| Read questions and answers | Everyone, including guests |
| Ask a question | Signed-in customer accounts, about a product that is on sale |
| Vote "helpful", report | Any signed-in account; you can't report your own question or answer |
| Answer, edit an answer | The product's own seller, once their shop is approved. Admins answer for ShopSphere's own products |
| Hide or restore content, dismiss reports | Admins |
| Delete a question | Nobody. Sellers can't delete questions; admins hide them, and the record is kept |

The account always comes from the access token. Ownership is checked against the question's `seller`.
A seller who tries to answer another shop's question gets 403 `FORBIDDEN`.

## API

All responses use the standard envelope: `{ success: true, ... }` or `{ success: false, code, message }`.

### Product page

`GET /api/v1/products/:productId/questions?sort=newest|oldest|answered|unanswered&search=&page=1&limit=5` (public; with a token it also fills in `votedByMe` and `mine`)

```json
{
  "success": true,
  "questions": [
    {
      "id": "665f…",
      "question": "Does it come with a charger?",
      "askedBy": "Rahim K.",
      "createdAt": "2026-12-10T08:00:00.000Z",
      "status": "answered",
      "answer": { "text": "Yes, 25W.", "by": "Gadget House", "verified": true, "official": false, "answeredAt": "…", "edited": false, "updatedAt": null },
      "helpful": 3, "votedByMe": false, "mine": false
    }
  ],
  "total": 12, "page": 1, "pages": 3,
  "counts": { "all": 12, "answered": 9, "pending": 3 }
}
```

The response never includes an email address, an account id or the list of voters.

`GET /api/v1/products/:productId/questions/search?q=battery` returns the same response, filtered by `q`.

`POST /api/v1/products/:productId/questions` with body `{ "question": "…" }` (customer only). It returns 201 with `{ message, question }`. Errors:

| Status | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | The question is not 10–1000 characters, the body has unknown fields, or the question looks like spam (more than 2 links, or one character repeated 20+ times) |
| 401 | `NO_TOKEN` | Not signed in |
| 403 | `FORBIDDEN` | A seller or admin account |
| 404 | `PRODUCT_NOT_FOUND` | The product doesn't exist, is inactive, a draft or archived |
| 409 | `CONFLICT` | The same question was already asked about this product, or 5 of your questions about it are still unanswered |
| 429 | `RATE_LIMITED` | More than `QUESTION_RATE_LIMIT` questions in 15 minutes |

### One question

- `POST /api/v1/questions/:questionId/helpful` turns the caller's vote on or off and returns `{ helpful, votedByMe }`.
  - Each account has one vote. The toggle is atomic, so double clicks can't count twice.
  - The client can't set the count.
  - Hidden questions return 404.
- `POST /api/v1/questions/:questionId/report` with body `{ "target": "question" | "answer", "reason": "spam" | "offensive" | "irrelevant" | "misleading" | "other", "note"?: "…" }`.
  - Returns 201 when the report is saved.
  - The same account reporting the same target again gets 409.
  - Reporting your own content gets 403.
- `GET /api/v1/questions/my-questions?page=&limit=` (customer) returns the caller's questions, newest first.
  - Questions a moderator hid are included, marked `hidden: true`.
  - `product.id` is null when the product is no longer on sale.

### Seller Center

- `GET /api/v1/seller/questions?status=all|unanswered|answered|recent&product=&search=&sort=newest|oldest&question=&page=&limit=`
  - Returns `{ questions, total, page, pages, stats: { total, unanswered, answered, recent }, products: [{ id, title }] }`.
  - `recent` means the last 7 days.
  - Hidden questions are left out.
- `GET /api/v1/seller/questions/unanswered` returns the same list, unanswered questions only.
- `POST /api/v1/seller/questions/:questionId/answer` with body `{ "answer": "…" }` (5–2000 characters) publishes the answer.
  - The status becomes `answered` and the customer is notified.
  - Returns 409 if the question is already answered.
- `PUT /api/v1/seller/questions/:questionId/answer` edits the answer.
  - Sets `isEdited`.
  - The earlier text is added to `answerRevisions` (the last 20 versions are kept).
  - Sends no new notification.
  - Returns 409 `EDIT_CONFLICT` if the answer changed in the meantime.

Answering needs an approved shop: 403 `SELLER_NOT_APPROVED` otherwise.

### Admin

- `GET /api/v1/admin/questions?status=reported|unanswered|hidden|all&search=&question=&page=&limit=`
  - Returns every question, with `shop` (null for ShopSphere's own), the open `reports`, the `moderation` history, and `counts` for each tab.
- `PATCH /api/v1/admin/questions/:questionId` with body `{ "action": "…", "note"?: "…" }`. The actions are:
  - `hide_question`
  - `restore_question`
  - `hide_answer`
  - `restore_answer`
  - `dismiss_reports`
- `POST` and `PUT /api/v1/admin/questions/:questionId/answer` answer or edit questions about ShopSphere's own products. Questions about a seller's product return 403.

What moderation does:

- **Hide question:** the question and its answer leave the product page and Seller Center. The asker still sees it, marked. All open reports become `resolved`.
- **Hide answer:** the question shows as unanswered again, so the seller can write a new answer. The hidden text stays in `answerRevisions`. Open reports on the answer become `resolved`.
- **Dismiss reports:** the reports become `dismissed` and the content stays.
- Every action is added to the question's `moderation` list (who, when, note) and to the audit log as `question.moderated`.

## Data

`ProductQuestion` (models/ProductQuestion.ts):

- `product`, `seller` (null = ShopSphere), `customer`.
- `productTitle`, `productImage`: copies, so lists still make sense after the product is deleted.
- `question` (immutable), `status` (`pending` | `answered`).
- `answer`, `answeredBy`, `answeredAt`, `answerUpdatedAt`, `isEdited`, `answerRevisions[]`.
- `helpfulVotes[]` (never sent to the browser), `helpfulCount`.
- `hidden`, `answerHidden`, `openReports`, `moderation[]`, plus the timestamps.

Indexes:

- product + hidden + date, and product + status + date (product page).
- seller + status + date, and seller + date (Seller Center).
- customer + date (My questions).
- openReports + updatedAt (admin's Reported tab).

`QuestionReport` (models/QuestionReport.ts):

- `question`, `target`, `reporter`, `reason`, `note`.
- `status` (`open` | `resolved` | `dismissed`), `handledBy`, `handledAt`.
- Unique on question + target + reporter, so each account reports each target once.

## Notifications

These use the existing notification system (saved, then pushed live over Socket.IO):

| Event | To | Type | Link |
| --- | --- | --- | --- |
| New question | The seller, or every active admin for ShopSphere's own products | `new_question` | `/seller/questions?question=ID` or `/admin/questions?status=all&question=ID` |
| First answer | The customer who asked | `question_answered` | `/product/:id#questions` |

Each notification has a unique key (`question:<id>`, `answer:<id>`), so it is never sent twice. Edits,
and answering again after a moderator hid an answer, don't send another notification.

## Accounts

- **Account closing:** the "reviews" deletion step also deletes the account's unanswered questions (and their reports) and removes its helpful votes. Answered questions stay, because the answer helps other shoppers, and are shown as from "ShopSphere customer".
- **Account data download:** includes `productQuestions` in the JSON and `product_questions.csv` in the ZIP.

## Settings (backend `.env`, all optional)

| Variable | Default | Meaning |
| --- | --- | --- |
| `QUESTION_RATE_LIMIT` | 10 | Questions per account per 15 minutes |
| `QUESTION_VOTE_RATE_LIMIT` | 120 | Helpful votes per account per 15 minutes |
| `QUESTION_REPORT_RATE_LIMIT` | 20 | Reports per account per 15 minutes |
| `ANSWER_RATE_LIMIT` | 120 | Answers, edits and moderation actions per account per 15 minutes |
| `QUESTION_PENDING_PER_PRODUCT` | 5 | Unanswered questions one customer may have about one product |

## Frontend

- **Product page:** the "Questions & Answers" section, between the product information and the recommendations (components/questions/ProductQuestions.tsx). It has:
  - An Ask modal with a character counter. Guests are sent to sign in, then come back to `#questions`.
  - Search and sort.
  - Helpful and Report buttons.
  - Load more.
  - Skeleton, empty and error states.
- **`/account/questions`:** My questions (customers).
- **`/seller/questions`:** Product questions in Seller Center. It has:
  - Summary cards and filter tabs.
  - Product filter, search and sort.
  - An answer/edit modal.
  - A notification's link opens the answer box for its question.
- **`/admin/questions`:** Product Q&A. It has:
  - Reported, Unanswered, Hidden and All tabs.
  - Reports and moderation history.
  - Hide and restore actions with an optional note.
  - Answers for ShopSphere's own products.

## Known limitations

- Search is a case-insensitive text match (escaped regex), not full-text search with relevance or Bangla stemming.
- There is no automatic hiding after many reports: an admin decides every time.
- A seller can't see who reported their answer, and a reporter isn't told what was decided.
- The spam check is simple (links and repeated characters). It doesn't recognise phone numbers or other contact details.
