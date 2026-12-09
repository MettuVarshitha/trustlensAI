const TOKEN_STORAGE_KEY = 'trustlens_auth_token';
const RAW_API_BASE_URL = (import.meta.env?.VITE_API_BASE_URL || '').trim();

export class ApiRequestError extends Error {
  status: number;
  code?: string;
  title?: string;
  flaggedImages?: unknown[];

  constructor(
    message: string,
    options?: {
      status?: number;
      code?: string;
      title?: string;
      flaggedImages?: unknown[];
    }
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = options?.status ?? 500;
    this.code = options?.code;
    this.title = options?.title;
    this.flaggedImages = options?.flaggedImages;
  }
}

export function sanitizeApiBaseUrl(rawValue: string): string {
  let candidate = rawValue.trim();
  if (!candidate) return '';

  // Strip accidental surrounding quotes or backticks pasted into env dashboards
  candidate = candidate.replace(/^["'`]+|["'`]+$/g, '').trim();

  // Unwrap Markdown link syntax such as [https://example.com](https://example.com)
  const markdownLinkMatch = candidate.match(/^\[[^\]]*\]\(([^)]+)\)$/);
  if (markdownLinkMatch) {
    candidate = markdownLinkMatch[1].trim();
  }

  // Unwrap Markdown autolink angle brackets such as <https://example.com>
  const angleLinkMatch = candidate.match(/^<([^>]+)>$/);
  if (angleLinkMatch) {
    candidate = angleLinkMatch[1].trim();
  }

  // Re-strip quotes if any were inside the Markdown wrapper
  candidate = candidate.replace(/^["'`]+|["'`]+$/g, '').trim();
  if (!candidate) return '';

  // Guard against duplicated protocols in the same string (e.g. https://host/https://host)
  const protocolMatches = candidate.match(/https?:\/\//gi);
  if (protocolMatches && protocolMatches.length > 1) {
    const firstValidMatch = candidate.match(/https?:\/\/[^\s[\]()<>]+/i);
    if (firstValidMatch) {
      const splitIdx = firstValidMatch[0].indexOf('http', 8);
      candidate =
        splitIdx > 0 ? firstValidMatch[0].slice(0, splitIdx) : firstValidMatch[0];
    }
  }

  if (/[\[\]()<>]/.test(candidate)) {
    return '';
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    if (parsed.username || parsed.password) {
      return '';
    }
    const cleanPathname = /https?:\/\//i.test(parsed.pathname)
      ? ''
      : parsed.pathname.replace(/\/+$/, '');
    const normalized = `${parsed.origin}${cleanPathname}`.replace(/\/+$/, '');
    if (/[\[\]()\s]/.test(normalized)) {
      return '';
    }
    if ((normalized.match(/https?:\/\//gi) || []).length !== 1) {
      return '';
    }
    return normalized;
  } catch {
    return '';
  }
}

export function isLocalOrPreviewHost(hostname?: string): boolean {
  const rawHost =
    hostname !== undefined
      ? hostname
      : typeof window !== 'undefined'
      ? window.location.hostname
      : '';
  const normalized = rawHost.trim().toLowerCase();
  if (!normalized) return false;
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized.endsWith('.run.app')
  );
}

export function resolveApiBaseUrl(
  rawApiBaseUrl = RAW_API_BASE_URL,
  hostname?: string
): string {
  if (isLocalOrPreviewHost(hostname)) {
    return '';
  }
  return sanitizeApiBaseUrl(rawApiBaseUrl);
}

const RESOLVED_API_BASE_URL = resolveApiBaseUrl();

if (import.meta.env?.DEV) {
  if (!isLocalOrPreviewHost() && RAW_API_BASE_URL && !RESOLVED_API_BASE_URL) {
    console.warn(
      '[TrustLens AI] VITE_API_BASE_URL could not be parsed as a valid http(s) URL; falling back to same-origin /api paths.'
    );
  }
  console.info(
    `[TrustLens AI] API base URL: ${RESOLVED_API_BASE_URL || '(same-origin relative /api)'}`
  );
}

export function getApiBaseUrl(): string {
  return RESOLVED_API_BASE_URL;
}

export function buildApiUrl(path: string): string {
  const trimmedPath = path.trim();
  const baseUrl = getApiBaseUrl();

  if (!trimmedPath) {
    return baseUrl || '/';
  }

  if (/^https?:\/\//i.test(trimmedPath)) {
    if (/[\[\]()]/.test(trimmedPath) || (trimmedPath.match(/https?:\/\//gi) || []).length !== 1) {
      throw new Error('Refusing to construct malformed API URL.');
    }
    return trimmedPath;
  }

  const normalizedPath = `/${trimmedPath.replace(/^\/+/, '')}`;
  return baseUrl ? `${baseUrl}${normalizedPath}` : normalizedPath;
}

export function getAuthToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null | undefined): void {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function clearAuthToken(): void {
  setAuthToken(null);
}

export function authorizedUrl(url: string): string {
  const resolvedUrl = buildApiUrl(url);
  const token = getAuthToken();
  if (!token) return resolvedUrl;
  const sep = resolvedUrl.includes('?') ? '&' : '?';
  return `${resolvedUrl}${sep}token=${encodeURIComponent(token)}`;
}

function buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  const token = getAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

const unauthorizedListeners = new Set<() => void>();

export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function notifyUnauthorizedIfSessionExpired(url: string): void {
  // Do not treat invalid credentials on login/password forms as a session-expiry redirect
  if (/\/api\/auth\/(login|register|password|forgot-password)/.test(url)) {
    return;
  }
  clearAuthToken();
  for (const listener of unauthorizedListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

function formatNonJsonResponseError(status: number, rawText: string): string {
  const trimmed = rawText.trim();
  const looksLikeHtml = /<(!doctype|html|head|body|title|h1|div|p)\b/i.test(trimmed);

  if (status === 401) {
    return 'Authentication failed (401). Please sign in again.';
  }
  if (status === 403) {
    return 'Access denied (403). Please verify your email and portal permissions, then try again.';
  }
  if (status === 404) {
    return 'The requested API endpoint was not found (404). Please refresh the page and try again.';
  }
  if (status === 429) {
    return 'Too many requests (429). Please wait a moment and try again.';
  }
  if (status === 502 || status === 503 || status === 504) {
    return 'The TrustLens AI server is temporarily restarting or unavailable. Please retry in a moment.';
  }
  if (looksLikeHtml) {
    return status >= 400
      ? `The server returned an unexpected error page (HTTP ${status}). Please refresh and try again.`
      : 'The server returned an unexpected HTML page instead of JSON. Please refresh the page and sign in again.';
  }
  if (trimmed && trimmed.length <= 280) {
    return trimmed;
  }
  return `Request failed with status ${status}.`;
}

async function handleResponse<T>(res: Response, requestUrl = ''): Promise<T> {
  const refreshedToken = res.headers.get('X-TrustLens-Refreshed-Token');
  if (refreshedToken) {
    setAuthToken(refreshedToken);
  }

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (res.status === 401) {
        notifyUnauthorizedIfSessionExpired(requestUrl);
      }
      throw new ApiRequestError(formatNonJsonResponseError(res.status, text), {
        status: res.status,
      });
    }
  }
  if (!res.ok) {
    if (res.status === 401) {
      notifyUnauthorizedIfSessionExpired(requestUrl);
    }
    const errMsg =
      typeof data.error === 'string' && data.error.trim()
        ? data.error.trim()
        : formatNonJsonResponseError(res.status, '');
    throw new ApiRequestError(errMsg, {
      status: res.status,
      code: typeof data.code === 'string' ? data.code : undefined,
      title: typeof data.title === 'string' ? data.title : undefined,
      flaggedImages: Array.isArray(data.flaggedImages) ? data.flaggedImages : undefined,
    });
  }
  return data as T;
}

async function safeFetch(
  url: string,
  init: RequestInit,
  allowRetry = false
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    if (allowRetry) {
      await new Promise((r) => window.setTimeout(r, 900));
      try {
        return await fetch(url, init);
      } catch {
        // Fall through to structured network error below
      }
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('You appear to be offline. Please check your internet connection and try again.');
    }
    const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
    throw new Error(
      `Could not reach the TrustLens AI server${detail}. The server may be restarting—please retry in a moment.`
    );
  }
}

export async function apiGet<T>(url: string): Promise<T> {
  const targetUrl = buildApiUrl(url);
  const res = await safeFetch(
    targetUrl,
    {
      method: 'GET',
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    true
  );
  return handleResponse<T>(res, targetUrl);
}

export async function apiPost<T>(url: string, body?: unknown): Promise<T> {
  const targetUrl = buildApiUrl(url);
  const res = await safeFetch(targetUrl, {
    method: 'POST',
    credentials: 'include',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return handleResponse<T>(res, targetUrl);
}

export async function apiPut<T>(url: string, body?: unknown): Promise<T> {
  const targetUrl = buildApiUrl(url);
  const res = await safeFetch(targetUrl, {
    method: 'PUT',
    credentials: 'include',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return handleResponse<T>(res, targetUrl);
}

export async function apiPatch<T>(url: string, body?: unknown): Promise<T> {
  const targetUrl = buildApiUrl(url);
  const res = await safeFetch(targetUrl, {
    method: 'PATCH',
    credentials: 'include',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return handleResponse<T>(res, targetUrl);
}

export async function apiDelete<T>(url: string): Promise<T> {
  const targetUrl = buildApiUrl(url);
  const res = await safeFetch(targetUrl, {
    method: 'DELETE',
    credentials: 'include',
    headers: buildAuthHeaders(),
  });
  return handleResponse<T>(res, targetUrl);
}

export async function downloadAuthorizedFile(
  url: string,
  fallbackFilename: string
): Promise<void> {
  const targetUrl = buildApiUrl(url);
  const res = await safeFetch(targetUrl, {
    method: 'GET',
    credentials: 'include',
    headers: buildAuthHeaders(),
  });

  const refreshedToken = res.headers.get('X-TrustLens-Refreshed-Token');
  if (refreshedToken) {
    setAuthToken(refreshedToken);
  }

  if (!res.ok) {
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      // ignore non-json
    }
    if (res.status === 401) {
      notifyUnauthorizedIfSessionExpired(targetUrl);
    }
    const errMsg =
      typeof data.error === 'string' && data.error.trim()
        ? data.error.trim()
        : formatNonJsonResponseError(res.status, text);
    throw new ApiRequestError(errMsg, {
      status: res.status,
      code: typeof data.code === 'string' ? data.code : undefined,
    });
  }

  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1]?.trim() || fallbackFilename;

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

function buildUploadHttpError(status: number, responseText: string): ApiRequestError {
  let parsedError: string | null = null;
  let code: string | undefined;
  let title: string | undefined;
  let flaggedImages: unknown[] | undefined;

  try {
    const parsed = responseText ? (JSON.parse(responseText) as Record<string, unknown>) : {};
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      parsedError = parsed.error.trim();
    }
    if (typeof parsed.code === 'string') {
      code = parsed.code;
    }
    if (typeof parsed.title === 'string') {
      title = parsed.title;
    }
    if (Array.isArray(parsed.flaggedImages)) {
      flaggedImages = parsed.flaggedImages;
    }
  } catch {
    // Non-JSON error body (e.g., proxy HTML page)
  }

  let message = parsedError || `Image upload failed with status ${status}. Please try again.`;

  if (status === 413) {
    message =
      parsedError ||
      'Upload rejected (413): Request payload exceeded the server or hosting proxy limit. Please try smaller images.';
  } else if (status === 401) {
    clearAuthToken();
    message =
      parsedError || 'Your session has expired (401). Please sign in again and retry your upload.';
  } else if (status === 403) {
    message =
      parsedError ||
      'Access denied (403). Please refresh the page and confirm you are signed in as a customer.';
  } else if (status === 429) {
    message =
      parsedError || 'Rate limit exceeded (429). Please wait a moment and try submitting again.';
  } else if (status === 502 || status === 503 || status === 504) {
    message = `The server is temporarily unavailable or timed out (${status}). Please wait a moment and try again.`;
  }

  return new ApiRequestError(message, {
    status,
    code,
    title,
    flaggedImages,
  });
}

async function diagnoseUploadNetworkFailure(): Promise<string> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'You appear to be offline. Please check your internet connection and try uploading again.';
  }

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const probe = await fetch(buildApiUrl('/api/health'), {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    if (probe.ok) {
      return 'Upload connection was reset before the server responded. The image payload may have been interrupted by the network or proxy—please try again or use slightly smaller images.';
    }
    return `The upload server returned status ${probe.status} during health check. Please wait a moment and try again.`;
  } catch {
    return 'Could not reach the TrustLens AI server. The server may be restarting or your network connection was interrupted—please retry in a moment.';
  }
}

async function waitForServerHealthBriefly(maxWaitMs = 3500): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 1500);
      const probe = await fetch(buildApiUrl('/api/health'), {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      if (probe.ok) return true;
    } catch {
      // Server may still be completing a brief restart
    }
    await new Promise((r) => window.setTimeout(r, 700));
  }
  return false;
}

export interface UploadOptions {
  idempotencyKey?: string;
}

function parseUploadJsonResponse<T>(
  responseText: string,
  contentType: string | null
): T {
  const trimmed = (responseText || '').trim();
  if (!trimmed) {
    throw new Error('Server returned an empty response after upload. Please verify your claim list.');
  }
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('text/html') || /^<!doctype\s+html|^<html[\s>]/i.test(trimmed)) {
    throw new Error(
      'Upload endpoint returned an HTML page instead of JSON. Please refresh the page and verify your session.'
    );
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error('Server returned an invalid response format after upload.');
  }
}

async function uploadFormViaFetchFallback<T>(
  url: string,
  formData: FormData,
  onProgress: (percent: number) => void,
  options?: UploadOptions
): Promise<T> {
  onProgress(20);
  const extraHeaders: Record<string, string> = {};
  if (options?.idempotencyKey) {
    extraHeaders['X-Idempotency-Key'] = options.idempotencyKey;
  }
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: buildAuthHeaders(extraHeaders),
    body: formData,
  });
  const refreshedToken = res.headers.get('X-TrustLens-Refreshed-Token');
  if (refreshedToken) {
    setAuthToken(refreshedToken);
  }
  const text = await res.text();
  if (!res.ok) {
    throw buildUploadHttpError(res.status, text);
  }
  onProgress(100);
  return parseUploadJsonResponse<T>(text, res.headers.get('content-type'));
}

function sendXhrUpload<T>(
  url: string,
  formData: FormData,
  onProgress: (percent: number) => void,
  options?: UploadOptions
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.withCredentials = true;
    xhr.timeout = 120_000;

    const token = getAuthToken();
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }
    if (options?.idempotencyKey) {
      xhr.setRequestHeader('X-Idempotency-Key', options.idempotencyKey);
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        onProgress(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    xhr.onload = () => {
      const refreshedToken = xhr.getResponseHeader('X-TrustLens-Refreshed-Token');
      if (refreshedToken) {
        setAuthToken(refreshedToken);
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        try {
          const parsed = parseUploadJsonResponse<T>(
            xhr.responseText || '',
            xhr.getResponseHeader('content-type')
          );
          resolve(parsed);
        } catch (parseErr) {
          reject(
            parseErr instanceof Error
              ? parseErr
              : new Error('Server returned an invalid response format after upload.')
          );
        }
        return;
      }

      reject(buildUploadHttpError(xhr.status, xhr.responseText || ''));
    };

    xhr.ontimeout = () => {
      reject(new Error('Image upload timed out after 2 minutes. Please try again on a stable connection.'));
    };

    xhr.onabort = () => {
      reject(new Error('Image upload was cancelled before completion.'));
    };

    xhr.onerror = () => {
      const err = new Error('XHR_NETWORK_ERROR');
      err.name = 'XhrNetworkError';
      reject(err);
    };

    xhr.send(formData);
  });
}

export async function uploadFormWithProgress<T>(
  url: string,
  formData: FormData,
  onProgress: (percent: number) => void,
  options?: UploadOptions
): Promise<T> {
  const targetUrl = buildApiUrl(url);
  try {
    return await sendXhrUpload<T>(targetUrl, formData, onProgress, options);
  } catch (err) {
    if (err instanceof Error && err.name === 'XhrNetworkError') {
      await waitForServerHealthBriefly(5000);
      try {
        return await uploadFormViaFetchFallback<T>(targetUrl, formData, onProgress, options);
      } catch (fallbackErr) {
        if (
          fallbackErr instanceof Error &&
          fallbackErr.name !== 'TypeError' &&
          !/failed to fetch|networkerror|load failed/i.test(fallbackErr.message)
        ) {
          throw fallbackErr;
        }
        const diagnosis = await diagnoseUploadNetworkFailure();
        throw new Error(diagnosis);
      }
    }
    throw err;
  }
}
