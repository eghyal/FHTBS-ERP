import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(ScrollTrigger, useGSAP);

if (typeof window !== "undefined") {
  ScrollTrigger.config({
    ignoreMobileResize: true,
    limitCallbacks: true,
  });
  // Preserve frame-spike protection so heavy React commits never freeze or overdrive animations
  gsap.ticker.lagSmoothing(500, 33);
}

let cachedReducedMotionQuery: MediaQueryList | null = null;

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  if (!cachedReducedMotionQuery) {
    cachedReducedMotionQuery = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );
  }
  return cachedReducedMotionQuery.matches;
}

let refreshTimerId: number | null = null;
let refreshRafId: number | null = null;

/**
 * Coalesced ScrollTrigger.refresh scheduler.
 * Deduplicates rapid mount/resize/data-load calls into a single layout read after settle,
 * and skips work entirely when no active ScrollTriggers exist.
 */
export function requestScrollTriggerRefresh(delayMs = 120): void {
  if (typeof window === "undefined") return;
  if (refreshTimerId !== null) {
    window.clearTimeout(refreshTimerId);
  }
  if (refreshRafId !== null) {
    window.cancelAnimationFrame(refreshRafId);
    refreshRafId = null;
  }

  refreshTimerId = window.setTimeout(() => {
    refreshTimerId = null;
    if (ScrollTrigger.getAll().length === 0) return;
    refreshRafId = window.requestAnimationFrame(() => {
      refreshRafId = null;
      if (ScrollTrigger.getAll().length > 0) {
        ScrollTrigger.refresh();
      }
    });
  }, delayMs);
}

export function cleanupScrollerTriggers(scrollerEl: HTMLElement | null): void {
  if (typeof window === "undefined" || !scrollerEl) return;
  ScrollTrigger.getAll().forEach((trigger) => {
    if (trigger.scroller === scrollerEl) {
      trigger.kill();
    }
  });
  try {
    ScrollTrigger.scrollerProxy(scrollerEl, undefined as any);
  } catch {
    // Ignore if already removed
  }
}

interface SharedObserverPool {
  observer: IntersectionObserver;
  callbacks: WeakMap<Element, () => void>;
}

const rootObserverPools = new Map<string, SharedObserverPool>();
const elementObserverPools = new WeakMap<
  HTMLElement,
  Map<string, SharedObserverPool>
>();

function getObserverPool(
  scroller: HTMLElement | null,
  rootMargin = "0px 0px -4% 0px",
): SharedObserverPool | null {
  if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") {
    return null;
  }

  let mapForScroller: Map<string, SharedObserverPool>;
  if (scroller) {
    let existingMap = elementObserverPools.get(scroller);
    if (!existingMap) {
      existingMap = new Map<string, SharedObserverPool>();
      elementObserverPools.set(scroller, existingMap);
    }
    mapForScroller = existingMap;
  } else {
    mapForScroller = rootObserverPools;
  }

  let pool = mapForScroller.get(rootMargin);
  if (!pool) {
    const callbacks = new WeakMap<Element, () => void>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          if (!entry.isIntersecting) continue;
          const cb = callbacks.get(entry.target);
          callbacks.delete(entry.target);
          observer.unobserve(entry.target);
          if (cb) cb();
        }
      },
      {
        root: scroller || null,
        rootMargin,
        threshold: 0.01,
      },
    );
    pool = { observer, callbacks };
    mapForScroller.set(rootMargin, pool);
  }
  return pool;
}

/**
 * Observes an element once using a shared per-scroller IntersectionObserver.
 * Eliminates dozens/hundreds of ScrollTrigger geometry bounds calculations.
 */
export function observeOnceInView(
  el: Element,
  scroller: HTMLElement | null,
  onEnter: () => void,
  rootMargin = "0px 0px -4% 0px",
): () => void {
  const pool = getObserverPool(scroller, rootMargin);
  if (!pool) {
    onEnter();
    return () => {};
  }

  pool.callbacks.set(el, onEnter);
  pool.observer.observe(el);

  return () => {
    pool.callbacks.delete(el);
    pool.observer.unobserve(el);
  };
}

export { gsap, ScrollTrigger, useGSAP };
