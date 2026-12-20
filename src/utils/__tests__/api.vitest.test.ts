import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { apiFetch } from "@/utils/api";
import { invalidateSmartCache } from "@/utils/clientCache";

describe("apiFetch hardening", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    invalidateSmartCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
  });

  it("returns aborted: true immediately if passed an already-aborted AbortSignal", async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const controller = new AbortController();
    controller.abort();

    const res = await apiFetch("/api/test-aborted", {
      signal: controller.signal,
    });

    expect(res.ok).toBe(false);
    expect(res.aborted).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("cancels in-flight requests cleanly when AbortController aborts", async () => {
    globalThis.fetch = vi.fn((_input, init) => {
      return new Promise((_resolve, reject) => {
        const sig = (init as RequestInit)?.signal;
        sig?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    }) as unknown as typeof fetch;

    const controller = new AbortController();
    const promise = apiFetch("/api/test-inflight", {
      signal: controller.signal,
      skipCache: true,
    });

    controller.abort();
    const res = await promise;
    expect(res.ok).toBe(false);
    expect(res.aborted).toBe(true);
  });

  it("validates server JSON payload using Zod schema when provided", async () => {
    const UserSchema = z.object({
      id: z.string().min(1),
      role: z.enum(["ADMIN", "STAFF"]),
    });

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "u1", role: "ADMIN" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "", role: "UNKNOWN" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ) as unknown as typeof fetch;

    const validRes = await apiFetch("/api/test-zod-valid", {
      skipCache: true,
      schema: UserSchema,
    });
    expect(validRes.ok).toBe(true);
    expect(validRes.data).toEqual({ id: "u1", role: "ADMIN" });

    const invalidRes = await apiFetch("/api/test-zod-invalid", {
      skipCache: true,
      schema: UserSchema,
    });
    expect(invalidRes.ok).toBe(false);
    expect(invalidRes.error).toBe("Invalid server response format");
    expect(invalidRes.details).toContain("id");
  });

  it("retries 429 rate-limited responses with backoff and resolves when backend recovers", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Too many requests" }), {
          status: 429,
          headers: { "retry-after": "1" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: "healthy" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const pending = apiFetch<{ status: string }>(
      "/api/test-retry",
      { skipCache: true },
      "",
      1,
      2,
      2,
      100,
    );

    await vi.runAllTimersAsync();
    const res = await pending;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.ok).toBe(true);
    expect(res.data).toEqual({ status: "healthy" });
  });
});
