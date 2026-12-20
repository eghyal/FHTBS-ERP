import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockApiFetch, mockIdbGet, mockIdbSet, mockIdbDel } = vi.hoisted(() => ({
  mockApiFetch: vi.fn(),
  mockIdbGet: vi.fn(),
  mockIdbSet: vi.fn(),
  mockIdbDel: vi.fn(),
}));

vi.mock("@/utils/api", () => ({
  apiFetch: mockApiFetch,
}));

vi.mock("idb-keyval", () => ({
  get: mockIdbGet,
  set: mockIdbSet,
  del: mockIdbDel,
}));

const mockAuthUser = { username: "tester_hr", name: "Tester HR", role: "HR" };

vi.mock("@/shared/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: mockAuthUser,
  }),
}));

import { useAutoSave } from "@/hooks/useAutoSave";

describe("useAutoSave lifecycle and cancellation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockApiFetch.mockReset();
    mockIdbGet.mockReset();
    mockIdbSet.mockReset();
    mockIdbDel.mockReset();
    mockIdbGet.mockResolvedValue(undefined);
    mockIdbSet.mockResolvedValue(undefined);
    mockIdbDel.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("aborts in-flight draft load on unmount and avoids stale state updates", async () => {
    let capturedSignal: AbortSignal | undefined;
    mockApiFetch.mockImplementationOnce((_url, options) => {
      capturedSignal = options?.signal;
      return new Promise(() => {
        // intentionally pending until unmounted
      });
    });

    const { unmount } = renderHook(() => useAutoSave("quotation_draft", { title: "" }));

    expect(capturedSignal).toBeDefined();
    expect(capturedSignal?.aborted).toBe(false);

    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });

  it("debounces auto-save writes and cleans up pending timer on unmount", async () => {
    mockApiFetch.mockResolvedValue({
      ok: true,
      data: { data: { title: "Server Draft" } },
      error: null,
    });

    const { result, unmount } = renderHook(() => useAutoSave("po_draft", { title: "" }));

    // Resolve initial GET
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.isLoaded).toBe(true);
    expect(result.current.data).toEqual({ title: "Server Draft" });

    mockApiFetch.mockClear();
    mockIdbSet.mockClear();

    act(() => {
      result.current.setData({ title: "Unsaved Before Unmount" });
    });

    // Unmount before 2500ms debounce expires
    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(mockIdbSet).not.toHaveBeenCalled();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });
});
