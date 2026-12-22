// Sends multipart/form-data (photo uploads) with upload progress.
//
// fetch() can't report upload progress, so this uses XMLHttpRequest, with the same rules as
// client.ts: the in-memory access token, the CSRF header, one refresh-and-retry on an
// expired token, and the session ended when the server says it's over.
import type { ApiError as ApiErrorBody } from '@shopsphere/shared';
import { accessToken, sessionHint } from '../utils/accessToken.ts';
import { observeApiFailure } from '../monitoring/apiErrors.ts';
import { ApiError, isRenewable, isSessionGone, unreachable } from './client.ts';
import { API_BASE_URL } from '../config/api.ts';
import { CSRF_HEADER, endSession, refreshAccessToken, sessionEndReason } from './session.ts';

export interface UploadProgress {
  loaded: number;
  total: number;
  /** 0–100 */
  percent: number;
}

interface RawResponse {
  status: number;
  isJson: boolean;
  /** The endpoint's response when the status is 2xx, an ApiError body otherwise. */
  data: unknown;
}

const xhrSend = (method: string, path: string, body: FormData, onProgress?: (p: UploadProgress) => void) =>
  new Promise<RawResponse>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, `${API_BASE_URL}${path}`);
    xhr.withCredentials = true;
    xhr.timeout = 5 * 60_000;
    for (const [name, value] of Object.entries(CSRF_HEADER)) xhr.setRequestHeader(name, value);
    xhr.setRequestHeader('Accept', 'application/json');
    const token = accessToken.get();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    // The browser sets the multipart Content-Type (with its boundary) itself.

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress({ loaded: e.loaded, total: e.total, percent: Math.min(100, Math.round((e.loaded / e.total) * 100)) });
      }
    };
    xhr.onload = () => {
      const isJson = (xhr.getResponseHeader('content-type') || '').includes('application/json');
      let data: unknown = {};
      if (isJson) {
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          data = {};
        }
      }
      resolve({ status: xhr.status, isJson, data });
    };
    xhr.onerror = () => reject(unreachable());
    xhr.ontimeout = () => reject(new ApiError('The upload took too long. Check your connection and try again.', 0));
    xhr.send(body);
  });

/** POST / PUT a FormData body; resolves with the JSON answer or throws an ApiError. */
export async function sendForm<T>(
  method: 'POST' | 'PUT',
  path: string,
  body: FormData,
  onProgress?: (p: UploadProgress) => void,
): Promise<T> {
  let res = await xhrSend(method, path, body, onProgress);

  if (res.status === 401 && (accessToken.get() || sessionHint.has())) {
    const { code } = res.data as Partial<ApiErrorBody>;
    if (isRenewable(code)) {
      let token: string | null;
      try {
        token = await refreshAccessToken();
      } catch {
        throw unreachable();
      }
      if (token) {
        onProgress?.({ loaded: 0, total: 0, percent: 0 });
        res = await xhrSend(method, path, body, onProgress);
      }
    } else if (isSessionGone(code)) {
      endSession(sessionEndReason(code));
    }
  }

  // Unexpected failures are reported, with a reference added to the message (monitoring/apiErrors.ts).
  if (!res.isJson) {
    throw observeApiFailure(
      new ApiError(
        res.status === 413 ? 'The photos are too large to upload together. Try fewer or smaller photos.' : `Request failed (${res.status})`,
        res.status,
      ),
      method,
      path,
      // Too large (the host's own 413 page) is an answer the form shows, not a broken reply.
      res.status === 413,
    );
  }
  if (res.status < 200 || res.status >= 300) {
    const data = res.data as Partial<ApiErrorBody>;
    throw observeApiFailure(new ApiError(data.message || `Request failed (${res.status})`, res.status, data), method, path);
  }
  return res.data as T;
}
