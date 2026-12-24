import {
  CUSTOMER_CAN_ASK,
  CUSTOMER_CAN_CANCEL,
  FREE_SHIPPING_MIN,
  MAX_ITEM_QTY,
  MAX_ORDER_ITEMS,
  PAYMENT_METHODS,
  RETURN_REASON_LABELS,
  SHIPPING_FEE,
  returnWindowDays,
} from '../../models/Order.ts';
import { currentBusinessInfo } from '../legal/businessInfo.ts';

// The shop's policies as the code applies them (docs/AI_TOOL_BASED_ANSWERS.md). The shopping assistant's
// get_policy_information tool and the starter Help Center articles both read them from here, so an answer about
// delivery fees or the return window can never drift from what checkout and the order pages really do.

export const POLICY_TOPICS = ['shipping', 'returns', 'cancellation', 'payment', 'ordering', 'support'] as const;
export type PolicyTopic = (typeof POLICY_TOPICS)[number];

export interface PolicyFacts {
  topic: PolicyTopic;
  title: string;
  facts: { label: string; value: string }[];
  /** The Help Center article that explains it, by slug. */
  article: string;
}

const taka = (n: number) => `৳${n.toLocaleString('en-US')}`;
const words = (statuses: readonly string[]) => statuses.map((s) => s.replaceAll('_', ' ')).join(', ');
const PAYMENT_LABELS: Record<string, string> = { cod: 'Cash on Delivery' };

/** The site's own contact details (frontend/src/data/siteContent.js), until an admin fills in the business details. */
const SITE_CONTACT = { hotline: '+880 1700-000000', email: 'support@shopsphere.com.bd', hours: '9 am to 11 pm' };

/** What the site shows: the admins' business details first (docs/LEGAL_PAGES.md). */
export const supportContact = () => {
  const info = currentBusinessInfo();
  return { hotline: info.contactPhone || SITE_CONTACT.hotline, email: info.contactEmail || SITE_CONTACT.email, hours: info.supportHours || SITE_CONTACT.hours };
};

export const policyFacts = (topic: PolicyTopic): PolicyFacts => {
  switch (topic) {
    case 'shipping':
      return {
        topic,
        title: 'Delivery fee',
        article: 'delivery-fees-and-times',
        facts: [
          { label: 'Delivery fee', value: `${taka(SHIPPING_FEE)} per order` },
          { label: 'Free delivery', value: `On orders whose products come to ${taka(FREE_SHIPPING_MIN)} or more` },
          { label: 'Usual delivery time', value: '1 to 2 days inside Dhaka, 3 to 5 days elsewhere in Bangladesh' },
          { label: 'Tracking', value: 'My orders shows each parcel’s status, and the courier and tracking number once it is shipped' },
        ],
      };
    case 'returns':
      return {
        topic,
        title: 'Returns',
        article: 'how-returns-work',
        facts: [
          { label: 'Return window', value: `${returnWindowDays()} days after the parcel is delivered` },
          { label: 'How', value: 'Open the order under My orders and choose Return items' },
          { label: 'Reasons accepted', value: Object.values(RETURN_REASON_LABELS).join(', ') },
          { label: 'Who decides', value: 'The shop that sold the items; ShopSphere for its own products' },
          { label: 'Refund', value: 'What was paid for the items, once they are back, sent by ShopSphere' },
        ],
      };
    case 'cancellation':
      return {
        topic,
        title: 'Cancelling an order',
        article: 'cancelling-an-order',
        facts: [
          { label: 'Cancel yourself', value: `While a parcel is ${words(CUSTOMER_CAN_CANCEL)}: open the order under My orders and cancel` },
          { label: 'Ask the shop', value: `While it is ${words(CUSTOMER_CAN_ASK)}: send a cancellation request; the shop answers` },
          { label: 'After shipping', value: 'A shipped parcel can’t be cancelled; once delivered, you can return it instead' },
          { label: 'Refund', value: 'Anything already paid for cancelled items is refunded by ShopSphere' },
        ],
      };
    case 'payment':
      return {
        topic,
        title: 'Payment',
        article: 'payment-methods',
        facts: [
          { label: 'Payment methods', value: PAYMENT_METHODS.map((m) => PAYMENT_LABELS[m] ?? m).join(', ') },
          { label: 'When you pay', value: 'In cash to the courier when the parcel is delivered' },
          { label: 'Online payment', value: 'Card, bKash and Nagad payments are not available at checkout yet' },
        ],
      };
    case 'ordering':
      return {
        topic,
        title: 'Ordering',
        article: 'placing-an-order',
        facts: [
          { label: 'Account', value: 'You need to sign in to place an order' },
          { label: 'Limits', value: `Up to ${MAX_ORDER_ITEMS} different products per order, ${MAX_ITEM_QTY} of each` },
          { label: 'Coupons', value: 'One coupon per order, entered or chosen at checkout; some need a minimum purchase' },
        ],
      };
    case 'support':
      return {
        topic,
        title: 'Contact support',
        article: 'contact-support',
        facts: [
          { label: 'Hotline', value: supportContact().hotline },
          { label: 'Email', value: supportContact().email },
          { label: 'Hours', value: supportContact().hours },
          { label: 'Product questions', value: 'Ask on the product page, or use Chat with seller' },
        ],
      };
  }
};
