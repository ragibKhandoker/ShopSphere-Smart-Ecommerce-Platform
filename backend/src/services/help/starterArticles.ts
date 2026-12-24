import HelpArticle from '../../models/HelpArticle.ts';
import { policyFacts, supportContact, type PolicyTopic } from './policyFacts.ts';

// The Help Center's first articles (docs/AI_TOOL_BASED_ANSWERS.md), added once when the server starts, each only if
// it was never added before (starterKey), so admins can edit or delete them freely afterwards. Their facts come from
// policyFacts.ts, the same rules checkout and the order pages apply.

interface Starter {
  key: string;
  title: string;
  slug: string;
  category: 'ordering' | 'shipping' | 'payment' | 'returns' | 'cancellations' | 'account' | 'selling';
  tags: string[];
  content: () => string;
}

const factList = (topic: PolicyTopic) =>
  policyFacts(topic)
    .facts.map((f) => `- ${f.label}: ${f.value}`)
    .join('\n');

const STARTERS: Starter[] = [
  {
    key: 'placing-an-order',
    title: 'Placing an order',
    slug: 'placing-an-order',
    category: 'ordering',
    tags: ['order', 'checkout', 'cart', 'coupon'],
    content: () =>
      [
        'Add the products you want to your cart, open the cart and press Checkout. Choose or enter your delivery address, check the total and place the order.',
        factList('ordering'),
        'After ordering you get an email, and the order appears under My orders.',
      ].join('\n\n'),
  },
  {
    key: 'delivery-fees-and-times',
    title: 'Delivery fees and delivery times',
    slug: 'delivery-fees-and-times',
    category: 'shipping',
    tags: ['delivery', 'shipping', 'free delivery', 'courier'],
    content: () =>
      [
        'Every order is delivered to the address you choose at checkout.',
        factList('shipping'),
        'An order with products from several shops arrives as one parcel per shop, each with its own status.',
      ].join('\n\n'),
  },
  {
    key: 'tracking-your-order',
    title: 'Tracking your order',
    slug: 'tracking-your-order',
    category: 'shipping',
    tags: ['track', 'tracking', 'where is my order', 'status'],
    content: () =>
      [
        'Sign in, open My orders and choose the order. Each parcel shows where it is: pending, confirmed, processing, packed, shipped, out for delivery and delivered, with the time of every step.',
        'Once a parcel is shipped, the order page shows the courier, the tracking number and the expected delivery day when the shop has added them.',
        'If a delivery attempt fails, the courier tries again. If it takes longer than expected, message the shop or contact support.',
      ].join('\n\n'),
  },
  {
    key: 'cancelling-an-order',
    title: 'Cancelling an order',
    slug: 'cancelling-an-order',
    category: 'cancellations',
    tags: ['cancel', 'cancellation', 'refund'],
    content: () =>
      [
        'You can cancel a whole order or some of its items from the order page under My orders.',
        factList('cancellation'),
        'Cancelled items go back on sale and you get an email about the cancellation.',
      ].join('\n\n'),
  },
  {
    key: 'how-returns-work',
    title: 'How returns work',
    slug: 'how-returns-work',
    category: 'returns',
    tags: ['return', 'refund', 'damaged', 'wrong item'],
    content: () =>
      [
        'Delivered items can be returned within the return window. Keep them unused and in their original box.',
        factList('returns'),
        'Steps: you ask for the return, the shop approves it, you send the items back, and the refund follows once they arrive. You are emailed at every step.',
      ].join('\n\n'),
  },
  {
    key: 'payment-methods',
    title: 'Payment methods',
    slug: 'payment-methods',
    category: 'payment',
    tags: ['payment', 'cash on delivery', 'cod', 'bkash', 'nagad', 'card'],
    content: () => ['How you pay for an order on ShopSphere:', factList('payment')].join('\n\n'),
  },
  {
    key: 'contact-support',
    title: 'Contacting customer support',
    slug: 'contact-support',
    category: 'account',
    tags: ['support', 'help', 'contact', 'hotline'],
    content: () =>
      [
        `Our support team answers from ${supportContact().hours}, every day.`,
        factList('support'),
        'For a question about one of your orders, have its order number ready (for example SS-261210-48213).',
      ].join('\n\n'),
  },
  {
    key: 'account-security',
    title: 'Keeping your account secure',
    slug: 'keeping-your-account-secure',
    category: 'account',
    tags: ['password', 'security', 'two-factor', 'sign in'],
    content: () =>
      [
        'Use a password you use nowhere else. You can change it under Account > Password & security.',
        'Turn on two-step verification there as well: signing in from a new device then also needs a code from your email.',
        'The same page lists the devices that are signed in, and you can sign out any of them.',
        'ShopSphere never asks for your password by phone, email or chat.',
      ].join('\n\n'),
  },
  {
    key: 'becoming-a-seller',
    title: 'Becoming a seller',
    slug: 'becoming-a-seller',
    category: 'selling',
    tags: ['seller', 'shop', 'sell'],
    content: () =>
      [
        'Press Register, choose Seller and enter your details and shop name. After you verify your email address, an admin reviews your shop. Opening a shop is free.',
        'Once approved, add products in the Seller Center under My products, and manage orders under Shop orders.',
      ].join('\n\n'),
  },
];

/** Adds the starter articles that were never added. Returns how many it added. */
export const addStarterHelpArticles = async () => {
  const have = new Set((await HelpArticle.find({ starterKey: { $in: STARTERS.map((s) => s.key) } }).select('starterKey').lean()).map((a) => a.starterKey));
  const slugs = new Set((await HelpArticle.find({ slug: { $in: STARTERS.map((s) => s.slug) } }).select('slug').lean()).map((a) => a.slug));
  let added = 0;
  for (const s of STARTERS) {
    // A starter whose slug an admin already used is left out rather than renamed.
    if (have.has(s.key) || slugs.has(s.slug)) continue;
    try {
      await HelpArticle.create({ title: s.title, slug: s.slug, category: s.category, tags: s.tags, content: s.content(), status: 'published', publishedAt: new Date(), starterKey: s.key });
      added++;
    } catch (err) {
      // Another server instance added it at the same moment.
      if ((err as { code?: number }).code !== 11000) throw err;
    }
  }
  return added;
};
