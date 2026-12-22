import type { HelpArticleCategory } from '@shopsphere/shared';

// Help Center categories as the pages name them (docs/AI_TOOL_BASED_ANSWERS.md). Same order as the backend's.
export const HELP_CATEGORY_LABELS: Record<HelpArticleCategory, string> = {
  ordering: 'Ordering',
  shipping: 'Shipping & delivery',
  payment: 'Payment',
  returns: 'Returns & refunds',
  cancellations: 'Cancellations',
  account: 'Account & security',
  selling: 'Selling on ShopSphere',
  privacy: 'Privacy',
  general: 'General',
};

export const HELP_CATEGORIES = Object.keys(HELP_CATEGORY_LABELS) as HelpArticleCategory[];

/** Opens the shopping assistant, optionally asking a question (components/assistant/AssistantWidget.tsx). */
export const openAssistant = (message?: string) => window.dispatchEvent(new CustomEvent('assistant:open', { detail: { message } }));
