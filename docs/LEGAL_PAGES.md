# Legal pages, policy acceptance and the contact form

Admins write, publish and version the shop's company and policy pages. Visitors only ever see what was published.

> The six pages the shop starts with are **drafts, not legal advice**. Nobody but admins sees them until an admin has read, corrected and published them. Have them checked by a lawyer who knows the law that applies to your business.

## Before you go live

1. **Admin > Legal pages > Business details**: fill in what is true and decided. Leave the rest empty.
2. **Admin > Sellers**: set the platform commission, also when it is 0.
3. **Admin > Legal pages**: open each page, read the preview, correct it, save the draft, publish it.
4. Compare the policies with the shop's other texts. These existing ones claim things the shop's code doesn't do or that need your confirmation:

| Text | Where |
| --- | --- |
| bKash, Nagad, Rocket and card payments, and 0% EMI. Checkout only has cash on delivery | `frontend/src/data/siteContent.js` (`announcements`, `services`, `paymentMethods`), `pages/ProductPage.jsx`, `components/auth/AuthLayout.jsx`, `components/auth/SignupShowcase.tsx` |
| "Shopping online since 2021" | `components/layout/Footer.jsx` |
| Phone, email and address shown until the business details are filled in | `siteContent.js` (`store`), `SUPPORT_EMAIL` and `SUPPORT_PHONE` for emails |
| "7-day returns", fixed text. The real number is `RETURN_WINDOW_DAYS` | `siteContent.js` (`services`) |

## Pages

| Address | Page | Before it is published |
| --- | --- | --- |
| `/about` | About Us | "being prepared", not indexed |
| `/contact` | Contact form, contact details, an introduction | the form always works |
| `/privacy-policy` | Privacy Policy | the short built-in notice |
| `/return-refund-policy` | Return & Refund Policy | "being prepared", not indexed |
| `/terms-and-conditions` | Terms & Conditions | "being prepared", not indexed |
| `/seller-policy` | Seller Policy | "being prepared", not indexed |
| `/legal/:slug` | Pages an admin added | 404 |

Every page has its version and date, a table of contents (at the side, or a box to open on a phone), links to the others and its own search tags ([SEO.md](SEO.md)).

## Writing

Plain text, never HTML: tags are removed when it is saved, and the page is built from React elements.

- `## Heading` starts a section (and an entry in the table of contents), `### Heading` a part of it
- a blank line between paragraphs, `- ` or `1. ` for lists, `**bold**`, `[link](/contact)`

### Facts

Write `{{return_window_days}}` instead of "7". The editor lists every placeholder with its current value (`services/legal/facts.ts`):

- **From the app**: return window, return reasons, delivery fee, free delivery, payment methods, cancellation rules, days until a closed account is deleted.
- **From the owner**: contact details, business identity, governing law, return delivery cost, items that can't be returned, refund time, seller payouts, prohibited products, commission. While one is empty, the page uses neutral wording that promises nothing, and the editor lists it under "To confirm before you publish".

Placeholders are filled in **when a page is published**. The text somebody agreed to therefore never changes by itself. If a fact changes later, the list says "A quoted fact has changed: publish again".

## Drafts, publishing, versions

- Saving changes the draft (`LegalPage`). `published` is a separate copy, replaced in one step.
- Publishing needs the tick "I have read this page", makes the next version number, and keeps the text in `LegalPageVersion` with who and when. Those records are never changed.
- `revision` goes up with every saved change. Saving or publishing with an older one answers 409, so two admins can't overwrite each other.
- "Use as draft" copies an earlier version into the draft. Archiving takes a page off the site and keeps its history. Only an added page that was never published can be deleted.
- Creating, editing, publishing, archiving and deleting are in the [audit log](AUDIT_LOG.md).

## Who agreed to what

`PolicyAcceptance`: `userId`, `policySlug`, `policyVersion`, `acceptedAt`, `acceptanceContext` (`registration` or `policy_update`).

Everybody agrees to the Terms and the Privacy Policy, sellers to the Seller Policy as well. The other pages are for information.

- **Signing up**: the box names the policies published at that moment, and the form sends their versions. A missing or older version is refused (`POLICY_NOT_ACCEPTED`). The acceptance is saved once the email is verified and the account exists, with the time the box was ticked. If the list changes while the form is open, the tick is removed.
- **Everyone else** (existing users, buyers who sign up with Google; new sellers tick the box with Google too): a notice above the page asks them. It blocks nothing, and nothing is saved until they press "I have read and accept".
- **New versions** ask again only if the admin marked the change as important. Small corrections don't.
- Nothing is published: nothing is asked, required or saved.

## Contact form

`POST /api/v1/contact`, for everyone. It gives a reference such as `CT-261224-7QK4M`, tells every admin (on the site, and by email as they have set), and confirms to the sender by email. The confirmation repeats nothing that was typed, as anyone can enter anyone's address, and one address gets at most 3 an hour.

Against abuse: 5 messages per IP address per 15 minutes, a hidden field that only bots fill in, at most 3 links, and the same message within 10 minutes counts once. The project has no CAPTCHA.

**Admin > Contact inquiries**: filter by status and category, search, read, reply by email (opens your mail program), set the status, and write internal notes. Notes are never in anything a customer can read. The audit log has the reference and the status only.

No IP address or browser is stored. Inquiries are part of the [data download](ACCOUNT_DATA.md) and are deleted with the account; policy acceptances stay, without a name. There is no automatic deletion of old inquiries: decide how long you keep them.

## API

| Method and path | Who |
| --- | --- |
| `GET /legal-pages`, `GET /legal-pages/:slug` | everyone, published only |
| `GET /legal-pages/pending-acceptance` | signed in |
| `POST /legal-pages/:slug/accept` `{ version }` | signed in |
| `GET /business-info` | everyone: contact details and social profiles |
| `POST /contact` | everyone |
| `GET, POST /admin/legal-pages`, `GET, PATCH, DELETE /admin/legal-pages/:id` | admin |
| `POST /admin/legal-pages/preview`, `POST /admin/legal-pages/:id/publish`, `POST /admin/legal-pages/:id/archive` | admin |
| `GET /admin/legal-pages/:id/versions`, `GET .../versions/:version`, `POST .../versions/:version/restore` | admin |
| `GET, PUT /admin/business-info` | admin |
| `GET /admin/contact-inquiries`, `GET, PATCH /admin/contact-inquiries/:id`, `POST .../:id/notes` | admin |

All under `/api/v1`.

## Settings

| Variable | Default |
| --- | --- |
| `CONTACT_RATE_LIMIT` | 5 per IP address per 15 minutes |
| `POLICY_ACCEPT_RATE_LIMIT` | 60 per account per 15 minutes |
| `LEGAL_WRITE_RATE_LIMIT` | 200 per admin per 15 minutes |

## Tests

`backend/test/legalPages.test.ts` (`npm test` in `backend`).
