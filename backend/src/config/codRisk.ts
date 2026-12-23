// Fake COD order risk detection (docs/COD_RISK.md), from the environment with safe defaults.
// Read on every use, so tests and a restart-free change of the environment both work.

const numberFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const raw = process.env[name]?.trim();
  const n = Number(raw);
  return raw && Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};
const intFromEnv = (name: string, fallback: number, min: number, max: number) => Math.round(numberFromEnv(name, fallback, min, max));

export type CodAction = 'allow' | 'confirm' | 'otp' | 'review';
const ACTIONS: readonly CodAction[] = ['allow', 'confirm', 'otp', 'review'];
const actionFromEnv = (name: string, fallback: CodAction): CodAction => {
  const raw = process.env[name]?.trim().toLowerCase() as CodAction | undefined;
  return raw && ACTIONS.includes(raw) ? raw : fallback;
};

export const codRiskConfig = () => {
  const medium = intFromEnv('COD_RISK_MEDIUM_THRESHOLD', 25, 1, 98);
  const high = Math.max(medium + 1, intFromEnv('COD_RISK_HIGH_THRESHOLD', 50, 2, 99));
  const critical = Math.max(high + 1, intFromEnv('COD_RISK_CRITICAL_THRESHOLD', 75, 3, 100));
  return {
    /** false: COD orders aren't scored and nothing is ever held. */
    enabled: process.env.COD_RISK_ENABLED !== 'false',
    /** Score (0-100) from which each level starts; below `medium` is LOW. */
    thresholds: { medium, high, critical },
    /** What each level leads to at checkout. Never stricter than review: nobody is blocked for good. */
    actions: {
      MEDIUM: actionFromEnv('COD_RISK_MEDIUM_ACTION', 'confirm'),
      HIGH: actionFromEnv('COD_RISK_HIGH_ACTION', 'otp'),
      CRITICAL: actionFromEnv('COD_RISK_CRITICAL_ACTION', 'review'),
    },
    /** Maximum points of each signal category. Together they make 100. */
    weights: {
      cancellation: numberFromEnv('COD_RISK_WEIGHT_CANCELLATION', 25, 0, 100),
      unreachable: numberFromEnv('COD_RISK_WEIGHT_UNREACHABLE', 20, 0, 100),
      failedDelivery: numberFromEnv('COD_RISK_WEIGHT_FAILED_DELIVERY', 20, 0, 100),
      frequency: numberFromEnv('COD_RISK_WEIGHT_FREQUENCY', 15, 0, 100),
      unverifiedPhone: numberFromEnv('COD_RISK_WEIGHT_UNVERIFIED_PHONE', 10, 0, 100),
      recentBehavior: numberFromEnv('COD_RISK_WEIGHT_RECENT_BEHAVIOR', 10, 0, 100),
    },
    /** How far back the history reaches. Older orders don't count. */
    historyDays: intFromEnv('COD_RISK_HISTORY_DAYS', 180, 7, 730),
    /** Cancelling sooner than this after ordering is a "quick" cancellation. */
    quickCancelMinutes: intFromEnv('COD_RISK_QUICK_CANCEL_MINUTES', 30, 1, 1440),
    /** Customer cancellations needed before they count at all: one is just a change of mind. */
    minCancellations: intFromEnv('COD_RISK_MIN_CANCELLATIONS', 2, 1, 20),
    /** Failed calls needed before unreachability counts: one missed call proves nothing. */
    minFailedContacts: intFromEnv('COD_RISK_MIN_FAILED_CONTACTS', 2, 1, 20),
    /** More orders than this in one hour / one day (this one included) start to count. */
    ordersPerHour: intFromEnv('COD_RISK_ORDERS_PER_HOUR', 2, 1, 50),
    ordersPerDay: intFromEnv('COD_RISK_ORDERS_PER_DAY', 4, 1, 200),
    /** Open (not yet delivered) COD orders at once from which it starts to count. */
    openOrders: intFromEnv('COD_RISK_OPEN_ORDERS', 3, 1, 100),
    /** An account younger than this is new. */
    newAccountDays: intFromEnv('COD_RISK_NEW_ACCOUNT_DAYS', 7, 1, 90),
    /** A COD order of at least this much (taka) is high value for a new account. */
    highValueAmount: numberFromEnv('COD_RISK_HIGH_VALUE_AMOUNT', 10_000, 100, 10_000_000),
    /** Different delivery phones / addresses in 30 days from which it starts to count. */
    phoneChanges: intFromEnv('COD_RISK_PHONE_CHANGES', 3, 2, 50),
    addressChanges: intFromEnv('COD_RISK_ADDRESS_CHANGES', 3, 2, 50),
    /** Other accounts using the same delivery phone from which it counts (a little: families share phones). */
    sharedPhoneAccounts: intFromEnv('COD_RISK_SHARED_PHONE_ACCOUNTS', 2, 1, 50),
    /** Phone codes. */
    otp: {
      expiryMs: intFromEnv('COD_OTP_EXPIRY_MINUTES', 10, 1, 60) * 60_000,
      resendCooldownMs: intFromEnv('COD_OTP_RESEND_COOLDOWN_SECONDS', 60, 10, 900) * 1000,
      maxAttempts: intFromEnv('COD_OTP_MAX_ATTEMPTS', 5, 1, 10),
      maxSendsPerHour: intFromEnv('COD_OTP_MAX_SENDS_PER_HOUR', 5, 1, 20),
      codeLength: 6,
    },
    /**
     * Where codes go. An HTTP SMS gateway (POST JSON { to, message }, optional bearer token) when set; otherwise the
     * account's email address, with the phone's last digits named, so the feature works without an SMS provider.
     */
    smsWebhookUrl: process.env.COD_SMS_WEBHOOK_URL?.trim() || '',
    smsWebhookToken: process.env.COD_SMS_WEBHOOK_TOKEN?.trim() || '',
    /** Admin alerts: this many suspicious (high / critical) orders from one customer in 24 hours. */
    alertRepeatCount: intFromEnv('COD_RISK_ALERT_REPEAT_COUNT', 2, 2, 50),
    /** Admin alerts: this many critical orders across the shop in one hour is a spike. */
    alertSpikeCount: intFromEnv('COD_RISK_ALERT_SPIKE_COUNT', 5, 2, 500),
  };
};

export type CodRiskConfig = ReturnType<typeof codRiskConfig>;
