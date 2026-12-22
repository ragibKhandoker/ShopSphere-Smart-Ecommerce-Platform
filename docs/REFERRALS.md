# Refer a friend

A customer invites a friend by email or with a personal link. The friend gets a coupon for joining; the customer gets
one once the friend's first qualifying order is delivered and paid.

| Page | For |
| --- | --- |
| `/account/refer-a-friend` | Customers and sellers: invite, link, rewards, numbers, history |
| `/register?ref=CODE` | The friend |
| `/admin/referrals` | Admins: totals, every referral, what looks suspicious, the rules |

Referral coupons are ordinary personal coupons ([COUPONS.md](COUPONS.md)) and invitations go through the email queue
([EMAIL.md](EMAIL.md)). There is no second coupon or email system.

## The way of a referral

```
invited ──> registered ──> pending_purchase ──> completed
   │             └──────── an order that can count ──┘ │
expired                cancelled <─────────────────────┘ refunded
```

| Status | Meaning |
| --- | --- |
| `invited` | The email was sent, nobody joined yet |
| `registered` | The friend has an account. Their coupon exists |
| `pending_purchase` | The friend placed an order that can count |
| `completed` | That order qualified. The referrer's coupon exists |
| `expired` | Nobody joined within the link's validity (30 days) |
| `cancelled` | The email couldn't be delivered, the order was refunded, an account was closed, or an admin stopped it |

### Signing up

1. `GET /api/v1/referrals/validate/:code` answers with a token the server has signed. The browser keeps it in
   `localStorage` (`ss_referral`) until the sign-up, for 30 days at most. The newest valid link wins.
2. The token goes along with the sign-up form or the Google sign-in as `referralToken`. The server checks the
   signature, the date, the referrer's account and that the two are not the same person.
3. With the email form, the referrer is stored in the pending registration, and only there. `User.referredBy` is set when
   the account is created and can't be changed.
4. `joinReferral` records the referral, creates the friend's coupon and tells both.

A wrong or old link never stops a sign-up; the page says so and the account is created without a referral. A friend who
signs up with another address than the invited one also counts, as "joined through your link".

### The qualifying order

All of these, by default:

- it is the first order of the friend that meets the rest, placed after signing up,
- the products cost ৳1,000 or more, before any discount and without delivery,
- it is delivered **and** paid (cash on delivery is paid at delivery).

`reviewReferral` runs after every change of an order and looks at all of the friend's orders as they are then, so it
doesn't matter in which order things happen or whether something happens twice.

### Refunds and cancellations

- An order cancelled before it counted: the referral waits for the next order.
- The qualifying order is refunded or cancelled later, or too little of it is left: the referral is cancelled for good and
  the referrer's unused coupon is switched off. The minimum that applied when it was completed is the one that counts.
- If the referrer had already used the coupon, that order stays as it is and admins see the flag *Refunded after the reward
  was used*.
- The friend keeps their coupon for joining. It is only taken back when an admin cancels the referral.

## The coupons

| | Referrer | Friend |
| --- | --- | --- |
| Code | `REF-REWARD-XXXXXXXX` | `REF-FRIEND-XXXXXXXX` |
| When | The friend's order qualified | The account exists |
| Default | 10% off, up to ৳500, on an order of ৳1,000 or more | The same |

Both belong to one account, work once and are valid for 30 days. The friend also gets the welcome coupon; one coupon can be
used per order. A unique index on referral and side (`one_per_referral_side`) means there is never a second one.
The first step and the last (`rewardStatus` `pending` → `issued`, `revoking` → `revoked`) are stored, so if the server stops
in between, the sweep finishes it. It runs every half minute, with the emails.

## Limits

| Limit | Default | Counted by |
| --- | --- | --- |
| Invitations per customer per day | 10 | Account and day in Bangladesh; starts again at midnight |
| Invitations to one address | 3 in 30 days | Address, from **all** customers together |
| Attempts | 30 per hour | Account (`REFERRAL_INVITE_RATE_LIMIT`) |
| Codes checked | 60 per 15 minutes | IP (`REFERRAL_CHECK_RATE_LIMIT`) |

The first two live in `ReferralQuota`. An invitation takes its place in one atomic update that only works while there is
room, so requests at the same moment can't go over the limit. If nothing is sent after all, the place is given back.
Refused invitations don't count. For the limit per address, `a.b+x@gmail.com` and `ab@gmail.com` are the same mailbox;
only a hash of it is stored.

## Against abuse

- The browser never says who the referrer is, what a reward is worth or which order counts. It only sends an address or a
  signed token.
- Inviting or referring yourself is refused, also with another spelling of the same mailbox.
- One account can have one referrer (unique index), and existing customers can't be referred.
- "This email address can't be invited" deliberately doesn't say whether it has an account.
- Customers see friends only as `a***@gmail.com`, never a name, an order number or an amount.
- These are only **flagged** for admins and never stop a referral, because families share a connection and a phone:

| Flag | Meaning |
| --- | --- |
| `same_network` | The friend signed up from an address one of the referrer's devices uses |
| `same_phone` | The friend's account or order has one of the referrer's phone numbers |
| `many_signups` | More than 5 friends joined through one code within a day |
| `reward_spent` | The order was refunded after the reward was used |

Admins mark a flagged referral as reviewed, or cancel it. Both are in the [audit log](AUDIT_LOG.md), as are changes of the
rules.

## Changing the rules

On `/admin/referrals`: on or off, both coupons, the minimum order, how far the order must be, validity and limits. They are
saved in the database. The starting values and allowed ranges are in `backend/src/config/referralConfig.ts`.

- Coupons already given out and completed referrals keep their rules. Referrals still open follow the new ones.
- Switched off: no new invitations, and links don't count. Friends who have joined already still earn the reward.

## Notifications

In the app and by email, under *Referrals and rewards* (`referralUpdates`) in the
[notification settings](NOTIFICATION_PREFERENCES.md):

| Type | To | When |
| --- | --- | --- |
| `referral_invited` | Referrer | The invitation was sent (in the app only) |
| `referral_joined` | Referrer | The friend has an account |
| `referral_reward` | Referrer | The order qualified, with the coupon |
| `referral_welcome` | Friend | Joined, with the coupon |
| `coupon_expiring` | Owner | 3 days before an unused referral coupon ends |

## Database

| Collection | What is new |
| --- | --- |
| `referrals` | One document per friend: both accounts, address, code, status, dates, order, both coupons, flags |
| `referralquotas` | The invitation counters. Rows delete themselves |
| `referralsettings` | The rules saved by an admin |
| `users` | `referralCode` (unique, made when first needed), `referredBy`, `referralJoinedAt`, `referralPending` |
| `pendingregistrations` | `referredBy` |
| `coupons` | Category `referral`; `referral`, `referralRole`, `remindedAt` |

Nothing has to be migrated: every new field is optional and existing accounts get a code when they open the page.
The indexes are created when the server starts.

When an account is deleted, its open referrals end and the addresses are removed from all of its referrals
([ACCOUNT_DATA.md](ACCOUNT_DATA.md)). The data download contains the addresses the customer invited themselves; friends who came
through a shared link are listed without one.

## API

Errors have the usual form (`success: false`, `code`, `message`, and `errors` per field). Types: `shared/src/referral.ts`.

| Method | URL | |
| --- | --- | --- |
| POST | `/api/v1/referrals/invite` | 🔒 `{ email }` → 201 `message`, `referral`, `limit` |
| GET | `/api/v1/referrals/dashboard` | 🔒 `program` (the rules), `code`, `link`, `limit`, `stats` |
| GET | `/api/v1/referrals/history` | 🔒 `status` (all, or one of the six), `page`, `limit` → `referrals`, `total`, `page`, `pages` |
| GET | `/api/v1/referrals/rewards` | 🔒 `coupons`: the account's referral coupons |
| GET | `/api/v1/referrals/validate/:code` | Public: `valid`, `token`, `expiresAt`, `offer` |
| GET | `/api/v1/admin/referrals` | Admin: `status` (also `suspicious`), `search` (name, email, code), `page`, `limit` |
| GET | `/api/v1/admin/referrals/stats` | Admin: the totals |
| GET, PUT | `/api/v1/admin/referrals/settings` | Admin: the rules |
| PATCH | `/api/v1/admin/referrals/:id` | Admin: `{ action: 'approve' \| 'cancel', note? }` |

`POST /api/v1/auth/register` and `POST /api/v1/auth/google` take an optional `referralToken`; a new member's answer has
`referralCoupon` beside `welcomeCoupon`.

| Code | Status | When |
| --- | --- | --- |
| `REFERRAL_SELF` | 400 | The customer's own address |
| `REFERRAL_CODE_INVALID` | 404 | Wrong code, blocked account, or the programme is off |
| `REFERRAL_DUPLICATE` | 409 | This customer's invitation to the address is still open |
| `REFERRAL_NOT_POSSIBLE` | 409 | The address can't be invited |
| `REFERRAL_DISABLED` | 409 | The programme is off |
| `REFERRAL_DAILY_LIMIT` | 429 | The day's invitations are used up; `retryAfter` in seconds |
| `REFERRAL_EMAIL_LIMIT` | 429 | The address was sent enough invitations |
| `EMAIL_UNAVAILABLE`, `EMAIL_SEND_FAILED` | 503 | Nothing was sent, and nothing was counted |

## Going live

- The site's address has to be configured (`CLIENT_URL`), or there is no link for the email and inviting answers
  `EMAIL_UNAVAILABLE`.
- The usual `EMAIL_*` settings, and the email worker running.
- Optional: `REFERRAL_INVITE_RATE_LIMIT`, `REFERRAL_CHECK_RATE_LIMIT`. Nothing new is required.

## Testing

`npm test` in `backend` covers this in `test/referrals.test.ts`, with an in-memory database and no real email.
