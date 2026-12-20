import type { z } from "zod";
import { getCachedData, setCachedData, invalidateSmartCache } from "./clientCache";

export interface ApiResponse<T = any> {
  data: T | null;
  error: string | null;
  details?: string | null;
  code?: string | null;
  ok: boolean;
  status?: number;
  isStarting?: boolean;
  rateLimited?: boolean;
  aborted?: boolean;
}

export interface ApiFetchOptions<T = any> extends Omit<RequestInit, "body"> {
  body?: any;
  idempotencyKey?: string;
  skipCache?: boolean;
  cacheTtlMs?: number;
  silent?: boolean;
  timeoutMs?: number;
  schema?: z.ZodType<T>;
}

function delayWithSignal(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

function raceWithAbort<T>(
  promise: Promise<ApiResponse<T>>,
  signal?: AbortSignal,
): Promise<ApiResponse<T>> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.resolve({
      data: null,
      error: "Request aborted",
      ok: false,
      aborted: true,
    });
  }
  return new Promise<ApiResponse<T>>((resolve) => {
    const onAbort = () => {
      resolve({
        data: null,
        error: "Request aborted",
        ok: false,
        aborted: true,
      });
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (res) => {
        signal.removeEventListener("abort", onAbort);
        resolve(res);
      },
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve({
          data: null,
          error: "Network error. Check your connection.",
          ok: false,
        });
      },
    );
  });
}

export const safeFetchJson = async <T = any>(
  res: Response,
  options?: { suppressUnauthorizedEvent?: boolean; sentToken?: string | null },
): Promise<ApiResponse<T>> => {
  try {
    const shouldDispatchUnauthorized = () => {
      if (typeof window === "undefined" || options?.suppressUnauthorizedEvent) {
        return false;
      }
      const currentToken = getCachedAuthToken();
      const currentUserEmail = getCachedUserEmail();
      // Nothing to invalidate if client already has no session
      if (!currentToken && !currentUserEmail) return false;
      // Ignore stale in-flight requests from before a fresh login updated the token
      if (currentToken && options?.sentToken !== undefined && options.sentToken !== currentToken) {
        return false;
      }
      return true;
    };

    const dispatchUnauthorized = () => {
      if (shouldDispatchUnauthorized()) {
        invalidateSmartCache();
        window.dispatchEvent(new CustomEvent("api:unauthorized"));
      }
    };

    const text = await res.text();
    if (!text) {
      if (res.status === 401) {
        dispatchUnauthorized();
        return {
          data: null,
          error: "Unauthorized access",
          ok: false,
          status: res.status,
        };
      }
      if (res.status === 403)
        return {
          data: null,
          error: "Access denied. Insufficient permissions for this role.",
          ok: false,
          status: res.status,
        };
      return { data: null, error: null, ok: res.ok, status: res.status };
    }

    // Check for platform warmup/system messages
    if (
      text.includes("<title>Starting Server...</title>") ||
      text.includes("Please wait while your application starts...")
    ) {
      return {
        data: null,
        error: "Application is starting. Please wait...",
        ok: false,
        status: res.status,
        isStarting: true,
      };
    }

    const lowerText = text.toLowerCase();
    if (
      res.status === 429 ||
      lowerText.includes("rate exceeded") ||
      lowerText.includes("too many requests") ||
      lowerText.includes("resource_exhausted")
    ) {
      return {
        data: null,
        error: "Rate limit exceeded. Retrying shortly...",
        ok: false,
        status: res.status || 429,
        rateLimited: true,
      };
    }

    if (!res.ok) {
      try {
        const data = JSON.parse(text);
        if (res.status === 401) {
          dispatchUnauthorized();
        }
        if (typeof window !== "undefined" && data?.code === "DAILY_PIN_NOT_SET") {
          window.dispatchEvent(new CustomEvent("auth:daily-pin-required", { detail: data }));
        }
        return {
          data: null,
          error: data.error || data.message || `Error ${res.status}`,
          details: data.details || null,
          code: data.code || null,
          ok: false,
          status: res.status,
        };
      } catch {
        // Fallback for HTML/Text responses generated by Nginx/Proxy
        if (res.status === 403) {
          const trimmedText = text.trim();
          const looksLikeHtml = trimmedText.startsWith("<");
          return {
            data: null,
            error:
              !looksLikeHtml && trimmedText.length > 0 && trimmedText.length <= 240
                ? trimmedText
                : "Access denied. Insufficient permissions for this role.",
            ok: false,
            status: res.status,
          };
        }
        if (res.status === 401) {
          dispatchUnauthorized();
          return { data: null, error: "Unauthorized access", ok: false, status: res.status };
        }
        if (res.status === 404)
          return { data: null, error: "Resource not found", ok: false, status: res.status };
        if (res.status >= 500)
          return {
            data: null,
            error: `Internal server error (${res.status})`,
            ok: false,
            status: res.status,
          };

        return {
          data: null,
          error: `Protocol error (${res.status})`,
          ok: false,
          status: res.status,
        };
      }
    }

    // if res.ok is true
    try {
      const data = JSON.parse(text);
      return { data, error: null, ok: true, status: res.status };
    } catch {
      console.warn("API succeeded but response is not JSON. URL:", res.url);
      return { data: text as unknown as T, error: null, ok: true, status: res.status };
    }
  } catch {
    return { data: null, error: "Internal communication error", ok: false };
  }
};

let cachedUserEmail: string | null = null;
let cachedAuthToken: string | null = null;

export function setApiAuthSession(user: { username?: string } | null, token?: string | null): void {
  cachedUserEmail = user?.username || null;
  if (token !== undefined) {
    cachedAuthToken = token || null;
  }
}

function syncAuthStorageCache(): void {
  if (typeof window === "undefined") return;
  try {
    const token = localStorage.getItem("erp_token") || null;
    cachedAuthToken = token;
    const stored = localStorage.getItem("erp_user");
    if (stored) {
      const u = JSON.parse(stored);
      cachedUserEmail = u?.username || null;
    } else {
      cachedUserEmail = null;
    }
  } catch {
    cachedUserEmail = null;
    cachedAuthToken = null;
  }
}

function getCachedUserEmail(): string | null {
  syncAuthStorageCache();
  return cachedUserEmail;
}

function getCachedAuthToken(): string | null {
  syncAuthStorageCache();
  return cachedAuthToken;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === "erp_user" || e.key === "erp_token") {
      syncAuthStorageCache();
    }
  });
}

function hashPayload(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + "_" + (h1 >>> 0).toString(36) + "_" + input.length.toString(36);
}

const activeMutationFlight = new Map<string, Promise<ApiResponse<any>>>();
const activeGetFlight = new Map<string, Promise<ApiResponse<any>>>();
let globalRateLimitUntilTs = 0;

// Concurrency semaphore so initial page mounts never blast >5 parallel /api requests at the proxy
const MAX_CONCURRENT_API_REQUESTS = 5;
let activeApiRequestCount = 0;
const pendingRequestWaiters: Array<() => void> = [];

let foregroundApiRequestCount = 0;
const apiLoadingListeners = new Set<(count: number) => void>();

function notifyApiLoadingListeners(): void {
  for (const listener of apiLoadingListeners) {
    try {
      listener(foregroundApiRequestCount);
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeApiLoading(listener: (count: number) => void): () => void {
  apiLoadingListeners.add(listener);
  listener(foregroundApiRequestCount);
  return () => {
    apiLoadingListeners.delete(listener);
  };
}

function beginForegroundApiLoading(): void {
  foregroundApiRequestCount++;
  notifyApiLoadingListeners();
}

function endForegroundApiLoading(): void {
  foregroundApiRequestCount = Math.max(0, foregroundApiRequestCount - 1);
  notifyApiLoadingListeners();
}

async function acquireApiSlot(signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  if (activeApiRequestCount < MAX_CONCURRENT_API_REQUESTS) {
    activeApiRequestCount++;
    return true;
  }
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const grant = () => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener("abort", onAbort);
      activeApiRequestCount++;
      resolve(true);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      const idx = pendingRequestWaiters.indexOf(grant);
      if (idx >= 0) pendingRequestWaiters.splice(idx, 1);
      resolve(false);
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    pendingRequestWaiters.push(grant);
  });
}

function releaseApiSlot(): void {
  activeApiRequestCount = Math.max(0, activeApiRequestCount - 1);
  const next = pendingRequestWaiters.shift();
  if (next) next();
}

const NON_CACHEABLE_PREFIXES = [
  "/api/auth/",
  "/api/time",
  "/api/health",
  "/api/chat",
  "/api/team",
  "/api/notifications",
  "/api/cms/",
];

function isCacheableGetUrl(url: string): boolean {
  return !NON_CACHEABLE_PREFIXES.some((prefix) => url.startsWith(prefix));
}

function validateWithSchema<T>(parsedRes: ApiResponse<T>, schema?: z.ZodType<T>): ApiResponse<T> {
  if (!schema || !parsedRes.ok || parsedRes.data === null) {
    return parsedRes;
  }
  const checked = schema.safeParse(parsedRes.data);
  if (!checked.success) {
    const issueMsg = checked.error.issues
      .slice(0, 3)
      .map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message))
      .join("; ");
    return {
      data: null,
      error: "Invalid server response format",
      details: issueMsg || "Schema validation failed",
      ok: false,
      status: parsedRes.status,
    };
  }
  return {
    ...parsedRes,
    data: checked.data,
  };
}

export const apiFetch = async <T = any>(
  url: string,
  options: ApiFetchOptions<T> = {},
  userEmail: string = "",
  retries = 1,
  isStartingRetries = 10,
  rateLimitRetries = 4,
  currentBackoffMs = 1500,
): Promise<ApiResponse<T>> => {
  const callerSignal = options.signal ?? undefined;
  if (callerSignal?.aborted) {
    return {
      data: null,
      error: "Request aborted",
      ok: false,
      aborted: true,
    };
  }

  const effectiveEmail = userEmail || getCachedUserEmail();
  const authToken = getCachedAuthToken();

  let body = options.body;
  if (
    body &&
    typeof body === "object" &&
    !(body instanceof FormData) &&
    !(body instanceof Blob) &&
    !(body instanceof ArrayBuffer)
  ) {
    try {
      body = JSON.stringify(body);
    } catch (e) {
      console.error("Failed to stringify request body", e);
    }
  }

  const methodUpper = (options.method || "GET").toUpperCase();
  const isMutation = methodUpper !== "GET" && methodUpper !== "HEAD";
  const mutationKey = isMutation
    ? options.idempotencyKey
      ? `explicit:${options.idempotencyKey}`
      : `auto:${methodUpper}:${url}:${hashPayload(typeof body === "string" ? body : "")}`
    : "";

  // Deduplicate concurrent identical mutations in flight (prevents double-click race conditions)
  if (isMutation && mutationKey && activeMutationFlight.has(mutationKey)) {
    return raceWithAbort(
      activeMutationFlight.get(mutationKey) as Promise<ApiResponse<T>>,
      callerSignal,
    );
  }

  const getCacheKey = !isMutation ? `api:${effectiveEmail || "anon"}:${url}` : "";
  const canUseSmartCache =
    !isMutation &&
    !options.skipCache &&
    options.cache !== "no-store" &&
    options.cache !== "reload" &&
    isCacheableGetUrl(url);

  // Serve fresh smart-cache entry immediately, or deduplicate concurrent GET requests
  if (canUseSmartCache) {
    const ttl = options.cacheTtlMs ?? 25_000; // 25s fresh window
    const cached = getCachedData<ApiResponse<T>>(getCacheKey, ttl);
    if (cached.data && cached.data.ok) {
      const validatedCached = validateWithSchema(cached.data, options.schema);
      if (validatedCached.ok) {
        if (cached.isFresh) {
          return validatedCached;
        }
        // Stale-While-Revalidate: return cached immediately and refresh in background
        if (!activeGetFlight.has(getCacheKey)) {
          const bgPromise = executeFetchInternal(true).finally(() => {
            activeGetFlight.delete(getCacheKey);
          });
          activeGetFlight.set(getCacheKey, bgPromise);
        }
        return validatedCached;
      }
    }

    if (activeGetFlight.has(getCacheKey)) {
      const shared = activeGetFlight.get(getCacheKey) as Promise<ApiResponse<T>>;
      return raceWithAbort(shared, callerSignal);
    }
  }

  async function executeFetchInternal(isBackground = false): Promise<ApiResponse<T>> {
    if (!isBackground && callerSignal?.aborted) {
      return { data: null, error: "Request aborted", ok: false, aborted: true };
    }

    const shouldTrackLoading = !isBackground && !options.silent;
    if (shouldTrackLoading) {
      beginForegroundApiLoading();
    }

    const headers = {
      ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      ...(effectiveEmail ? { "x-user-email": effectiveEmail } : {}),
      ...(mutationKey ? { "x-idempotency-key": mutationKey.slice(0, 128) } : {}),
      ...(options.headers || {}),
    } as Record<string, string>;

    // Only GET requests should be retried automatically for idempotency safety on generic network errors
    const shouldRetry = retries > 0 && !isMutation;

    const controller = new AbortController();
    let timedOut = false;
    const timeoutMs = options.timeoutMs ?? 15_000;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const effectiveCallerSignal = isBackground ? undefined : callerSignal;
    const onCallerAbort = () => {
      controller.abort();
    };
    if (effectiveCallerSignal) {
      if (effectiveCallerSignal.aborted) {
        clearTimeout(timeoutId);
        if (shouldTrackLoading) endForegroundApiLoading();
        return { data: null, error: "Request aborted", ok: false, aborted: true };
      }
      effectiveCallerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }

    try {
      const cooldownWaitMs = globalRateLimitUntilTs - Date.now();
      if (cooldownWaitMs > 0) {
        // Staggered jitter prevents thundering-herd retries when cooldown ends
        const staggeredMs = Math.min(cooldownWaitMs + Math.round(Math.random() * 650), 12_000);
        const completed = await delayWithSignal(staggeredMs, controller.signal);
        if (!completed) {
          return {
            data: null,
            error: timedOut ? "Request timed out. Please try again." : "Request aborted",
            ok: false,
            aborted: !timedOut,
          };
        }
      }

      const isAuthCredentialEndpoint =
        url.startsWith("/api/auth/login") ||
        url.startsWith("/api/auth/register") ||
        url.startsWith("/api/auth/exchange-token");

      const acquired = await acquireApiSlot(controller.signal);
      if (!acquired) {
        return {
          data: null,
          error: timedOut ? "Request timed out. Please try again." : "Request aborted",
          ok: false,
          aborted: !timedOut,
        };
      }

      let res: Response;
      try {
        const {
          signal: _ignoredSignal,
          schema: _ignoredSchema,
          timeoutMs: _ignoredTimeout,
          skipCache: _ignoredSkipCache,
          cacheTtlMs: _ignoredCacheTtl,
          silent: _ignoredSilent,
          idempotencyKey: _ignoredIdempKey,
          ...fetchRest
        } = options;
        res = await fetch(url, {
          credentials: "same-origin",
          ...fetchRest,
          body,
          headers,
          signal: controller.signal,
        });
      } finally {
        releaseApiSlot();
      }
      clearTimeout(timeoutId);

      const parsedRes = await safeFetchJson<T>(res, {
        suppressUnauthorizedEvent: isAuthCredentialEndpoint,
        sentToken: authToken,
      });

      // Exponential Backoff with jitter + shared cooldown for Rate Limits (429 / Rate exceeded / RESOURCE_EXHAUSTED)
      if ((parsedRes.rateLimited || res.status === 429) && rateLimitRetries > 0) {
        const retryAfterHdr = Number(res.headers.get("retry-after") || "0");
        const baseWait =
          Number.isFinite(retryAfterHdr) && retryAfterHdr > 0
            ? Math.min(retryAfterHdr * 1000, 15_000)
            : currentBackoffMs;
        const waitMs = Math.round(baseWait + 350 + Math.random() * 850);
        globalRateLimitUntilTs = Math.max(globalRateLimitUntilTs, Date.now() + waitMs);
        console.warn(
          `[Rate Limit] API ${url} throttled. Retrying in ${waitMs}ms... (${rateLimitRetries} retries left)`,
        );
        const completed = await delayWithSignal(waitMs, effectiveCallerSignal);
        if (!completed) {
          return { data: null, error: "Request aborted", ok: false, aborted: true };
        }
        return apiFetch(
          url,
          options,
          userEmail,
          retries,
          isStartingRetries,
          rateLimitRetries - 1,
          Math.min(currentBackoffMs * 2, 15_000),
        );
      }

      // Automatically poll if the server is starting up
      if (parsedRes.isStarting && isStartingRetries > 0) {
        console.warn(
          `Server is starting. Retrying fetch to ${url}... (${isStartingRetries} retries left)`,
        );
        const completed = await delayWithSignal(3000, effectiveCallerSignal);
        if (!completed) {
          return { data: null, error: "Request aborted", ok: false, aborted: true };
        }
        return apiFetch(
          url,
          options,
          userEmail,
          retries,
          isStartingRetries - 1,
          rateLimitRetries,
          currentBackoffMs,
        );
      }

      const validatedRes = validateWithSchema(parsedRes, options.schema);

      if (validatedRes.ok) {
        if (isMutation) {
          // Automatically invalidate smart cache on successful write mutation
          invalidateSmartCache();
        } else if (canUseSmartCache) {
          setCachedData(getCacheKey, validatedRes);
        }
      }

      return validatedRes;
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      const isAbortErr = err instanceof Error && err.name === "AbortError";
      if (effectiveCallerSignal?.aborted || (isAbortErr && !timedOut)) {
        return {
          data: null,
          error: "Request aborted",
          ok: false,
          aborted: true,
        };
      }
      if (isAbortErr && timedOut) {
        return {
          data: null,
          error: "Request timed out. Please try again.",
          ok: false,
        };
      }
      if (shouldRetry) {
        const retryJitterMs = 400 + Math.round(Math.random() * 250);
        const completed = await delayWithSignal(retryJitterMs, effectiveCallerSignal);
        if (!completed) {
          return { data: null, error: "Request aborted", ok: false, aborted: true };
        }
        return apiFetch(
          url,
          options,
          userEmail,
          retries - 1,
          isStartingRetries,
          rateLimitRetries,
          currentBackoffMs,
        );
      }
      return {
        data: null,
        error: "Network error. Check your connection.",
        ok: false,
      };
    } finally {
      clearTimeout(timeoutId);
      if (effectiveCallerSignal) {
        effectiveCallerSignal.removeEventListener("abort", onCallerAbort);
      }
      if (shouldTrackLoading) {
        endForegroundApiLoading();
      }
    }
  }

  if (isMutation && mutationKey) {
    const promise = executeFetchInternal().finally(() => {
      activeMutationFlight.delete(mutationKey);
    });
    activeMutationFlight.set(mutationKey, promise);
    return raceWithAbort(promise, callerSignal);
  }

  if (canUseSmartCache && getCacheKey) {
    const promise = executeFetchInternal().finally(() => {
      activeGetFlight.delete(getCacheKey);
    });
    activeGetFlight.set(getCacheKey, promise);
    return raceWithAbort(promise, callerSignal);
  }

  return raceWithAbort(executeFetchInternal(), callerSignal);
};
