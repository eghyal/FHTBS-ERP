import React, { useEffect, useRef } from "react";
import {
  gsap,
  useGSAP,
  prefersReducedMotion,
  observeOnceInView,
  requestScrollTriggerRefresh,
} from "@/utils/gsapSetup";
import { useSmoothScroll } from "@/shared/contexts/SmoothScrollContext";
import { cn } from "@/utils/format";

interface KpiCounterProps {
  value: number;
  formatter?: (val: number) => string;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  duration?: number;
  className?: string;
}

/**
 * GSAP-powered animated KPI counter driven by a shared per-scroller IntersectionObserver
 * (eliminates per-counter ScrollTrigger + matchMedia allocations) with tabular-nums stability.
 */
export const KpiCounter: React.FC<KpiCounterProps> = ({
  value,
  formatter,
  decimals = 0,
  prefix = "",
  suffix = "",
  duration = 0.85,
  className,
}) => {
  const spanRef = useRef<HTMLSpanElement | null>(null);
  const { scrollerElement } = useSmoothScroll();
  const prevValueRef = useRef<number>(0);
  const hasEnteredRef = useRef<boolean>(false);
  const tweenRef = useRef<gsap.core.Tween | null>(null);
  const formatterRef = useRef(formatter);
  formatterRef.current = formatter;

  const formatNum = (num: number): string => {
    const safe = Number.isFinite(num) ? num : 0;
    if (formatterRef.current) return `${prefix}${formatterRef.current(safe)}${suffix}`;
    const factor = Math.pow(10, decimals);
    const rounded = Math.round(safe * factor) / factor;
    return `${prefix}${decimals > 0 ? rounded.toFixed(decimals) : rounded}${suffix}`;
  };

  useEffect(() => {
    const el = spanRef.current;
    if (!el) return;

    const target = Number.isFinite(value) ? value : 0;
    const startVal = prevValueRef.current;

    if (prefersReducedMotion() || target === startVal) {
      el.textContent = formatNum(target);
      prevValueRef.current = target;
      return;
    }

    const runTween = () => {
      tweenRef.current?.kill();
      const obj = { val: prevValueRef.current };
      tweenRef.current = gsap.to(obj, {
        val: target,
        duration,
        ease: "power2.out",
        onUpdate: () => {
          if (spanRef.current) {
            spanRef.current.textContent = formatNum(obj.val);
          }
        },
        onComplete: () => {
          prevValueRef.current = target;
          if (spanRef.current) {
            spanRef.current.textContent = formatNum(target);
          }
          tweenRef.current = null;
        },
      });
    };

    if (hasEnteredRef.current) {
      runTween();
      return () => {
        tweenRef.current?.kill();
        tweenRef.current = null;
      };
    }

    const unobserve = observeOnceInView(
      el,
      scrollerElement,
      () => {
        hasEnteredRef.current = true;
        runTween();
      },
      "0px 0px -4% 0px",
    );

    return () => {
      unobserve();
      tweenRef.current?.kill();
      tweenRef.current = null;
    };
  }, [value, decimals, prefix, suffix, duration, scrollerElement]);

  return (
    <span ref={spanRef} className={cn("tabular-nums", className)}>
      {formatNum(value)}
    </span>
  );
};

interface ParallaxLayerProps {
  children?: React.ReactNode;
  speed?: number;
  className?: string;
  style?: React.CSSProperties;
  ariaHidden?: boolean;
}

/**
 * Desktop-only GPU-accelerated vertical parallax layer driven by GSAP ScrollTrigger scrub.
 * Promotes will-change only while actively scrubbing in viewport to keep GPU VRAM minimal.
 */
export const ParallaxLayer: React.FC<ParallaxLayerProps> = ({
  children,
  speed = -28,
  className,
  style,
  ariaHidden,
}) => {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const { scrollerElement } = useSmoothScroll();

  useGSAP(
    () => {
      const el = layerRef.current;
      if (!el) return;
      const mm = gsap.matchMedia();
      mm.add(
        "(min-width: 768px) and (prefers-reduced-motion: no-preference)",
        () => {
          gsap.fromTo(
            el,
            { y: -speed * 0.5 },
            {
              y: speed * 0.5,
              ease: "none",
              force3D: true,
              scrollTrigger: {
                trigger: el.parentElement || el,
                scroller: scrollerElement || undefined,
                start: "top bottom",
                end: "bottom top",
                scrub: 0.35,
                fastScrollEnd: true,
                onToggle: (self) => {
                  el.style.willChange = self.isActive ? "transform" : "auto";
                },
              },
            },
          );
          requestScrollTriggerRefresh(100);
        },
      );
      return () => {
        el.style.willChange = "auto";
        mm.revert();
      };
    },
    { scope: layerRef, dependencies: [speed, scrollerElement] },
  );

  return (
    <div
      ref={layerRef}
      className={className}
      style={style}
      aria-hidden={ariaHidden}
    >
      {children}
    </div>
  );
};

interface GsapRevealProps {
  children: React.ReactNode;
  y?: number;
  x?: number;
  scale?: number;
  delay?: number;
  duration?: number;
  className?: string;
}

/**
 * Viewport-triggered section / block reveal using GSAP + shared IntersectionObserver
 * with scroller awareness and reduced motion guard.
 */
export const GsapReveal: React.FC<GsapRevealProps> = ({
  children,
  y = 26,
  x = 0,
  scale = 1,
  delay = 0,
  duration = 0.65,
  className,
}) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const hasRevealedRef = useRef<boolean>(false);
  const { scrollerElement } = useSmoothScroll();

  useEffect(() => {
    const el = ref.current;
    if (!el || hasRevealedRef.current) return;

    if (prefersReducedMotion()) {
      hasRevealedRef.current = true;
      gsap.set(el, { clearProps: "all" });
      return;
    }

    gsap.set(el, { autoAlpha: 0, y, x, scale });

    let tween: gsap.core.Tween | null = null;
    const unobserve = observeOnceInView(
      el,
      scrollerElement,
      () => {
        if (hasRevealedRef.current) return;
        hasRevealedRef.current = true;
        tween = gsap.to(el, {
          autoAlpha: 1,
          y: 0,
          x: 0,
          scale: 1,
          duration,
          delay,
          ease: "power3.out",
          overwrite: "auto",
          clearProps: "transform,opacity,visibility",
        });
      },
      "0px 0px -8% 0px",
    );

    return () => {
      unobserve();
      tween?.kill();
    };
  }, [scrollerElement, y, x, scale, delay, duration]);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
};

interface StaggerBatchOptions {
  selector?: string;
  y?: number;
  duration?: number;
  stagger?: number;
  deps?: unknown[];
}

/**
 * Hook that runs staggered GSAP reveals on matching unrevealed children inside a container ref
 * via shared per-scroller IntersectionObserver + rAF batching (zero ScrollTrigger reflows).
 */
export function useStaggerBatch(
  containerRef: React.RefObject<HTMLElement | null>,
  {
    selector = "[data-gsap-card]",
    y = 22,
    duration = 0.52,
    stagger = 0.065,
    deps = [],
  }: StaggerBatchOptions = {},
) {
  const { scrollerElement } = useSmoothScroll();

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const allItems = Array.from(container.querySelectorAll<HTMLElement>(selector));
    const unrevealed = allItems.filter((el) => el.dataset.gsapRevealed !== "1");
    if (unrevealed.length === 0) return;

    if (prefersReducedMotion()) {
      unrevealed.forEach((el) => {
        el.dataset.gsapRevealed = "1";
      });
      gsap.set(unrevealed, { clearProps: "all" });
      return;
    }

    gsap.set(unrevealed, { autoAlpha: 0, y });

    let pendingBatch: HTMLElement[] = [];
    let batchRafId: number | null = null;
    const activeTweens: gsap.core.Tween[] = [];

    const flushBatch = () => {
      batchRafId = null;
      if (pendingBatch.length === 0) return;
      const batch = pendingBatch;
      pendingBatch = [];

      const tween = gsap.to(batch, {
        autoAlpha: 1,
        y: 0,
        duration,
        stagger,
        ease: "power3.out",
        overwrite: "auto",
        clearProps: "transform,opacity,visibility",
      });
      activeTweens.push(tween);
    };

    const unobservers = unrevealed.map((el) =>
      observeOnceInView(
        el,
        scrollerElement,
        () => {
          if (el.dataset.gsapRevealed === "1") return;
          el.dataset.gsapRevealed = "1";
          pendingBatch.push(el);
          if (batchRafId === null) {
            batchRafId = window.requestAnimationFrame(flushBatch);
          }
        },
        "0px 0px -6% 0px",
      ),
    );

    return () => {
      unobservers.forEach((fn) => fn());
      if (batchRafId !== null) {
        window.cancelAnimationFrame(batchRafId);
      }
      activeTweens.forEach((tw) => tw.kill());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollerElement, selector, y, duration, stagger, ...deps]);
}

interface GsapStatStringCounterProps {
  value: string;
  className?: string;
}

/**
 * Parses and animates the primary numeric token inside formatted CMS stat strings
 * (e.g. "60.000 M2 / Bln" or "K300 - K500" or "24 Jam") while keeping punctuation & formatting intact.
 */
export const GsapStatStringCounter: React.FC<GsapStatStringCounterProps> = ({
  value,
  className,
}) => {
  const spanRef = useRef<HTMLSpanElement | null>(null);
  const { scrollerElement } = useSmoothScroll();

  useEffect(() => {
    const el = spanRef.current;
    if (!el || !value) return;

    const match = value.match(/(\d[\d.,]*)/);
    if (!match || match.index === undefined) {
      el.textContent = value;
      return;
    }

    const rawToken = match[1];
    const prefix = value.slice(0, match.index);
    const suffix = value.slice(match.index + rawToken.length);

    const usesDotThousands = /^\d{1,3}(\.\d{3})+$/.test(rawToken);
    const usesCommaThousands = /^\d{1,3}(,\d{3})+$/.test(rawToken);
    const cleanNumericStr = usesDotThousands
      ? rawToken.replace(/\./g, "")
      : usesCommaThousands
        ? rawToken.replace(/,/g, "")
        : rawToken.replace(",", ".");
    const numericTarget = parseFloat(cleanNumericStr);

    if (!Number.isFinite(numericTarget) || numericTarget <= 0 || prefersReducedMotion()) {
      el.textContent = value;
      return;
    }

    const decimalPlaces =
      !usesDotThousands && !usesCommaThousands && cleanNumericStr.includes(".")
        ? cleanNumericStr.split(".")[1]?.length || 0
        : 0;

    const formatAnimated = (n: number) => {
      if (usesDotThousands) {
        return `${prefix}${Math.round(n)
          .toString()
          .replace(/\B(?=(\d{3})+(?!\d))/g, ".")}${suffix}`;
      }
      if (usesCommaThousands) {
        return `${prefix}${Math.round(n)
          .toString()
          .replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${suffix}`;
      }
      if (decimalPlaces > 0) {
        return `${prefix}${n.toFixed(decimalPlaces)}${suffix}`;
      }
      return `${prefix}${Math.round(n)}${suffix}`;
    };

    let tween: gsap.core.Tween | null = null;
    const unobserve = observeOnceInView(
      el,
      scrollerElement,
      () => {
        const tracker = { val: 0 };
        tween = gsap.to(tracker, {
          val: numericTarget,
          duration: 0.9,
          delay: 0.15,
          ease: "power2.out",
          onUpdate: () => {
            if (spanRef.current) {
              spanRef.current.textContent = formatAnimated(tracker.val);
            }
          },
          onComplete: () => {
            if (spanRef.current) {
              spanRef.current.textContent = value;
            }
          },
        });
      },
      "0px 0px -4% 0px",
    );

    return () => {
      unobserve();
      tween?.kill();
    };
  }, [value, scrollerElement]);

  return (
    <span ref={spanRef} className={cn("tabular-nums", className)}>
      {value}
    </span>
  );
};
