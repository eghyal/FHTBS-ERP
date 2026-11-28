import React, { useState, useEffect, useRef, useCallback } from "react";
import { motion, AnimatePresence } from "motion/react";
import { ChevronUp } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { useMusicPlayer } from "@/contexts/MusicPlayerContext";
import { OverviewMusicPlayer } from "@/components/erp/music/OverviewMusicPlayer";
import { OverviewCalendarNotes } from "@/components/erp/calendar/OverviewCalendarNotes";

export type OverviewTopHubStage = "HIDDEN" | "COMPACT" | "EXPANDED";

export const OverviewTopHub: React.FC = () => {
  const { isDark } = useTheme();
  const { setPasswordPromptRoom } = useMusicPlayer();
  const [hubStage, setHubStage] = useState<OverviewTopHubStage>("HIDDEN");

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const hubStageRef = useRef<OverviewTopHubStage>(hubStage);
  hubStageRef.current = hubStage;
  const atTopReadyRef = useRef(true);
  const arrivedAtTopAtMsRef = useRef(0);
  const lastToggleAtMsRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);

  const setStage = useCallback(
    (next: OverviewTopHubStage) => {
      hubStageRef.current = next;
      setHubStage(next);
      if (next === "HIDDEN") {
        setPasswordPromptRoom(null);
      }
    },
    [setPasswordPromptRoom],
  );

  // Coordinated top scroll-up / overscroll reveal detector (HIDDEN -> COMPACT -> EXPANDED).
  // Exiting TopHub is handled strictly by the Close button so scrolling down works freely everywhere.
  useEffect(() => {
    const scrollContainer =
      (anchorRef.current?.closest("main") as HTMLElement | null) || null;
    const eventTarget: HTMLElement | Window = scrollContainer || window;

    const getScrollTop = (): number => {
      if (scrollContainer) return scrollContainer.scrollTop;
      return window.scrollY || document.documentElement.scrollTop || 0;
    };

    if (getScrollTop() <= 2) {
      atTopReadyRef.current = true;
      arrivedAtTopAtMsRef.current = Date.now() - 350;
    } else {
      atTopReadyRef.current = false;
      arrivedAtTopAtMsRef.current = 0;
    }

    const handleScroll = () => {
      const top = getScrollTop();
      if (top > 18) {
        atTopReadyRef.current = false;
      } else if (top <= 2) {
        if (!atTopReadyRef.current) {
          atTopReadyRef.current = true;
          arrivedAtTopAtMsRef.current = Date.now();
        }
      }
    };

    const handleWheel = (e: WheelEvent) => {
      const top = getScrollTop();
      const now = Date.now();

      if (now - lastToggleAtMsRef.current < 340) return;

      // Upward scroll at top of dashboard steps HIDDEN -> COMPACT -> EXPANDED
      if (e.deltaY < -8) {
        if (
          top <= 2 &&
          atTopReadyRef.current &&
          now - arrivedAtTopAtMsRef.current >= 220
        ) {
          if (hubStageRef.current === "HIDDEN") {
            lastToggleAtMsRef.current = now;
            setStage("COMPACT");
          } else if (hubStageRef.current === "COMPACT") {
            lastToggleAtMsRef.current = now;
            setStage("EXPANDED");
          }
        }
      }
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        touchStartYRef.current = e.touches[0].clientY;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (touchStartYRef.current === null || e.touches.length !== 1) return;
      const deltaPullDown = e.touches[0].clientY - touchStartYRef.current;
      const top = getScrollTop();
      const now = Date.now();

      if (now - lastToggleAtMsRef.current < 380) return;

      if (
        deltaPullDown > 36 &&
        top <= 2 &&
        atTopReadyRef.current &&
        now - arrivedAtTopAtMsRef.current >= 220
      ) {
        if (hubStageRef.current === "HIDDEN") {
          lastToggleAtMsRef.current = now;
          touchStartYRef.current = null;
          setStage("COMPACT");
        } else if (hubStageRef.current === "COMPACT") {
          lastToggleAtMsRef.current = now;
          touchStartYRef.current = null;
          setStage("EXPANDED");
        }
      }
    };

    const handleTouchEnd = () => {
      touchStartYRef.current = null;
    };

    eventTarget.addEventListener("scroll", handleScroll, { passive: true });
    eventTarget.addEventListener("wheel", handleWheel as EventListener, {
      passive: true,
    });
    eventTarget.addEventListener("touchstart", handleTouchStart as EventListener, {
      passive: true,
    });
    eventTarget.addEventListener("touchmove", handleTouchMove as EventListener, {
      passive: true,
    });
    eventTarget.addEventListener("touchend", handleTouchEnd, { passive: true });

    return () => {
      eventTarget.removeEventListener("scroll", handleScroll);
      eventTarget.removeEventListener("wheel", handleWheel as EventListener);
      eventTarget.removeEventListener(
        "touchstart",
        handleTouchStart as EventListener,
      );
      eventTarget.removeEventListener(
        "touchmove",
        handleTouchMove as EventListener,
      );
      eventTarget.removeEventListener("touchend", handleTouchEnd);
    };
  }, [setStage]);

  return (
    <div ref={anchorRef} className="w-full">
      <AnimatePresence initial={false}>
        {hubStage !== "HIDDEN" && (
          <motion.div
            key="overview-top-hub-shell"
            initial={{ opacity: 0, height: 0, y: -12 }}
            animate={{ opacity: 1, height: "auto", y: 0 }}
            exit={{ opacity: 0, height: 0, y: -10 }}
            transition={{
              height: { duration: 0.36, ease: [0.22, 1, 0.36, 1] },
              opacity: { duration: 0.24, ease: "easeOut" },
              y: { duration: 0.32, ease: [0.22, 1, 0.36, 1] },
            }}
            className="overflow-hidden mb-4 sm:mb-5"
          >
            <div className="max-w-[960px] mx-auto relative">
              <div className="relative z-10 grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                <OverviewMusicPlayer
                  stage={hubStage}
                  onRequestExpand={() => setStage("EXPANDED")}
                />
                <OverviewCalendarNotes stage={hubStage} />
              </div>

              <div className="relative z-30 flex items-center justify-center -mt-5 pb-1.5 pointer-events-none">
                <motion.button
                  type="button"
                  onClick={() => setStage("HIDDEN")}
                  animate={{ y: [0, -4, 0] }}
                  transition={{
                    duration: 2.4,
                    repeat: Infinity,
                    ease: "easeInOut",
                  }}
                  className={`tophub-close-btn ${
                    isDark ? "tophub-close-btn--dark" : "tophub-close-btn--light"
                  } pointer-events-auto w-11 h-11 rounded-full border-0 shadow-lg inline-flex items-center justify-center transition-[opacity,background-color,box-shadow] duration-200 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stone-400`}
                  aria-label="Close Music and Calendar Hub"
                  title="Close Music & Calendar Hub"
                >
                  <ChevronUp className="w-5 h-5 stroke-[2.25]" />
                </motion.button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
