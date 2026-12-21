// Settings of Product Discovery Analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md), from the environment. Read on each use,
// so a changed value applies to the next event; events already stored keep the expiry they were given.

const whole = (name: string, fallback: number, min: number, max: number) => {
  const raw = process.env[name];
  const n = raw === undefined || raw.trim() === '' ? fallback : Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

/** Days a counted search is kept (SEARCH_EVENT_DAYS, 7–730). */
export const searchEventDays = () => whole('SEARCH_EVENT_DAYS', 180, 7, 730);

/** Days a counted product view is kept (PRODUCT_VIEW_DAYS, 7–730). */
export const productViewDays = () => whole('PRODUCT_VIEW_DAYS', 180, 7, 730);

/** Days a wishlist addition or removal is kept (WISHLIST_EVENT_DAYS, 7–1095). */
export const wishlistEventDays = () => whole('WISHLIST_EVENT_DAYS', 365, 7, 1095);

/**
 * One visitor's views of one product count once in this many minutes (PRODUCT_VIEW_SESSION_MINUTES, 30–1440). Reloading
 * the page, or coming back to it soon, is the same visit.
 */
export const viewSessionMinutes = () => whole('PRODUCT_VIEW_SESSION_MINUTES', 30, 30, 1440);

/** A purchase this many days after viewing a product counts towards its conversion (VIEW_ATTRIBUTION_DAYS, 1–30). */
export const attributionDays = () => whole('VIEW_ATTRIBUTION_DAYS', 7, 1, 30);

/** Fewer signed-in viewers than this: a conversion rate is shown as not reliable (MIN_CONVERSION_SAMPLE, 1–1000). */
export const minConversionSample = () => whole('MIN_CONVERSION_SAMPLE', 10, 1, 1000);

/** One customer's additions (or removals) of one product count once in this many minutes: toggling isn't growth. */
export const WISHLIST_REPEAT_MINUTES = 30;
