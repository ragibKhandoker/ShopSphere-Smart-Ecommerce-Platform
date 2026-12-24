import type { BusinessInfo, LegalPageToken, MissingDetail } from '@shopsphere/shared';
import { accountPrivacyConfig } from '../../config/accountPrivacy.ts';
import { CUSTOMER_CAN_ASK, CUSTOMER_CAN_CANCEL, FREE_SHIPPING_MIN, PAYMENT_METHODS, RETURN_REASON_LABELS, returnWindowDays, SHIPPING_FEE } from '../../models/Order.ts';
import { BRAND } from '../../views/emails/layout.ts';
import { platformCommission } from '../commission.ts';
import { loadBusinessInfo } from './businessInfo.ts';

// The facts legal pages quote (docs/LEGAL_PAGES.md), written as {{placeholders}} in their text:
//
//   app       what the shop's own code and settings really do: the return window, the delivery fee, the commission…
//   business  what only the owner can decide or knows, from the business details form. While it is empty the page uses
//             neutral wording that promises nothing, and admins are told that it is missing.
//
// They are filled in when a page is published, so the text somebody agreed to never changes afterwards. When a fact
// changes later, the admin list says so and a new version has to be published.

const taka = (n: number) => `৳${n.toLocaleString('en-US')}`;
const statuses = (list: readonly string[]) => list.map((s) => s.replaceAll('_', ' ')).join(', ');
const list = (items: string[]) => items.map((i) => `- ${i}`).join('\n');
/** A box with one item per line becomes a list; one that is already formatted stays. */
const asList = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => (/^[-*•]\s/.test(l) ? l : `- ${l}`))
    .join('\n');

const PAYMENT_LABELS: Record<string, string> = { cod: 'cash on delivery' };

interface Fact {
  label: string;
  source: 'app' | 'business';
  value: string;
  missing?: boolean;
}

const CONTACT_LINK = '[contact page](/contact)';

const business = (label: string, value: string, fallback: string): Fact => ({ label, source: 'business', value: value || fallback, missing: !value });

/** Every placeholder and what it stands for right now. */
export const legalFacts = async (): Promise<Record<string, Fact>> => {
  const [info, commission]: [BusinessInfo, Awaited<ReturnType<typeof platformCommission>>] = await Promise.all([loadBusinessInfo(), platformCommission()]);
  const contact = [
    info.contactEmail && `Email: ${info.contactEmail}`,
    info.contactPhone && `Phone: ${info.contactPhone}`,
    info.contactAddress && `Address: ${info.contactAddress.replace(/\s*\n\s*/g, ', ')}`,
    info.supportHours && `Support hours: ${info.supportHours}`,
  ].filter(Boolean) as string[];

  return {
    site_name: { label: 'Name of the shop', source: 'app', value: BRAND },
    return_window_days: { label: 'Days to ask for a return (RETURN_WINDOW_DAYS)', source: 'app', value: String(returnWindowDays()) },
    return_reasons: { label: 'Return reasons customers can choose', source: 'app', value: list(Object.values(RETURN_REASON_LABELS)) },
    delivery_fee: { label: 'Delivery fee per order', source: 'app', value: taka(SHIPPING_FEE) },
    free_delivery_from: { label: 'Free delivery from', source: 'app', value: taka(FREE_SHIPPING_MIN) },
    payment_methods: { label: 'Payment methods at checkout', source: 'app', value: PAYMENT_METHODS.map((m) => PAYMENT_LABELS[m] ?? m).join(', ') },
    cancel_statuses: { label: 'Parcel statuses customers can cancel in', source: 'app', value: statuses(CUSTOMER_CAN_CANCEL) },
    cancel_request_statuses: { label: 'Parcel statuses customers can ask to cancel in', source: 'app', value: statuses(CUSTOMER_CAN_ASK) },
    account_grace_days: { label: 'Days before a closed account is deleted', source: 'app', value: String(accountPrivacyConfig().graceDays) },
    commission_rate: {
      label: 'Platform commission (Admin > Sellers)',
      source: 'business',
      missing: !commission.updatedAt,
      value: commission.updatedAt
        ? `The standard commission is ${commission.rate}% of the value of the products sold. A different rate can be agreed with a shop. The rate that applies to your shop is shown in the Seller Center.`
        : 'The commission rate that applies to your shop, if any, is shown in the Seller Center.',
    },
    contact_details: {
      label: 'Contact email, phone, address and hours',
      source: 'business',
      missing: !contact.length,
      value: list([...contact, `Online: our ${CONTACT_LINK}`]),
    },
    privacy_contact: {
      label: 'Email address for privacy requests',
      source: 'business',
      missing: !(info.privacyEmail || info.contactEmail),
      value: info.privacyEmail || info.contactEmail ? `at ${info.privacyEmail || info.contactEmail} or through our ${CONTACT_LINK}` : `through our ${CONTACT_LINK}`,
    },
    business_identity: business('Registered business name and number', info.businessIdentity, `${BRAND} is the operator of this website. Ask for its business details through our ${CONTACT_LINK}.`),
    governing_law: business('Governing law and courts', info.governingLaw, 'Nothing in these terms takes away rights that the law that applies to you gives you.'),
    return_shipping: business('Who pays for sending an item back', info.returnShipping, `Before you send an item back, ask through our ${CONTACT_LINK} who pays for the delivery.`),
    non_returnable_items: {
      ...business('Items that can’t be returned', info.nonReturnableItems, ''),
      value: info.nonReturnableItems ? asList(info.nonReturnableItems) : `If you aren’t sure whether an item can be returned, ask the shop or our ${CONTACT_LINK} before you order.`,
    },
    refund_timing: business('How long refunds take', info.refundTiming, 'We don’t promise a fixed time for refunds. The order page always shows where yours stands.'),
    seller_payout_terms: business('How and when sellers are paid', info.sellerPayoutTerms, `Payouts are not made through the Seller Center. Ask through our ${CONTACT_LINK} for the current arrangements before you start selling.`),
    prohibited_products: {
      ...business('Products that can’t be sold', info.prohibitedProducts, ''),
      value: info.prohibitedProducts ? asList(info.prohibitedProducts) : list(['Anything that is illegal to sell, own or deliver', 'Counterfeit products and copies of protected brands', 'Stolen goods', 'Products that are unsafe or have been recalled']),
    },
  };
};

export type LegalFacts = Awaited<ReturnType<typeof legalFacts>>;

const TOKEN = /\{\{\s*([a-z_]+)\s*\}\}/g;

export const tokensIn = (text: string) => [...new Set([...text.matchAll(TOKEN)].map((m) => m[1]))];

/** Placeholders that don't exist: a page with one can't be saved. */
export const unknownTokens = (text: string, facts: LegalFacts) => tokensIn(text).filter((t) => !Object.hasOwn(facts, t));

export const fillIn = (text: string, facts: LegalFacts) => text.replace(TOKEN, (whole, token: string) => (Object.hasOwn(facts, token) ? facts[token].value : whole));

/** What the owner still has to decide or confirm for this text. */
export const missingIn = (text: string, facts: LegalFacts): MissingDetail[] =>
  tokensIn(text)
    .filter((t) => facts[t]?.missing)
    .map((t) => ({ token: t, label: facts[t].label, fallback: facts[t].value }));

export const tokenList = (facts: LegalFacts): LegalPageToken[] =>
  Object.entries(facts).map(([token, f]) => ({ token, label: f.label, source: f.source, value: f.value, missing: Boolean(f.missing) }));
