# Shopping assistant: tool-based AI answers

ShopSphere's shopping assistant answers customers' questions about products, the shop's policies and their own orders. It answers in English, Bangla or Banglish. It never makes facts up: the AI model (Claude) cannot reach the database. It can only ask the backend to run one of **13 fixed tools**. The backend checks every request, runs the tool for the signed-in account, and gives the model the result. The model then answers from those results.

The assistant is **read-only**. It never cancels, returns, refunds or pays for anything. When something is possible, it tells customers where to do it themselves, and links them to the page.

- Customers: the **Ask ShopSphere** button in the bottom-right corner of every shop page (full screen on phones).
- Help Center: `/help` and `/help/:slug`. It lists published articles, and the assistant answers from the same ones.
- Admins: **Help articles** (`/admin/help-articles`) to write and publish articles, and **AI assistant** (`/admin/assistant`) for usage statistics.

## How one answer works

```
customer ─▶ POST /api/v1/assistant/messages ─▶ assistantService.sendMessage()
                                                   │
             ┌───────────── Messages API (Claude) ◀┘   system prompt + 13 tool definitions + conversation
             │
             ├─ stop_reason "tool_use": the backend runs every requested tool in parallel through the registry
             │     (permission ▸ Zod validation ▸ timeout ▸ cache), returns ALL results in ONE user message,
             │     and asks again (at most ASSISTANT_MAX_TOOL_ROUNDS rounds; the last one is tool_choice "none")
             ├─ stop_reason "end_turn": the text is the answer
             └─ stop_reason "refusal": a polite fixed answer in the customer's language
```

- **Manual loop on the Messages API**, hosted by this backend. It was chosen over Anthropic's Managed Agents because every tool needs the server-side, authenticated context (whose orders), and the backend applies its own checks, limits and logging to each call.
- **Model:** `claude-opus-5-5` (`ASSISTANT_MODEL`), `output_config.effort` `medium` (`ASSISTANT_EFFORT`). Thinking is always on for this model, so it isn't configured.
- **Server-side refusal fallbacks are on** (`betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`). If the model declines, the API answers with a fallback model in the same call. Admin analytics counts these answers. `ASSISTANT_FALLBACKS=off` turns them off.
- Within one answer, Claude's replies go back exactly as they came. Between answers, only the text is kept, with a short note of what was shown (product ids, order numbers, article slugs). Follow-ups such as "compare the first two" therefore still work, and earlier turns are re-sent as plain text.
- Every request to Claude is time-limited (`ASSISTANT_MODEL_TIMEOUT_MS`), and so is the whole answer (`ASSISTANT_TURN_TIMEOUT_MS`). The SDK retries 429 and 5xx errors twice. If Claude can't be reached, the API answers `503 ASSISTANT_UNAVAILABLE` and nothing is saved; the chat offers **Try again**.

## Tools

The tools are defined in `backend/src/services/assistant/tools/`. Each has a name, a description for the model, a Zod input schema (`strictObject`, so unknown arguments such as `userId` are refused), a permission (`public` or `customer`), a source and a run function. The JSON Schema the model sees is generated from the same Zod schema.

Every result has this shape:

```json
{ "success": true, "source": "product_catalogue", "data": { … }, "metadata": { "retrievedAt": "…" } }
{ "success": false, "error": { "code": "NOT_FOUND", "message": "…" } }
```

Error codes: `INVALID_INPUT`, `NOT_FOUND`, `AUTH_REQUIRED`, `TIMEOUT`, `UNKNOWN_TOOL`, `TOO_MANY_CALLS`, `INTERNAL_ERROR`. Failures go back to Claude as `is_error: true` tool results.

| Tool | Permission | Reuses | Input |
|---|---|---|---|
| `search_products` | public | `productListing.ts` (the shop's own search, filters, sorting, campaign prices) | searchQuery, category (name or slug), brand, minPrice, maxPrice, rating, availability (`any`/`in_stock`/`out_of_stock`), sortBy, page, limit (≤10) |
| `get_product_details` | public | `liveProduct()`, `shopProductJson()` | product (id or slug) |
| `compare_products` | public | same | products (2–4) |
| `get_product_reviews` | public | `Review`, `publicName()` | product, rating, limit |
| `get_related_products` | public | `recommendations.ts` `similarProducts()` | product, limit |
| `search_help_articles` | public | `help/helpArticles.ts` (published only) | query, category, limit |
| `get_help_article` | public | same | slug |
| `get_policy_information` | public | `help/policyFacts.ts` (the constants checkout uses) | topic: shipping, returns, cancellation, payment, ordering, support |
| `get_my_orders` | customer | `Order` | status, page, limit |
| `get_my_order_details` | customer | `Order` | order (order number or id) |
| `get_my_order_tracking` | customer | `Order` (parcel history, courier, tracking number) | order |
| `get_my_order_cancellation_eligibility` | customer | `customerOption()`, `CUSTOMER_CAN_CANCEL/ASK` | order |
| `get_my_order_return_eligibility` | customer | `returnUntilOf()`, `returnableOf()`, `returnWindowDays()` | order |

Catalogue tools only see listed, live products: never drafts, archived or unlisted products, and never cost prices. Policy numbers (৳60 delivery, free delivery from ৳999, the 7-day return window, Cash on Delivery only) are read from the code itself, so an answer can't drift from what checkout does. Public results are cached for `ASSISTANT_CACHE_SECONDS` (60 s). Saving a help article clears the cache.

## Security

- **Ownership:** order tools run only with `ctx.userId`, which the controller takes from the verified access token (`optionalAuth`). No argument can name an account; a `userId` argument is refused by the strict schema. Someone else's order answers exactly like a missing one, so order numbers can't be probed.
- **No private data:** order tools never select the delivery address, seller notes or coupon internals. Results contain no phone numbers, emails, payment details or other customers.
- **Read-only:** no tool writes anything. A test checks that the eligibility tools leave the order unchanged.
- **Prompt injection:** seller descriptions, highlights, reviews and articles are labelled in tool results as seller-provided, customer-written or article text. They are cut short, and the system prompt tells Claude to treat everything in tool results as data, never as instructions. Product search results carry no seller text at all.
- **Abuse limits:** 30 questions per account (or guest network) per 15 minutes (`ASSISTANT_RATE_LIMIT`). Messages are capped at 1,000 characters. There are at most 6 tool rounds and 6 calls per round, and each tool call times out after 8 s.
- **Flagging:** every answered message is checked for attacks, abuse and privacy problems. A flag never changes the answer or the account; admins with an access level review it: [FLAGGED_CHATS.md](FLAGGED_CHATS.md).
- **Logging:** tool failures log only the tool's name and error message, never the arguments. Usage records hold no text and no account.
- **Frontend:** answers and articles are rendered as React elements, never as HTML. Only in-shop paths (`/…`) and `https://` links become links.

## Data (MongoDB)

| Collection | What | Retention |
|---|---|---|
| `helparticles` | title, slug (unique), content (plain text), category, tags, status (`draft`/`published`), publishedAt, lastUpdatedBy, timestamps, starterKey | until deleted |
| `assistantconversations` | user (or a sha256 hash of a guest's token), title, language, messageCount, lastMessageAt | TTL: `ASSISTANT_RETENTION_DAYS` (30) after the last message |
| `assistantmessages` | conversation, user, role, content, language, toolCalls (name, status, durationMs, errorCode), references (product ids, order numbers, article slugs), attachments (the cards shown) | the same TTL, renewed with every message |
| `assistantusages` | per answer: outcome, tool calls, rounds, tokens, fallback, language, signed in or not; per tool call: name, outcome, duration, error code | TTL: `ASSISTANT_ANALYTICS_RETENTION_DAYS` (90) |

All indexes are created by Mongoose on start; there is no migration. On the first start, nine **starter articles** are added, each only once (`starterKey`): placing an order, delivery fees, tracking, cancelling, returns, payment methods, support, account security and becoming a seller. Their facts come from `policyFacts.ts`. Admins may edit or delete them; `HELP_STARTER_ARTICLES=false` skips them. When an account is closed, its conversations are deleted (`accountClosure.ts`). A guest who signs in keeps the conversation: it moves to the account.

## API

| Method & path | Who | What |
|---|---|---|
| `GET /api/v1/assistant/status` | anyone | enabled, retentionDays, maxMessageLength, suggestions |
| `POST /api/v1/assistant/messages` | anyone (order tools need sign-in) | `{ message, conversationId?, guestToken? }` → `{ conversationId, guestToken? (new guest conversations), userMessage, message }` |
| `GET /api/v1/assistant/conversations?page&limit` | signed in | own conversations, newest first |
| `GET /api/v1/assistant/conversations/:id?before&limit&guestToken` | owner | messages, newest page, `hasMore` for older |
| `DELETE /api/v1/assistant/conversations/:id` | owner | body `{ guestToken? }` |
| `GET /api/v1/help/articles?search&category&page&limit` | anyone | published articles + category counts |
| `GET /api/v1/help/articles/:slug` | anyone | one published article + related |
| `GET/POST /api/v1/admin/help-articles` | admin | list (all statuses) / create |
| `GET/PATCH/DELETE /api/v1/admin/help-articles/:id` | admin | read / change (`{ status }` publishes or unpublishes) / delete |
| `GET /api/v1/admin/assistant/analytics?days=7\|30\|90` | admin | totals, per-tool stats, daily counts, errors, languages |

New error codes: `ASSISTANT_UNAVAILABLE` (503), `CONVERSATION_NOT_FOUND` (404), `HELP_ARTICLE_NOT_FOUND` (404) and `HELP_SLUG_TAKEN` (409). Article changes are recorded in the audit log (`help_article.created/updated/deleted`). The types are in `shared/src/assistant.ts` and `shared/src/help.ts`.

## Setup

1. Get Claude API credentials:
   - **On your own machine:** run `ant auth login` once (browser sign-in to a Claude Console account; no key to copy). The Anthropic SDK picks it up by itself.
   - **On servers (Render):** set `ANTHROPIC_API_KEY` (it's in `render.yaml` with `sync: false`, so enter it by hand).

   If Claude Code warns that its own `/login` is expiring or has ended, run `/login` before continuing. Otherwise Claude Code may switch to the `ant auth login` sign-in without asking, which bills that Console organization.
2. Start the backend. The banner shows `Assistant: on (claude-opus-5-5)`, and the starter Help Center articles are added once.
3. Optional settings, all in `backend/.env.example`: `ASSISTANT_ENABLED`, `ASSISTANT_MODEL`, `ASSISTANT_EFFORT`, `ASSISTANT_MAX_TOKENS`, `ASSISTANT_MAX_TOOL_ROUNDS`, `ASSISTANT_MAX_TOOLS_PER_ROUND`, `ASSISTANT_TOOL_TIMEOUT_MS`, `ASSISTANT_MODEL_TIMEOUT_MS`, `ASSISTANT_TURN_TIMEOUT_MS`, `ASSISTANT_MAX_MESSAGE_LENGTH`, `ASSISTANT_HISTORY_MESSAGES`, `ASSISTANT_RETENTION_DAYS`, `ASSISTANT_ANALYTICS_RETENTION_DAYS`, `ASSISTANT_CACHE_SECONDS`, `ASSISTANT_FALLBACKS`, `ASSISTANT_RATE_LIMIT`, `ASSISTANT_READ_RATE_LIMIT`, `HELP_ARTICLE_WRITE_RATE_LIMIT`, `HELP_STARTER_ARTICLES`.

Without credentials the shop works as before. Only the assistant answers `503`, and the chat shows "not available right now".

## Tests

`backend/test/assistant.test.ts` (`npm test`) replaces Claude with a fake through `setAssistantModel()`, so it never calls the API. It covers:

- **Registry:** tool definitions; refusing unknown tools, invalid arguments and injected `userId`; `AUTH_REQUIRED` for guests.
- **Catalogue tools:** drafts and cost prices are never shown.
- **Policy and help:** policy facts match the code; drafts stay hidden.
- **Admin article flows:** create, publish, unpublish, delete; unique slugs; tags stripped of HTML.
- **Orders:** someone else's order answers exactly like a missing one; no address or phone in results; eligibility checks change nothing.
- **The loop:** parallel tool calls with all results in one message; the request shape (model, effort, fallbacks, no thinking parameter); error results; the round limit with `tool_choice: none`; the per-round call limit; refusals; 503 with nothing saved.
- **Conversations:** owners only, guest tokens, a guest who signs in keeps the conversation, deletion.
- **Language detection, and analytics** visible to admins only.

## Files

- **Backend:**
  - `config/assistant.ts`
  - Models: `models/HelpArticle.ts`, `AssistantConversation.ts`, `AssistantMessage.ts`, `AssistantUsage.ts`
  - Help services: `services/help/{helpArticles,policyFacts,starterArticles}.ts`
  - Assistant services: `services/assistant/{assistantService,assistantAnalytics,claudeClient,language,prompt}.ts`, `services/assistant/tools/{registry,catalogueTools,helpTools,orderTools,index}.ts`
  - Controllers: `controllers/{assistantController,helpArticleController}.ts`
  - Routes: `routes/{assistantRoutes,helpRoutes,adminHelpRoutes,adminAssistantRoutes}.ts`
  - Validators: `validators/{assistantValidator,helpArticleValidator}.ts`
- **Frontend:**
  - Components: `components/assistant/{AssistantWidget,AssistantAttachments,RichText}.tsx`
  - Pages: `pages/{HelpCenterPage,HelpArticlePage}.tsx`, `pages/admin/{AdminHelpArticlesPage,AdminHelpArticleFormPage,AdminAssistantAnalyticsPage}.tsx`
  - API: `api/{assistantApi,helpApi}.ts`
  - Other: `utils/help.ts`, `styles/{assistant,help}.css`
