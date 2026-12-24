import LegalPage, { type SystemPage } from '../../models/LegalPage.ts';

// First drafts of the six standard pages (docs/LEGAL_PAGES.md). They are added once, as DRAFTS: nobody sees them until an
// admin has read, corrected and published them. They are not legal advice.
//
// Rules for these texts: describe only what the shop's code really does; no company history, no promises, no
// certifications, no numbers that aren't a setting. Whatever only the owner can decide is a {{placeholder}}
// (services/legal/facts.ts), so the four policies all quote the same rule.

interface Starter {
  slug: SystemPage;
  title: string;
  description: string;
  seoTitle: string;
  seoDescription: string;
  content: string;
}

const STARTERS: Starter[] = [
  {
    slug: 'about',
    title: 'About {{site_name}}',
    description: 'An online marketplace where shops across Bangladesh sell, and you order everything in one place.',
    seoTitle: 'About {{site_name}}',
    seoDescription: 'What {{site_name}} is, what you can do here as a shopper or a seller, and how to reach us.',
    content: `## Our story

{{site_name}} is an online marketplace. Independent shops and {{site_name}} itself list their products side by side, and customers find, compare and order them in one place.

## Our mission

To make buying and selling online simple and clear: honest product information, a price you can see before you order, and an order you can follow until it reaches you.

## Our vision

A marketplace where a small shop can reach customers across the country, and customers know who they are buying from.

## What we offer

### For shoppers

- Products from many categories and brands, with search and filters
- Reviews, ratings, and questions answered by the shop
- Order status for every parcel, with the courier and tracking number once the shop adds them
- Payment by {{payment_methods}}
- Returns you can request online

### For sellers

- Your own shop page, opened after a review by our team
- Tools to manage products, stock, orders and returns
- Sales analytics, and messages with your customers

## Why choose {{site_name}}

- **You see who sells.** Every product shows its shop.
- **Shops are reviewed.** Each new shop is reviewed by an admin before it can sell, and listings go through moderation checks.
- **You stay in control.** You can download your account data or close your account yourself.
- **Help is easy to find.** Read the [Help Center](/help), ask the shop, or [write to us](/contact).

## Get in touch

{{contact_details}}`,
  },
  {
    slug: 'contact',
    title: 'Contact {{site_name}}',
    description: 'Send us a message. We’ll give you a reference number, so you can ask about it again.',
    seoTitle: 'Contact {{site_name}}',
    seoDescription: 'Contact {{site_name}} about an order, a payment, a return, selling, or a technical problem.',
    content: `## Before you write

- **About a product:** ask on the product page, or chat with the shop.
- **About an order:** include the order number. You find it under [My orders](/my-orders).
- **To return something:** open the order under [My orders](/my-orders) and choose Return items.
- **Common questions:** the [Help Center](/help) may already have the answer.

Never send us your password or a verification code. We don’t ask for them.`,
  },
  {
    slug: 'privacy-policy',
    title: 'Privacy Policy',
    description: 'What {{site_name}} keeps about you, why, who receives it, and the choices you have.',
    seoTitle: 'Privacy Policy | {{site_name}}',
    seoDescription: 'What {{site_name}} keeps about you, why, who receives it, and how to see, correct, download or delete it.',
    content: `This policy explains how {{site_name}} handles personal information when you visit the site, buy, or sell.

## Information we collect

**Information you give us**

- Your account: name, email address, phone number, and, if you add them, a photo, date of birth and delivery addresses
- Your orders: what you bought, delivery details, notes, cancellations and returns
- What you write: reviews, product questions, messages to shops, questions to the shopping assistant, and messages to our team
- If you sell: your shop’s name, business type, contact details and listings

**Information recorded when you use the site**

- Sign-in security: the devices and browsers you sign in from, with the time, IP address and approximate location
- Your activity: wishlist, cart, followed shops and recent searches
- With your permission: products you viewed, and visits counted without naming you
- A record of important account actions, such as sign-ins and changes to your account

We don’t collect card numbers. Payment is by {{payment_methods}}.

## How we use information

- To run your account and handle orders, deliveries, cancellations, returns and refunds
- To send messages about your account and orders, and offers if you have asked for them
- To answer your questions and give support
- To keep the site secure and prevent misuse, including automatic checks of cash-on-delivery orders that use your order history, such as cancelled orders and failed deliveries. Such a check can ask you to confirm an order or your phone number, or have a person look at it first
- To check product listings, including with automatic tools
- To improve search and the site

## Cookies and tracking

The [Cookie Policy](/cookie-policy) lists what the site stores in your browser and why. Optional cookies are used only if you allow them, and you can change your choice at any time under Cookie Preferences at the bottom of every page.

## Sharing of information

- **Shops** receive what they need to fulfil your order: your name, phone number and delivery address, and what you write to them.
- **Couriers** receive the delivery details from the shop that sends your order.
- **Service providers** process information for us so that the site can run: hosting, database, email, image storage, push notifications, error monitoring, and, where these features are switched on, AI services for the shopping assistant, search and listing checks.
- **Google** confirms your identity to us if you use “Continue with Google”.
- **Authorities**, where the law requires it.

We don’t sell your personal information.

## Data retention

We keep information for as long as your account is open or as long as it is needed for the purposes above. If you close your account, it is deleted {{account_grace_days}} days later. Orders are kept for accounting and for the shops’ records, and your messages stay with the shop you wrote to, without your account’s name. Some records are deleted automatically after a limited time, such as old conversations with the shopping assistant. A conversation that our system flags for safety reasons, such as an attempt to get at other people’s data, may be read by a small number of authorised staff, and its flagged messages can be kept longer for that review.

## Data security

Passwords are stored only as a one-way hash, and phone numbers are stored encrypted. Access to admin tools is limited to administrators. You can turn on two-step verification and sign out other devices under [Password & security](/account/security). No website can promise perfect security: please use a password you use nowhere else.

## Your privacy choices

- See and correct your profile and addresses in [your account](/account/profile)
- Download a copy of your data, or close your account, under [Privacy & data](/account/privacy)
- Choose which notifications and emails you receive under [Notification settings](/settings/notifications)
- Change your cookie choices at any time

Depending on where you live, the law may give you further rights. Contact us to use them.

## Children’s privacy

{{site_name}} is not made for children. If you believe a child has given us personal information, contact us and we will look into it.

## Changes to this policy

When we publish a new version, the version number and date at the top of this page change. If a change is important, we ask signed-in users to review it.

## Privacy contact

Write to us about your personal information {{privacy_contact}}.`,
  },
  {
    slug: 'return-refund-policy',
    title: 'Return & Refund Policy',
    description: 'When you can return an item, how to ask for it, and how refunds work.',
    seoTitle: 'Return & Refund Policy | {{site_name}}',
    seoDescription: 'How to return an item bought on {{site_name}}: who can, for which reasons, how to ask, and how refunds work.',
    content: `## Return eligibility

You can ask to return items from a parcel within **{{return_window_days}} days** after it was delivered. Each parcel of an order counts separately.

An item should come back complete and as you received it, with its accessories and packaging where possible.

{{non_returnable_items}}

## Return reasons

When you ask for a return, you choose one of these reasons:

{{return_reasons}}

If something is missing from your parcel, choose “Other” and describe what is missing.

## How to request a return

1. Open the order under [My orders](/my-orders) and choose Return items.
2. Choose the items, how many, and the reason. Describe the problem.
3. The shop that sold the items reviews your request. {{site_name}} reviews returns of its own products.
4. If it is approved, send or hand back the items as agreed.

If the shop needs photos, you can send them in the chat with the shop. For help, use our [contact page](/contact).

{{return_shipping}}

## Return review

A request is approved or rejected, and the order page shows the decision and its reason. If you disagree with a decision, write to us through our [contact page](/contact) with the order number.

## Refund process

Once the returned items are back, the return is completed and a refund is prepared for what you paid for them. If you used a coupon, its share of the discount is taken into account. Refunds are sent by {{site_name}}, not through a payment gateway, so we may contact you to agree how to send the money.

{{refund_timing}}

The order page shows whether a refund is pending, processing, refunded, or failed.

## Exchanges

There is no direct exchange. Return the item and place a new order for the one you want.

## Cancelling instead of returning

- While a parcel is {{cancel_statuses}}, you can cancel it yourself under [My orders](/my-orders).
- While it is {{cancel_request_statuses}}, you can ask the shop to cancel it.
- Once it has been shipped, it can’t be cancelled. After delivery you can ask for a return.

If you have already paid for cancelled items, you get that money back.`,
  },
  {
    slug: 'terms-and-conditions',
    title: 'Terms & Conditions',
    description: 'The rules for using {{site_name}}, for everyone who visits, buys or sells here.',
    seoTitle: 'Terms & Conditions | {{site_name}}',
    seoDescription: 'The rules for using {{site_name}}: accounts, orders, prices, payment, delivery, cancellations, returns and conduct.',
    content: `## Introduction

These terms apply when you use {{site_name}}, as a visitor, a customer or a seller. The [Privacy Policy](/privacy-policy), the [Return & Refund Policy](/return-refund-policy) and, for sellers, the [Seller Policy](/seller-policy) are part of them.

{{business_identity}}

## User accounts

You need an account to place an order. Give correct information and keep it up to date. Keep your password to yourself: you are responsible for what happens in your account unless somebody misused it through no fault of yours. Tell us at once if you think somebody else is using it.

You must be able to enter into a binding contract under the law that applies to you, or have the permission of a parent or guardian.

## Orders and purchases

{{site_name}} is a marketplace. Each product page shows which shop sells it. The shop is responsible for its products, for packing them and for handing them over for delivery. {{site_name}} is the seller of its own products only.

Placing an order is an offer to buy. A shop can cancel an order it can’t fulfil, for example when a product turns out to be unavailable. We may ask you to confirm an order or your phone number, or review it, before it is processed.

## Product information

Shops write their own listings and are responsible for them being correct. Colours can look different on your screen. If an item is not as described, you can ask to return it.

## Pricing

Prices are in Bangladeshi taka. You see the total, with delivery and any discount, before you place the order. If a price changes before you order, checkout tells you. If a price is clearly a mistake, the order can be cancelled, and anything you paid for it is refunded.

## Payments

You can pay by {{payment_methods}}. Cash is paid to the courier when the parcel is delivered.

## Shipping and delivery

Delivery costs {{delivery_fee}} per order, and is free for orders whose products come to {{free_delivery_from}} or more. An order with products from several shops can arrive in several parcels. Delivery times shown on the site are estimates, not guarantees.

## Order cancellation

- While a parcel is {{cancel_statuses}}, you can cancel it yourself.
- While it is {{cancel_request_statuses}}, you can ask the shop to cancel it.
- Once it has been shipped, it can’t be cancelled.

Repeatedly cancelling or refusing cash-on-delivery orders can lead to extra checks before later orders are processed.

## Returns and refunds

You can ask to return items within {{return_window_days}} days after delivery. The [Return & Refund Policy](/return-refund-policy) explains how it works.

## User conduct

Please don’t:

- break the law, or sell, offer or order anything illegal
- use a false identity or somebody else’s account
- write false, insulting or misleading reviews, questions or messages
- place orders you don’t intend to accept
- misuse coupons, referrals or offers
- copy the site’s content in bulk, or disturb, overload or try to get around the security of the site

What you write and upload stays yours. You allow us to show it on {{site_name}} so that the site can work. We can remove what breaks these rules.

## Account suspension

We can limit or block an account that breaks these terms, puts others at risk or is used for fraud. If you think this was a mistake, write to us through our [contact page](/contact). You can close your account yourself at any time under [Privacy & data](/account/privacy).

## Liability

We work to keep the site available and correct, but can’t promise that it always is. Shops are responsible for their products and listings. Nothing in these terms excludes liability that can’t be excluded under the law.

{{governing_law}}

## Changes to these terms

When we publish a new version, the version number and date at the top of this page change. If a change is important, we ask signed-in users to accept the new version. An order follows the terms that applied when it was placed.

## Contact

{{contact_details}}`,
  },
  {
    slug: 'seller-policy',
    title: 'Seller Policy',
    description: 'What shops can expect from {{site_name}}, and what we and customers expect from them.',
    seoTitle: 'Seller Policy | {{site_name}}',
    seoDescription: 'Rules for selling on {{site_name}}: registration, shop approval, listings, prohibited products, orders, returns and commission.',
    content: `This policy applies to every shop on {{site_name}}, together with the [Terms & Conditions](/terms-and-conditions).

## Seller registration

Register as a seller with your name, email address, phone number, shop name and business type. The information must be true, and you must be allowed to run the business. Keep it up to date.

## Store verification

An admin reviews every new shop. You can prepare your shop meanwhile, and start listing products once it is approved. An application can be rejected with a reason, and you can apply again.

## Product listing rules

- Describe the product you will send: correct title, category, brand, condition and photos
- Use photos you have the right to use. Copied photos can be detected and flagged
- Give the real price and stock. Don’t raise a price to show a bigger discount
- Don’t list the same product more than once
- Don’t put contact details or links in a listing to take the sale off the site

Listings go through automatic checks and, where needed, a review by an admin. A listing can be held, sent back for changes, rejected or suspended. You see the status and the reason in the Seller Center.

## Prohibited products

{{prohibited_products}}

## Product accuracy and authenticity

You are responsible for your products being genuine, safe and as described. Be ready to show where they come from. If a customer receives something else than you listed, they can return it.

## Order processing

- Watch your new orders and update their status as you work on them
- Pack items safely and hand them over for delivery without unnecessary delay
- Add the courier and tracking number when you ship
- If you can’t fulfil an order, cancel it as early as possible and say why
- Answer cancellation requests and customers’ questions

Use customers’ information only for their order. Don’t keep it for advertising or give it to others.

## Returns and disputes

Customers can ask for a return within {{return_window_days}} days after delivery. Review every request under Shop orders, and give a reason if you reject one. The [Return & Refund Policy](/return-refund-policy) applies to all shops: a shop can’t offer less. If you and a customer can’t agree, {{site_name}} can decide.

## Seller commission and payments

{{commission_rate}}

Each order keeps the rate that applied when it was placed.

{{seller_payout_terms}}

## Seller account suspension

A shop that breaks this policy can have listings removed, or be suspended or closed. This includes selling prohibited or counterfeit products, misleading customers, repeatedly failing to deliver, and misusing customers’ information. Open orders must still be handled.

## Appeals

If a listing was rejected or your shop was suspended and you think that is wrong, write to us through our [contact page](/contact) and choose Seller support. Explain what happened and include the product or shop name.`,
  },
];

/** Adds the pages that don't exist yet, as drafts. Never changes one that does. Returns how many it added. */
export const addStarterLegalPages = async () => {
  const have = new Set((await LegalPage.find({ slug: { $in: STARTERS.map((s) => s.slug) } }).select('slug').lean()).map((p) => p.slug));
  let added = 0;
  for (const starter of STARTERS) {
    if (have.has(starter.slug)) continue;
    try {
      await LegalPage.create({ ...starter, status: 'draft' });
      added++;
    } catch (err) {
      // Another server instance added it at the same moment.
      if ((err as { code?: number }).code !== 11000) throw err;
    }
  }
  return added;
};
