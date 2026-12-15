import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Lenis, { type ScrollToOptions } from "lenis";
import {
  gsap,
  ScrollTrigger,
  cleanupScrollerTriggers,
  requestScrollTriggerRefresh,
} from "@/utils/gsapSetup";

export interface SmoothScrollContextValue {
  lenis: Lenis | null;
  scrollerElement: HTMLElement | null;
  scrollTo: (
    target: string | number | HTMLElement,
    options?: Partial<ScrollToOptions>,
  ) => void;
  refreshScrollTrigger: () => void;
}

const defaultScrollTo = (
  target: string | number | HTMLElement,
  options?: Partial<ScrollToOptions>,
) => {
  if (typeof window === "undefined") return;
  if (typeof target === "number") {
    window.scrollTo({
      top: target,
      behavior: options?.immediate ? "auto" : "smooth",
    });
    return;
  }
  const el =
    typeof target === "string"
      ? (document.querySelector(target) as HTMLElement | null)
      : target;
  el?.scrollIntoView({
    behavior: options?.immediate ? "auto" : "smooth",
    block: "start",
  });
};

const SmoothScrollContext = createContext<SmoothScrollContextValue>({
  lenis: null,
  scrollerElement: null,
  scrollTo: defaultScrollTo,
  refreshScrollTrigger: () => {
    requestScrollTriggerRefresh();
  },
});

export function useSmoothScroll(): SmoothScrollContextValue {
  return useContext(SmoothScrollContext);
}

function shouldPreventLenis(node: HTMLElement): boolean {
  if (!node || typeof node.closest !== "function") return false;
  return Boolean(
    node.closest(
      '[data-lenis-prevent], .react-flow, canvas, [role="dialog"], [aria-modal="true"]',
    ),
  );
}

let activeScrollTickers = 0;
let lastScrollEventAt = 0;
const scrollSettledListeners = new Set<() => void>();

/**
 * Returns true while any Lenis ticker is animating or within 180ms of a scroll event.
 * Non-reactive helper so polling hooks can defer work during active scrolling without re-renders.
 */
export function isAnyLenisScrolling(): boolean {
  if (activeScrollTickers > 0) return true;
  if (typeof Date !== "undefined" && Date.now() - lastScrollEventAt < 180) {
    return true;
  }
  return false;
}

/**
 * Invokes callback once active Lenis scroll animation settles.
 */
export function subscribeLenisScrollSettled(cb: () => void): () => void {
  scrollSettledListeners.add(cb);
  return () => {
    scrollSettledListeners.delete(cb);
  };
}

function notifyScrollSettledIfIdle() {
  if (activeScrollTickers > 0 || scrollSettledListeners.size === 0) return;
  scrollSettledListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore subscriber errors
    }
  });
}

/**
 * Connects Lenis to gsap.ticker ONLY while actively scrolling/animating or touching,
 * detaching automatically once idle and pausing cleanly on hidden browser tabs.
 * Prevents perpetual 60-120Hz CPU/GPU wakeups when the viewport is stationary.
 */
function bindDemandSyncedLenisTicker(
  lenis: Lenis,
  scrollEventsTarget: HTMLElement | Window,
) {
  let tickerAttached = false;
  let needsTimeSync = true;
  let idleFrames = 0;

  const onTicker = (time: number) => {
    if (typeof document !== "undefined" && document.hidden) {
      detachTicker();
      return;
    }

    const timeMs = time * 1000;
    if (needsTimeSync) {
      lenis.time = timeMs - 1000 / 60;
      needsTimeSync = false;
    }

    lenis.raf(timeMs);

    const isSettled =
      !lenis.isScrolling &&
      !lenis.isTouching &&
      Math.abs(lenis.targetScroll - lenis.animatedScroll) < 0.15;

    if (isSettled) {
      idleFrames += 1;
      if (idleFrames >= 10) {
        detachTicker();
      }
    } else {
      idleFrames = 0;
    }
  };

  const attachTicker = () => {
    if (typeof document !== "undefined" && document.hidden) return;
    idleFrames = 0;
    lastScrollEventAt = Date.now();
    if (!tickerAttached) {
      needsTimeSync = true;
      tickerAttached = true;
      activeScrollTickers += 1;
      gsap.ticker.add(onTicker);
    }
  };

  const detachTicker = () => {
    if (!tickerAttached) return;
    tickerAttached = false;
    activeScrollTickers = Math.max(0, activeScrollTickers - 1);
    gsap.ticker.remove(onTicker);
    if (activeScrollTickers === 0) {
      notifyScrollSettledIfIdle();
    }
  };

  const onLenisScroll = () => {
    lastScrollEventAt = Date.now();
    if (ScrollTrigger.getAll().length > 0) {
      ScrollTrigger.update();
    }
  };

  const onVirtualScroll = () => {
    attachTicker();
  };

  const onNativeScroll = () => {
    attachTicker();
  };

  const onVisibilityChange = () => {
    if (typeof document !== "undefined" && document.hidden) {
      detachTicker();
    }
  };

  const unsubScroll = lenis.on("scroll", onLenisScroll);
  const unsubVirtual = lenis.on("virtual-scroll", onVirtualScroll);
  scrollEventsTarget.addEventListener("scroll", onNativeScroll, { passive: true });
  document.addEventListener("visibilitychange", onVisibilityChange);

  return {
    wake: attachTicker,
    destroy: () => {
      detachTicker();
      unsubScroll();
      unsubVirtual();
      scrollEventsTarget.removeEventListener("scroll", onNativeScroll);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    },
  };
}

interface LenisRootProviderProps {
  active: boolean;
  routeKey: string;
  children: React.ReactNode;
}

/**
 * Window-level Lenis provider used for public & auth routes.
 * Disabled automatically inside fixed-height ERP/HRIS shells that own their inner <main> scroller.
 */
export function LenisRootProvider({
  active,
  routeKey,
  children,
}: LenisRootProviderProps) {
  const [lenisInstance, setLenisInstance] = useState<Lenis | null>(null);
  const lenisRef = useRef<Lenis | null>(null);
  const wakeTickerRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!active || typeof window === "undefined") {
      setLenisInstance(null);
      lenisRef.current = null;
      wakeTickerRef.current = null;
      return;
    }

    const lenis = new Lenis({
      lerp: 0.1,
      smoothWheel: true,
      syncTouch: true,
      autoRaf: false,
      allowNestedScroll: true,
      respectReducedMotion: true,
      stopInertiaOnNavigate: true,
      prevent: shouldPreventLenis,
    });

    lenisRef.current = lenis;
    setLenisInstance(lenis);

    const tickerBinding = bindDemandSyncedLenisTicker(lenis, window);
    wakeTickerRef.current = tickerBinding.wake;

    requestScrollTriggerRefresh(80);

    return () => {
      wakeTickerRef.current = null;
      tickerBinding.destroy();
      lenis.destroy();
      lenisRef.current = null;
      setLenisInstance(null);
    };
  }, [active]);

  // Reset scroll to top on public/auth route transitions and recalculate ScrollTrigger geometry
  useEffect(() => {
    if (!active || typeof window === "undefined") return;
    if (lenisRef.current) {
      lenisRef.current.scrollTo(0, { immediate: true });
    } else {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
    requestScrollTriggerRefresh(180);
  }, [active, routeKey]);

  const scrollTo = useCallback(
    (target: string | number | HTMLElement, options?: Partial<ScrollToOptions>) => {
      if (lenisRef.current) {
        wakeTickerRef.current?.();
        lenisRef.current.scrollTo(target, {
          offset: 0,
          ...options,
        });
      } else {
        defaultScrollTo(target, options);
      }
    },
    [],
  );

  const refreshScrollTrigger = useCallback(() => {
    lenisRef.current?.resize();
    requestScrollTriggerRefresh();
  }, []);

  const value = useMemo<SmoothScrollContextValue>(
    () => ({
      lenis: lenisInstance,
      scrollerElement: null,
      scrollTo,
      refreshScrollTrigger,
    }),
    [lenisInstance, scrollTo, refreshScrollTrigger],
  );

  return (
    <SmoothScrollContext.Provider value={value}>
      {children}
    </SmoothScrollContext.Provider>
  );
}

interface ScopedLenisProviderProps {
  wrapperRef: React.RefObject<HTMLElement | null>;
  contentRef?: React.RefObject<HTMLElement | null>;
  active?: boolean;
  refreshKey?: string;
  children: React.ReactNode;
}

/**
 * Container-scoped Lenis + GSAP ScrollTrigger.scrollerProxy provider for ERP & HRIS <main> viewports.
 */
export function ScopedLenisProvider({
  wrapperRef,
  contentRef,
  active = true,
  refreshKey,
  children,
}: ScopedLenisProviderProps) {
  const [lenisInstance, setLenisInstance] = useState<Lenis | null>(null);
  const [scrollerEl, setScrollerEl] = useState<HTMLElement | null>(null);
  const lenisRef = useRef<Lenis | null>(null);
  const wakeTickerRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const wrapperEl = wrapperRef.current;
    if (!active || !wrapperEl || typeof window === "undefined") {
      setLenisInstance(null);
      setScrollerEl(null);
      lenisRef.current = null;
      wakeTickerRef.current = null;
      return;
    }

    const resolvedContent =
      contentRef?.current ||
      (wrapperEl.firstElementChild as HTMLElement | null) ||
      wrapperEl;

    const lenis = new Lenis({
      wrapper: wrapperEl,
      content: resolvedContent,
      eventsTarget: wrapperEl,
      lerp: 0.1,
      smoothWheel: true,
      syncTouch: true,
      autoRaf: false,
      allowNestedScroll: true,
      respectReducedMotion: true,
      prevent: shouldPreventLenis,
    });

    lenisRef.current = lenis;
    setLenisInstance(lenis);
    setScrollerEl(wrapperEl);

    ScrollTrigger.scrollerProxy(wrapperEl, {
      scrollTop(value?: number) {
        if (arguments.length && typeof value === "number") {
          lenis.scrollTo(value, { immediate: true });
        }
        return lenis.scroll ?? wrapperEl.scrollTop;
      },
      getBoundingClientRect() {
        return wrapperEl.getBoundingClientRect();
      },
      pinType: "transform",
    });

    const tickerBinding = bindDemandSyncedLenisTicker(lenis, wrapperEl);
    wakeTickerRef.current = tickerBinding.wake;

    requestScrollTriggerRefresh(80);

    return () => {
      wakeTickerRef.current = null;
      tickerBinding.destroy();
      cleanupScrollerTriggers(wrapperEl);
      lenis.destroy();
      lenisRef.current = null;
      setLenisInstance(null);
      setScrollerEl(null);
    };
  }, [active, wrapperRef, contentRef]);

  useEffect(() => {
    if (!active) return;
    const wrapperEl = wrapperRef.current;
    if (!wrapperEl) return;
    if (lenisRef.current) {
      lenisRef.current.scrollTo(0, { immediate: true });
      lenisRef.current.resize();
    } else {
      wrapperEl.scrollTop = 0;
    }
    requestScrollTriggerRefresh(180);
  }, [active, refreshKey, wrapperRef]);

  const scrollTo = useCallback(
    (target: string | number | HTMLElement, options?: Partial<ScrollToOptions>) => {
      if (lenisRef.current) {
        wakeTickerRef.current?.();
        lenisRef.current.scrollTo(target, {
          offset: 0,
          ...options,
        });
      } else if (wrapperRef.current) {
        if (typeof target === "number") {
          wrapperRef.current.scrollTo({
            top: target,
            behavior: options?.immediate ? "auto" : "smooth",
          });
        } else {
          defaultScrollTo(target, options);
        }
      }
    },
    [wrapperRef],
  );

  const refreshScrollTrigger = useCallback(() => {
    lenisRef.current?.resize();
    requestScrollTriggerRefresh();
  }, []);

  const value = useMemo<SmoothScrollContextValue>(
    () => ({
      lenis: lenisInstance,
      scrollerElement: scrollerEl,
      scrollTo,
      refreshScrollTrigger,
    }),
    [lenisInstance, scrollerEl, scrollTo, refreshScrollTrigger],
  );

  return (
    <SmoothScrollContext.Provider value={value}>
      {children}
    </SmoothScrollContext.Provider>
  );
}
