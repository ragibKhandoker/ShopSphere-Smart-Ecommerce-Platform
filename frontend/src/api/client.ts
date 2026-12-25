// Data-access layer: every call to the backend goes through here, typed with the contract both
// sides share (@shopsphere/shared, see docs/API_CONTRACTS.md).
//
// Signed-in calls carry the in-memory access token. When it has expired (401 TOKEN_EXPIRED)
// the request renews it with the refresh-token cookie and is retried once; if the session is
// over, the app is told (see session.ts) and the original error is thrown.
import type {
  ApiError as ApiErrorBody,
  ApiErrorCode,
  ApiMessage,
  BannerListResponse,
  BannerPlacement,
  BrandListResponse,
  CurrentUserResponse,
  GoogleLoginRequest,
  GoogleLoginResponse,
  LoginRequest,
  LoginResponse,
  LogoutAllResponse,
  ProductListResponse,
  ProductQuery,
  ProductResponse,
  RegisterRequest,
  RegisterResponse,
  ResendCodeRequest,
  SearchSuggestionQuery,
  SearchSuggestionsResponse,
  SubscribeRequest,
  SubscribeResponse,
  TestimonialListResponse,
  ValidationErrors,
  VerifyEmailRequest,
  VerifyEmailResponse,
} from '@shopsphere/shared';
import { accessToken, sessionHint } from '../utils/accessToken.ts';
import { hasConsent } from '../utils/consent.ts';
import { observeApiFailure } from '../monitoring/apiErrors.ts';
import { ownSignIn } from '../utils/ownActions.ts';
import { reportReachable, reportUnreachable } from '../pwa/network.ts';
import { API_BASE_URL } from '../config/api.ts';
import { CSRF_HEADER, endSession, refreshAccessToken, sessionEndReason } from './session.ts';

/** What a failed call throws. `status` is 0 when the server couldn't be reached. */
export class ApiError extends Error {
  readonly status: number;
  /** Field -> message, from the backend validators. */
  readonly errors: ValidationErrors;
  /** Machine-readable reason, e.g. OTP_INVALID. Missing when the reply didn't come from our API. */
  readonly code?: ApiErrorCode;
  /** The whole error body (e.g. retryAfter, attemptsLeft, verification). */
  readonly data: Partial<ApiErrorBody>;
  /**
   * The error report's id, when the failure was reported (docs/MONITORING.md): also added to the message, so
   * support can find the report. Undefined for expected failures, and while monitoring is off.
   */
  reference?: string;

  constructor(message: string, status: number, data: Partial<ApiErrorBody> = {}) {
    super(message);
    this.status = status;
    this.errors = data.errors ?? {};
    this.code = data.code;
    this.data = data;
  }
}

// Sign-in endpoints answer 401 for wrong credentials: never refresh-and-retry those.
const NO_RETRY = new Set(['/auth/login', '/auth/register', '/auth/verify-otp', '/auth/resend-otp', '/auth/google', '/auth/refresh', '/auth/logout']);
// 401 codes a new access token can fix, and codes meaning the session is gone for good.
const RENEWABLE: ApiErrorCode[] = ['TOKEN_EXPIRED', 'TOKEN_INVALID', 'NO_TOKEN'];
const SESSION_GONE: ApiErrorCode[] = ['SESSION_REVOKED', 'ACCOUNT_DISABLED', 'USER_NOT_FOUND', 'ACCOUNT_PENDING_DELETION'];

export const isRenewable = (code?: ApiErrorCode) => code !== undefined && RENEWABLE.includes(code);
export const isSessionGone = (code?: ApiErrorCode) => code !== undefined && SESSION_GONE.includes(code);

const fetchOnce = async (path: string, options: RequestInit) => {
  const token = accessToken.get();
  let res: Response;
  try {
    res = await fetchRaw(path, options, token);
  } catch {
    // No answer at all (offline, server down, blocked): the network indicator is told (pwa/network.ts), and the
    // caller gets an error it can show. Nothing is ever reported as done when the server didn't answer.
    reportUnreachable();
    throw unreachable();
  }
  reportReachable();
  return res;
};

const fetchRaw = (path: string, options: RequestInit, token: string | null) =>
  fetch(`${API_BASE_URL}${path}`, {
    ...options,
    // Sends the refresh cookie where needed (also when the API is on another origin).
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...CSRF_HEADER,
      ...(token && { Authorization: `Bearer ${token}` }),
      // The API counts searches and store visits only when the visitor allowed analytics (docs/COOKIE_CONSENT.md).
      // A header, not the consent cookie: the frontend and the API may be on different sites.
      ...(hasConsent('analytics') && { 'X-Analytics-Consent': 'granted' }),
      ...(options.headers as Record<string, string> | undefined),
    },
  });

export const unreachable = () =>
  new ApiError(
    typeof navigator !== 'undefined' && navigator.onLine === false
      ? 'You’re offline. This needs an Internet connection: please reconnect and try again.'
      : 'Can’t reach the server. Check your connection and try again.',
    0,
  );

const errorBody = (res: Response): Promise<Partial<ApiErrorBody>> => res.json().catch(() => ({}));

/** One call, renewed once with the refresh cookie when the access token has expired. */
async function fetchSignedIn(path: string, options: RequestInit): Promise<Response> {
  let res = await fetchOnce(path, options);

  if (res.status === 401 && !NO_RETRY.has(path) && (accessToken.get() || sessionHint.has())) {
    const { code } = await errorBody(res.clone());
    if (isRenewable(code)) {
      let token;
      try {
        token = await refreshAccessToken();
      } catch {
        throw unreachable();
      }
      // Retried once at most: a second 401 is returned to the caller as it is.
      if (token) res = await fetchOnce(path, options);
    } else if (isSessionGone(code)) {
      endSession(sessionEndReason(code));
    }
  }
  return res;
}

/** Calls the API and resolves with its answer: T is the endpoint's response type in the contract. */
export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  let res: Response;
  try {
    res = await fetchSignedIn(path, options);
  } catch (err) {
    // Not reached (offline, server down): a crumb for the next report, never a report of its own.
    if (err instanceof ApiError) observeApiFailure(err, method, path);
    throw err;
  }

  // Anything but JSON (e.g. a host's HTML page when the API isn't reachable at this URL)
  // is a failed call, never data: callers would otherwise get {} where they expect a list.
  if (!(res.headers.get('content-type') || '').includes('application/json')) {
    throw observeApiFailure(
      new ApiError(
        res.ok ? 'The server sent an unexpected response. Please try again later.' : `Request failed (${res.status})`,
        res.status,
      ),
      method,
      path,
      false,
    );
  }
  if (!res.ok) {
    const data = await errorBody(res);
    // Unexpected failures are reported, with a reference added to the message (monitoring/apiErrors.ts).
    throw observeApiFailure(new ApiError(data.message || `Request failed (${res.status})`, res.status, data), method, path);
  }
  return res.json().catch(() => ({}));
}

/** A file from the API (e.g. a data download): its bytes and the name the server gave it. */
export async function requestFile(path: string): Promise<{ blob: Blob; fileName: string }> {
  let res;
  try {
    res = await fetchSignedIn(path, { headers: { Accept: '*/*' } });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw unreachable();
  }
  if (!res.ok) {
    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    const data = isJson ? await errorBody(res) : {};
    throw observeApiFailure(new ApiError(data.message || `Download failed (${res.status})`, res.status, data), 'GET', path, isJson);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] ?? 'download';
  return { blob: await res.blob(), fileName: name };
}

/** A call with a JSON body. Type the body with its request type where the function takes it. */
export const send = <T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: object): Promise<T> =>
  request<T>(path, { method, ...(body && { body: JSON.stringify(body) }) });

/** "?page=2&brand=Apple&brand=Sony", without the empty values; '' when there are none. */
export const toQuery = (params: object = {}) => {
  const query = new URLSearchParams(
    Object.entries(params)
      .flatMap(([k, v]) => [v].flat().map((one) => [k, one]))
      .filter(([, v]) => v !== undefined && v !== '' && v !== null && v !== false)
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  return query ? `?${query}` : '';
};

const post = <T>(path: string, body: object = {}) => send<T>('POST', path, body);

export const api = {
  getProducts: (params?: ProductQuery) => request<ProductListResponse>(`/products${toQuery(params)}`),
  getProduct: (id: string) => request<ProductResponse>(`/products/${id}`),
  searchSuggestions: (params: SearchSuggestionQuery, signal?: AbortSignal) =>
    request<SearchSuggestionsResponse>(`/products/search-suggestions${toQuery(params)}`, { signal }),
  getBrands: () => request<BrandListResponse>('/products/brands'),
  getBanners: (placement?: BannerPlacement) => request<BannerListResponse>(`/banners${toQuery({ placement })}`),
  getTestimonials: () => request<TestimonialListResponse>('/testimonials'),
  subscribe: (email: string) => post<SubscribeResponse>('/newsletter', { email } satisfies SubscribeRequest),

  auth: {
    register: (data: RegisterRequest) => post<RegisterResponse>('/auth/register', data),
    verifyOtp: (data: VerifyEmailRequest) => post<VerifyEmailResponse>('/auth/verify-otp', data),
    resendOtp: (data: ResendCodeRequest) => post<RegisterResponse>('/auth/resend-otp', data),
    login: (data: LoginRequest) => ownSignIn(() => post<LoginResponse>('/auth/login', data)),
    google: (data: GoogleLoginRequest) => ownSignIn(() => post<GoogleLoginResponse>('/auth/google', data)),
    me: () => request<CurrentUserResponse>('/auth/me'),
    logout: () => post<ApiMessage>('/auth/logout'),
    logoutAll: () => post<LogoutAllResponse>('/auth/logout-all'),
  },
};
