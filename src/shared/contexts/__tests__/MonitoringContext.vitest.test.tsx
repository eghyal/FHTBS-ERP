import React from "react";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MobileMonitoringProvider, useMobileMonitoring } from "@/shared/contexts/MonitoringContext";

const Probe: React.FC = () => {
  const { isMobileViewport } = useMobileMonitoring();
  return <span data-testid="viewport-flag">{isMobileViewport ? "mobile" : "desktop"}</span>;
};

describe("MobileMonitoringProvider matchMedia lifecycle", () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: originalMatchMedia,
    });
  });

  it("tracks media query changes and removes event listener on unmount", () => {
    let changeHandler: ((e: MediaQueryListEvent) => void) | null = null;
    const removeEventListener = vi.fn();
    const addEventListener = vi.fn((_evt: string, cb: (e: MediaQueryListEvent) => void) => {
      changeHandler = cb;
    });

    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener,
        removeEventListener,
        dispatchEvent: vi.fn(),
      })),
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={["/erp"]}>
        <MobileMonitoringProvider>
          <Probe />
        </MobileMonitoringProvider>
      </MemoryRouter>,
    );

    expect(screen.getByTestId("viewport-flag").textContent).toBe("desktop");
    expect(addEventListener).toHaveBeenCalledTimes(1);

    act(() => {
      changeHandler?.({ matches: true } as MediaQueryListEvent);
    });
    expect(screen.getByTestId("viewport-flag").textContent).toBe("mobile");

    unmount();
    expect(removeEventListener).toHaveBeenCalledTimes(1);
  });
});
