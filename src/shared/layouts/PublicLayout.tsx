import React, { useState, useRef, useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Menu,
  X,
  ChevronDown,
  Database,
  Users,
  ArrowRight,
  Home,
  Store,
  Briefcase,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/utils/format";
import {
  DEFAULT_PUBLIC_CMS,
  extractScenePaletteFromImage,
  formatAsciiAnnouncementSegments,
  harmonizeScenePalette,
  isAnnualEventActive,
  mergePublicCms,
  PublicCmsConfig,
} from "@/constants/cmsDefaults";
import {
  broadcastCmsUpdate,
  getLatestCmsSnapshot,
  recordServerCmsSnapshot,
  subscribeToCmsUpdates,
} from "@/utils/cmsLiveSync";

let cachedPublicCms: PublicCmsConfig | null = null;
const cmsListeners = new Set<(cms: PublicCmsConfig) => void>();
const verifiedOrnamentPalettes = new Map<
  string,
  { primary: string; secondary: string; surfaceTint: string; badgeText: string }
>();

export function usePublicCmsConfig(
  override?: Partial<PublicCmsConfig> | null,
): PublicCmsConfig {
  const [cms, setCms] = useState<PublicCmsConfig>(() => {
    if (override) return mergePublicCms(override);
    const liveSnap = getLatestCmsSnapshot<Partial<PublicCmsConfig>>("public");
    if (liveSnap) {
      const merged = mergePublicCms(liveSnap);
      cachedPublicCms = merged;
      return merged;
    }
    return cachedPublicCms || DEFAULT_PUBLIC_CMS;
  });

  useEffect(() => {
    if (override) {
      setCms(mergePublicCms(override));
      return;
    }
    const listener = (updated: PublicCmsConfig) => setCms(updated);
    cmsListeners.add(listener);

    const unsubscribeLive = subscribeToCmsUpdates<Partial<PublicCmsConfig>>(
      "public",
      (data) => {
        const merged = mergePublicCms(data);
        cachedPublicCms = merged;
        cachedFooterCms = data;
        setCms(merged);
      },
    );

    const liveSnap = getLatestCmsSnapshot<Partial<PublicCmsConfig>>("public");
    if (liveSnap) {
      const merged = mergePublicCms(liveSnap);
      cachedPublicCms = merged;
      setCms(merged);
    }

    let mounted = true;
    fetch("/api/cms/public", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then(async (data) => {
        if (mounted && data && typeof data === "object") {
          let merged = mergePublicCms(data);
          // Self-heal auto-theme palette if an uploaded ornament banner exists
          if (merged.event_scene_auto_theme && merged.event_ornament_url) {
            const cachedPal = verifiedOrnamentPalettes.get(merged.event_ornament_url);
            if (cachedPal) {
              merged = {
                ...merged,
                event_primary_color: cachedPal.primary,
                event_secondary_color: cachedPal.secondary,
                event_surface_tint: cachedPal.surfaceTint,
                event_badge_text_color: cachedPal.badgeText,
              };
            } else {
              try {
                const extracted = await extractScenePaletteFromImage(merged.event_ornament_url);
                verifiedOrnamentPalettes.set(merged.event_ornament_url, extracted);
                merged = {
                  ...merged,
                  event_primary_color: extracted.primary,
                  event_secondary_color: extracted.secondary,
                  event_surface_tint: extracted.surfaceTint,
                  event_badge_text_color: extracted.badgeText,
                };
              } catch {
                // ignore CORS on external non-data URLs
              }
            }
          }
          if (mounted) {
            cachedPublicCms = merged;
            recordServerCmsSnapshot("public", merged);
            setCms(merged);
          }
        }
      })
      .catch(() => {});

    return () => {
      mounted = false;
      cmsListeners.delete(listener);
      unsubscribeLive();
    };
  }, [override]);

  return override ? mergePublicCms(override) : cms;
}

export function PublicTopExperience({
  cmsOverride,
  extraAnnouncementText,
  previewMode = false,
}: {
  cmsOverride?: Partial<PublicCmsConfig> | null;
  extraAnnouncementText?: string;
  previewMode?: boolean;
}) {
  const cms = usePublicCmsConfig(cmsOverride);
  const eventActive = isAnnualEventActive(cms);
  const sceneThemeActive = eventActive && cms.event_scene_auto_theme;

  const harmonizedPalette = sceneThemeActive
    ? harmonizeScenePalette({
        primary: cms.event_primary_color || "#27272a",
        secondary: cms.event_secondary_color || "#18181b",
        surfaceTint: cms.event_surface_tint || "#f4f4f5",
        badgeText: cms.event_badge_text_color || "#262626",
      })
    : {
        primary: "#b02524",
        secondary: "#8e1d1c",
        surfaceTint: "#fff1f2",
        badgeText: "#8e1d1c",
      };

  const primaryColor = harmonizedPalette.primary;
  const secondaryColor = harmonizedPalette.secondary;
  const surfaceTint = harmonizedPalette.surfaceTint;
  const badgeTextColor = harmonizedPalette.badgeText;

  useEffect(() => {
    if (previewMode) return;
    const root = document.documentElement;
    if (sceneThemeActive) {
      root.setAttribute("data-public-scene", "active");
      root.style.setProperty("--scene-primary", primaryColor);
      root.style.setProperty("--scene-secondary", secondaryColor);
      root.style.setProperty("--scene-surface", surfaceTint);
      root.style.setProperty("--scene-badge-text", badgeTextColor);
    } else {
      root.removeAttribute("data-public-scene");
      root.style.removeProperty("--scene-primary");
      root.style.removeProperty("--scene-secondary");
      root.style.removeProperty("--scene-surface");
      root.style.removeProperty("--scene-badge-text");
    }
    return () => {
      if (!previewMode) {
        root.removeAttribute("data-public-scene");
      }
    };
  }, [
    sceneThemeActive,
    primaryColor,
    secondaryColor,
    surfaceTint,
    badgeTextColor,
    previewMode,
  ]);

  const combinedAnnouncementText = [
    cms.announcement_text,
    extraAnnouncementText,
  ]
    .filter(Boolean)
    .join(" · ");

  const segments = formatAsciiAnnouncementSegments(
    combinedAnnouncementText,
    cms.announcement_ascii_style || "industrial",
  );

  const marqueeDuration =
    cms.announcement_speed === "fast"
      ? "20s"
      : cms.announcement_speed === "slow"
        ? "45s"
        : "30s";

  const cleanWaNumber = (cms.whatsapp_number || "6281111113993").replace(
    /[^0-9]/g,
    "",
  );
  const ornamentHeight = Math.max(
    56,
    Math.min(160, Number(cms.event_ornament_height) || 88),
  );
  const ornamentPosX =
    typeof cms.event_ornament_pos_x === "number" && !isNaN(cms.event_ornament_pos_x)
      ? cms.event_ornament_pos_x
      : 50;
  const ornamentPosY =
    typeof cms.event_ornament_pos_y === "number" && !isNaN(cms.event_ornament_pos_y)
      ? cms.event_ornament_pos_y
      : 50;

  const alphaMaskStyle: React.CSSProperties = {
    WebkitMaskImage:
      "linear-gradient(180deg, rgba(0,0,0,1) 0%, rgba(0,0,0,0.95) 55%, rgba(0,0,0,0.45) 82%, rgba(0,0,0,0) 100%)",
    maskImage:
      "linear-gradient(180deg, rgba(0,0,0,1) 0%, rgba(0,0,0,0.95) 55%, rgba(0,0,0,0.45) 82%, rgba(0,0,0,0) 100%)",
  };

  return (
    <div className="w-full relative z-40">
      <style>{`
        @keyframes publicAsciiMarquee {
          0% { transform: translateX(0%); }
          100% { transform: translateX(-50%); }
        }
        .animate-public-ascii-marquee {
          display: flex;
          width: max-content;
          animation: publicAsciiMarquee ${marqueeDuration} linear infinite;
        }
        .animate-public-ascii-marquee:hover {
          animation-play-state: paused;
        }
        ${
          sceneThemeActive
            ? `
          html[data-public-scene="active"] .bg-\\[\\#b02524\\] {
            background-color: ${primaryColor} !important;
          }
          html[data-public-scene="active"] .hover\\:bg-\\[\\#b02524\\]:hover,
          html[data-public-scene="active"] .hover\\:bg-\\[\\#8e1d1c\\]:hover,
          html[data-public-scene="active"] .hover\\:bg-\\[\\#961f1e\\]:hover,
          html[data-public-scene="active"] .hover\\:bg-\\[\\#8d1d1c\\]:hover,
          html[data-public-scene="active"] .hover\\:bg-red-800:hover {
            background-color: ${secondaryColor} !important;
          }
          html[data-public-scene="active"] .text-\\[\\#b02524\\],
          html[data-public-scene="active"] .hover\\:text-\\[\\#b02524\\]:hover,
          html[data-public-scene="active"] .group:hover .group-hover\\:text-\\[\\#b02524\\] {
            color: ${primaryColor} !important;
          }
          html[data-public-scene="active"] .fill-\\[\\#b02524\\] {
            fill: ${primaryColor} !important;
          }
          html[data-public-scene="active"] .border-\\[\\#b02524\\],
          html[data-public-scene="active"] .hover\\:border-\\[\\#b02524\\]:hover {
            border-color: ${primaryColor} !important;
          }
          html[data-public-scene="active"] .from-\\[\\#b02524\\] {
            --tw-gradient-from: ${primaryColor} var(--tw-gradient-from-position) !important;
          }
          html[data-public-scene="active"] .via-\\[\\#961f1e\\] {
            --tw-gradient-via: ${secondaryColor} var(--tw-gradient-via-position) !important;
          }
          html[data-public-scene="active"] .to-\\[\\#8d1d1c\\]\\/95,
          html[data-public-scene="active"] .to-\\[\\#8e1d1c\\],
          html[data-public-scene="active"] .to-red-600 {
            --tw-gradient-to: ${secondaryColor} var(--tw-gradient-to-position) !important;
          }
          html[data-public-scene="active"] .bg-rose-50,
          html[data-public-scene="active"] .bg-red-50\\/90,
          html[data-public-scene="active"] .bg-\\[\\#b02524\\]\\/10 {
            background-color: ${surfaceTint} !important;
          }
          html[data-public-scene="active"] .text-rose-700,
          html[data-public-scene="active"] .text-red-700 {
            color: ${badgeTextColor} !important;
          }
          html[data-public-scene="active"] .text-red-200 {
            color: ${primaryColor}38 !important;
          }
          html[data-public-scene="active"] .border-rose-200,
          html[data-public-scene="active"] .border-red-200\\/80,
          html[data-public-scene="active"] .border-\\[\\#b02524\\]\\/20 {
            border-color: ${primaryColor}30 !important;
          }
        `
            : ""
        }
      `}</style>

      {/* 1. TOP ANNOUNCEMENT BAR (Mineral Stone Strip, Crisp Mono Event Tag & Readable Ticker) */}
      {cms.announcement_enabled && combinedAnnouncementText && (
        <div
          className="text-stone-800 border-b border-stone-200/80 py-2 px-3 sm:px-6 overflow-hidden relative z-20"
          style={{
            fontFamily:
              "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif",
            background: sceneThemeActive
              ? `linear-gradient(180deg, #F5F5F4 0%, ${surfaceTint}85 100%)`
              : "#F5F5F4",
          }}
        >
          <div className="max-w-[1400px] mx-auto flex items-center justify-between gap-4 relative">
            {eventActive && cms.event_name && (
              <div className="hidden sm:inline-flex items-center border-r border-stone-300/90 pr-3.5 shrink-0 z-20">
                <span
                  className="font-mono text-[11px] font-bold tracking-[0.14em] uppercase"
                  style={{ color: badgeTextColor }}
                >
                  {cms.event_name}
                </span>
              </div>
            )}

            <div className="flex-1 overflow-hidden relative">
              <div
                className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-[#F5F5F4] to-transparent z-10"
                aria-hidden="true"
              />
              <div
                className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-[#F5F5F4] to-transparent z-10"
                aria-hidden="true"
              />
              <div className="animate-public-ascii-marquee items-center">
                {[0, 1, 2].map((repeatIndex) => (
                  <div
                    key={repeatIndex}
                    className="flex items-center shrink-0"
                    aria-hidden={repeatIndex > 0}
                  >
                    {segments.map((seg, idx) => (
                      <div key={idx} className="inline-flex items-center">
                        <span className="mx-3.5 font-mono text-xs md:text-[13px] font-medium select-none text-stone-400">
                          {seg.separator}
                        </span>
                        <span className="text-xs md:text-[13px] font-semibold tracking-tight text-stone-800 whitespace-nowrap">
                          {seg.text}
                        </span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            {cms.announcement_cta_label && (
              <a
                href={
                  cms.announcement_cta_link || `https://wa.me/${cleanWaNumber}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="public-focus-ring inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold text-white transition-opacity hover:opacity-90 shrink-0 z-20 whitespace-nowrap"
                style={{ backgroundColor: primaryColor }}
              >
                <span>{cms.announcement_cta_label}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>
      )}

      {/* 2. ANNUAL EVENT ORNAMENT BANNER (Auto Proportional 16:2 Ratio + Seamless Atmospheric Mist Transition) */}
      {eventActive && cms.event_ornament_url && (
        <div
          className="w-full aspect-[16/2] min-h-[68px] max-h-[260px] relative overflow-visible"
          style={{
            aspectRatio: "16 / 2",
            background: `linear-gradient(180deg, ${primaryColor}18 0%, ${surfaceTint}D9 62%, ${surfaceTint}66 100%)`,
          }}
        >
          {/* Continuous Atmospheric Backdrop Glow extending behind the navbar & top of page */}
          <div
            className="pointer-events-none absolute inset-x-0 -top-2 -bottom-16 z-0"
            style={{
              background: `radial-gradient(ellipse 90% 100% at 50% 0%, ${primaryColor}22 0%, ${surfaceTint}D9 54%, rgba(245, 245, 244, 0) 100%)`,
            }}
            aria-hidden="true"
          />

          {/* Ornament Image Layer with Seamless Multi-Stop Alpha Mask */}
          <div
            className="w-full h-full relative z-10 overflow-hidden"
            style={alphaMaskStyle}
          >
            {cms.event_ornament_fit === "repeat-x" ? (
              <div
                className="w-full h-full bg-repeat-x"
                style={{
                  backgroundImage: `url("${cms.event_ornament_url}")`,
                  backgroundSize: "auto 100%",
                  backgroundPosition: `${ornamentPosX}% ${ornamentPosY}%`,
                }}
                role="img"
                aria-label={cms.event_name || "Annual Event Ornament Banner"}
              />
            ) : (
              <img
                src={cms.event_ornament_url}
                alt={cms.event_name || "Annual Event Ornament Banner"}
                className={cn(
                  "w-full h-full select-none pointer-events-none",
                  cms.event_ornament_fit === "contain"
                    ? "object-contain"
                    : "object-cover",
                )}
                style={{
                  objectPosition:
                    cms.event_ornament_fit === "contain"
                      ? "center"
                      : `${ornamentPosX}% ${ornamentPosY}%`,
                }}
                referrerPolicy="no-referrer"
                crossOrigin="anonymous"
              />
            )}
          </div>

          {/* Soft Feather Mist into Header so no hard border is ever visible */}
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-12 z-10"
            style={{
              background: `linear-gradient(180deg, rgba(255,255,255,0) 0%, ${surfaceTint}95 65%, ${surfaceTint}E6 100%)`,
            }}
            aria-hidden="true"
          />
        </div>
      )}
    </div>
  );
}

export function PublicHeader({
  cmsOverride,
}: {
  cmsOverride?: Partial<PublicCmsConfig> | null;
} = {}) {
  const location = useLocation();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isOpOpen, setIsOpOpen] = useState(false);
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const opDropdownRef = useRef<HTMLDivElement>(null);
  const hoverOpenedAtRef = useRef<number>(0);
  const cms = usePublicCmsConfig(cmsOverride);
  const eventActive = isAnnualEventActive(cms);
  const sceneThemeActive = eventActive && cms.event_scene_auto_theme;
  const harmonized = sceneThemeActive
    ? harmonizeScenePalette({
        primary: cms.event_primary_color || "#047857",
        secondary: cms.event_secondary_color || "#b45309",
        surfaceTint: cms.event_surface_tint || "#ecfdf5",
        badgeText: cms.event_badge_text_color || "#065f46",
      })
    : {
        primary: "#b02524",
        secondary: "#8e1d1c",
        surfaceTint: "#fff1f2",
        badgeText: "#8e1d1c",
      };

  const activeAccent = harmonized.primary;
  const activeSurfaceTint = harmonized.surfaceTint;
  const activeBadgeText = harmonized.badgeText;

  useEffect(() => {
    setIsMobileMenuOpen(false);
    setIsOpOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!isOpOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (opDropdownRef.current && !opDropdownRef.current.contains(e.target as Node)) {
        setIsOpOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [isOpOpen]);

  const handleMouseEnter = () => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (!isOpOpen) {
      hoverOpenedAtRef.current = Date.now();
    }
    setIsOpOpen(true);
  };

  const handleMouseLeave = () => {
    timeoutRef.current = setTimeout(() => {
      setIsOpOpen(false);
    }, 300); // 300ms robust delay
  };

  const handleOpButtonClick = () => {
    // Prevent mouseenter + immediate click from toggling the newly opened menu closed
    if (isOpOpen && Date.now() - hoverOpenedAtRef.current < 450) {
      hoverOpenedAtRef.current = 0;
      return;
    }
    setIsOpOpen((prev) => !prev);
  };

  return (
    <>
      <PublicTopExperience cmsOverride={cmsOverride} />

      {isMobileMenuOpen && (
        <div
          className="md:hidden fixed inset-0 bg-stone-900/15 backdrop-blur-[1px] z-40"
          onClick={() => setIsMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      <header
        className="backdrop-blur-md border-b border-stone-200/90 sticky top-0 z-50 flex-none h-[72px] transition-colors duration-300"
        style={{
          background:
            eventActive && cms.event_ornament_url
              ? `linear-gradient(180deg, ${activeSurfaceTint}BA 0%, rgba(255,255,255,0.92) 100%)`
              : "rgba(255, 255, 255, 0.92)",
        }}
      >
        {/* 3-Zone Top Bar Contract: Brand — Nav Links — 1 Primary Action */}
        <div className="container mx-auto px-4 lg:px-8 h-full flex justify-between items-center gap-6 lg:gap-8 max-w-[1400px] relative z-10">
          {/* Zone 1: Brand Identity */}
          <Link
            to="/"
            className="public-focus-ring flex items-center gap-2.5 hover:opacity-90 transition-opacity shrink-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b02524]/30"
          >
            <img
              src="/logo.png"
              alt="Paving Joss Logo"
              width={36}
              height={36}
              decoding="async"
              className="h-8 md:h-9 w-auto object-contain shrink-0"
              referrerPolicy="no-referrer"
              crossOrigin="anonymous"
            />
            <span className="font-sans text-lg md:text-[21px] font-extrabold text-stone-900 tracking-[-0.03em] leading-none whitespace-nowrap">
              Paving Joss
            </span>
            {eventActive && cms.event_name && (
              <span
                className="hidden xl:inline-flex items-center border-l border-stone-300 pl-3 ml-1 text-[10px] font-mono font-semibold uppercase tracking-[0.14em] leading-none whitespace-nowrap"
                style={{ color: activeBadgeText }}
              >
                {cms.event_name}
              </span>
            )}
          </Link>

          {/* Zone 2: Clean Horizontal Navigation Links with Icons */}
          <nav
            aria-label="Navigasi utama"
            className="hidden md:flex items-center gap-7 lg:gap-8 font-sans"
          >
            <Link
              to="/"
              data-active={location.pathname === "/" ? "true" : "false"}
              className={cn(
                "public-nav-link public-focus-ring relative inline-flex items-center gap-2 py-1.5 px-1 text-[13.5px] whitespace-nowrap shrink-0 transition-all rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b02524]/30 group",
                location.pathname === "/"
                  ? "text-[#b02524] font-semibold after:content-[''] after:absolute after:inset-x-0 after:-bottom-0.5 after:h-[2px] after:bg-[#b02524] after:rounded-full"
                  : "text-stone-600 font-medium hover:text-stone-950",
              )}
            >
              <Home
                className={cn(
                  "w-4 h-4 shrink-0 transition-colors",
                  location.pathname === "/"
                    ? "text-[#b02524]"
                    : "text-stone-400 group-hover:text-stone-700",
                )}
              />
              <span>Beranda</span>
            </Link>
            <Link
              to="/careers"
              data-active={location.pathname === "/careers" ? "true" : "false"}
              className={cn(
                "public-nav-link public-focus-ring relative inline-flex items-center gap-2 py-1.5 px-1 text-[13.5px] whitespace-nowrap shrink-0 transition-all rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b02524]/30 group",
                location.pathname === "/careers"
                  ? "text-[#b02524] font-semibold after:content-[''] after:absolute after:inset-x-0 after:-bottom-0.5 after:h-[2px] after:bg-[#b02524] after:rounded-full"
                  : "text-stone-600 font-medium hover:text-stone-950",
              )}
            >
              <Briefcase
                className={cn(
                  "w-4 h-4 shrink-0 transition-colors",
                  location.pathname === "/careers"
                    ? "text-[#b02524]"
                    : "text-stone-400 group-hover:text-stone-700",
                )}
              />
              <span>Karir</span>
            </Link>
            <Link
              to="/shop"
              data-active={location.pathname === "/shop" ? "true" : "false"}
              className={cn(
                "public-nav-link public-focus-ring relative inline-flex items-center gap-2 py-1.5 px-1 text-[13.5px] whitespace-nowrap shrink-0 transition-all rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b02524]/30 group",
                location.pathname === "/shop"
                  ? "text-[#b02524] font-semibold after:content-[''] after:absolute after:inset-x-0 after:-bottom-0.5 after:h-[2px] after:bg-[#b02524] after:rounded-full"
                  : "text-stone-600 font-medium hover:text-stone-950",
              )}
            >
              <Store
                className={cn(
                  "w-4 h-4 shrink-0 transition-colors",
                  location.pathname === "/shop"
                    ? "text-[#b02524]"
                    : "text-stone-400 group-hover:text-stone-700",
                )}
              />
              <span>Toko Pabrik</span>
            </Link>
          </nav>

          {/* Zone 3: Primary Action + Mobile Trigger */}
          <div className="flex items-center gap-2 shrink-0">
            <div
              ref={opDropdownRef}
              className="hidden md:block relative"
              onMouseEnter={handleMouseEnter}
              onMouseLeave={handleMouseLeave}
            >
              <button
                type="button"
                onClick={handleOpButtonClick}
                aria-expanded={isOpOpen}
                aria-haspopup="menu"
                className={cn(
                  "public-focus-ring flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-semibold tracking-normal transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 border select-none",
                  isOpOpen
                    ? "bg-stone-100 border-stone-300 text-stone-900 shadow-xs"
                    : "bg-white hover:bg-stone-50 border-stone-200 hover:border-stone-300 text-stone-700 hover:text-stone-950 shadow-2xs",
                )}
              >
                <ShieldCheck
                  className={cn(
                    "w-4 h-4 shrink-0 transition-colors",
                    isOpOpen ? "text-[#b02524]" : "text-stone-500",
                  )}
                />
                <span className="font-sans font-semibold">Portal Operasional</span>
                <ChevronDown
                  className={cn(
                    "w-3.5 h-3.5 text-stone-400 transition-transform duration-200",
                    isOpOpen && "rotate-180",
                  )}
                />
              </button>

              <div
                className={cn(
                  "absolute top-full right-0 pt-2 w-48 transition-all duration-150 z-50",
                  isOpOpen
                    ? "opacity-100 pointer-events-auto translate-y-0"
                    : "opacity-0 pointer-events-none -translate-y-1",
                )}
              >
                <div
                  role="menu"
                  className="bg-white/95 backdrop-blur-md border border-stone-200/90 rounded-xl shadow-lg shadow-stone-900/5 p-1.5 flex flex-col gap-0.5"
                >
                  <Link
                    to="/login"
                    role="menuitem"
                    onClick={() => setIsOpOpen(false)}
                    className="public-focus-ring flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-stone-700 hover:text-stone-950 hover:bg-stone-50 transition-colors group/link"
                  >
                    <Database className="w-4 h-4 text-stone-400 group-hover/link:text-[#b02524] transition-colors shrink-0" />
                    <span className="font-sans">Portal ERP</span>
                  </Link>

                  <div className="h-px bg-stone-100 my-0.5" />

                  <Link
                    to="/hr-login"
                    role="menuitem"
                    onClick={() => setIsOpOpen(false)}
                    className="public-focus-ring flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-stone-700 hover:text-stone-950 hover:bg-stone-50 transition-colors group/link"
                  >
                    <Users className="w-4 h-4 text-stone-400 group-hover/link:text-emerald-700 transition-colors shrink-0" />
                    <span className="font-sans">Portal SDM</span>
                  </Link>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
              className="public-focus-ring md:hidden inline-flex items-center justify-center min-w-[44px] min-h-[44px] text-stone-700 hover:text-stone-950 hover:bg-stone-100 rounded-lg transition-colors"
              aria-label="Buka menu navigasi"
              aria-expanded={isMobileMenuOpen}
            >
              {isMobileMenuOpen ? (
                <X className="w-5 h-5" />
              ) : (
                <Menu className="w-5 h-5" />
              )}
            </button>
          </div>
        </div>

        {/* Seamless Bottom Gradient Bridge into Public Page */}
        <div
          className="pointer-events-none absolute inset-x-0 top-full h-12 z-0"
          style={{
            background:
              location.pathname === "/careers"
                ? "linear-gradient(180deg, rgba(0,0,0,0.08) 0%, rgba(0,0,0,0) 100%)"
                : sceneThemeActive
                  ? `linear-gradient(180deg, ${activeSurfaceTint}80 0%, rgba(250,249,246,0) 100%)`
                  : "linear-gradient(180deg, rgba(255,255,255,0.6) 0%, rgba(250,249,246,0) 100%)",
          }}
          aria-hidden="true"
        />

        {/* Mobile Menu Dropdown */}
        {isMobileMenuOpen && (
          <div className="md:hidden absolute top-full inset-x-0 z-50 px-3 pt-2">
            <nav
              aria-label="Navigasi seluler"
              className="bg-white border border-stone-200 rounded-xl shadow-lg p-3 flex flex-col gap-1"
            >
              <Link
                to="/"
                onClick={() => setIsMobileMenuOpen(false)}
                className={`px-3.5 py-2.5 min-h-[44px] rounded-xl text-sm font-sans font-medium transition-colors flex items-center gap-3 ${
                  location.pathname === "/"
                    ? "bg-stone-100 text-[#b02524] font-semibold"
                    : "text-stone-700 hover:bg-stone-50"
                }`}
              >
                <Home className="w-4 h-4 shrink-0 text-stone-500" />
                <span>Beranda</span>
              </Link>
              <Link
                to="/careers"
                onClick={() => setIsMobileMenuOpen(false)}
                className={`px-3.5 py-2.5 min-h-[44px] rounded-xl text-sm font-sans font-medium transition-colors flex items-center gap-3 ${
                  location.pathname === "/careers"
                    ? "bg-stone-100 text-[#b02524] font-semibold"
                    : "text-stone-700 hover:bg-stone-50"
                }`}
              >
                <Briefcase className="w-4 h-4 shrink-0 text-stone-500" />
                <span>Karir</span>
              </Link>
              <Link
                to="/shop"
                onClick={() => setIsMobileMenuOpen(false)}
                className={`px-3.5 py-2.5 min-h-[44px] rounded-xl text-sm font-sans font-medium transition-colors flex items-center gap-3 ${
                  location.pathname === "/shop"
                    ? "bg-stone-100 text-[#b02524] font-semibold"
                    : "text-stone-700 hover:bg-stone-50"
                }`}
              >
                <Store className="w-4 h-4 shrink-0 text-stone-500" />
                <span>Toko Pabrik</span>
              </Link>

              <div className="mt-2 pt-2.5 border-t border-stone-200">
                <span className="px-1 mb-2 text-[10px] font-mono font-medium text-stone-400 uppercase tracking-wider block">
                  Portal Operasional
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <Link
                    to="/login"
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="public-focus-ring min-h-[44px] px-3 py-2.5 flex items-center justify-center gap-2 bg-stone-50 hover:bg-stone-100 border border-stone-200 text-stone-700 hover:text-stone-950 rounded-lg text-xs font-medium transition-colors"
                  >
                    <Database className="w-4 h-4 text-stone-400 shrink-0" />
                    <span>Portal ERP</span>
                  </Link>
                  <Link
                    to="/hr-login"
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="public-focus-ring min-h-[44px] px-3 py-2.5 flex items-center justify-center gap-2 bg-stone-50 hover:bg-stone-100 border border-stone-200 text-stone-700 hover:text-stone-950 rounded-lg text-xs font-medium transition-colors"
                  >
                    <Users className="w-4 h-4 text-stone-400 shrink-0" />
                    <span>Portal SDM</span>
                  </Link>
                </div>
              </div>
            </nav>
          </div>
        )}
      </header>
    </>
  );
}

let cachedFooterCms: {
  email?: string;
  phone_display?: string;
  footer_copyright?: string;
} | null = null;

export function invalidatePublicFooterCache(newConfig?: PublicCmsConfig) {
  cachedFooterCms = null;
  if (newConfig) {
    const merged = mergePublicCms(newConfig);
    cachedPublicCms = merged;
    cachedFooterCms = merged;
    cmsListeners.forEach((fn) => fn(merged));
    broadcastCmsUpdate("public", merged);
  } else {
    cachedPublicCms = null;
  }
}

export function PublicFooter({
  email,
  phoneDisplay,
  copyright,
}: {
  email?: string;
  phoneDisplay?: string;
  copyright?: string;
} = {}) {
  const currentYear = new Date().getFullYear();
  const [cmsFooter, setCmsFooter] = useState(cachedFooterCms);

  React.useEffect(() => {
    const unsubscribeLive = subscribeToCmsUpdates<Partial<PublicCmsConfig>>(
      "public",
      (data) => {
        cachedFooterCms = data;
        setCmsFooter(data);
      },
    );

    if (email && phoneDisplay && copyright) {
      return () => unsubscribeLive();
    }
    if (cachedFooterCms) {
      setCmsFooter(cachedFooterCms);
      return () => unsubscribeLive();
    }
    let mounted = true;
    fetch("/api/cms/public", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (mounted && data && typeof data === "object") {
          cachedFooterCms = data;
          setCmsFooter(data);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
      unsubscribeLive();
    };
  }, [email, phoneDisplay, copyright]);

  const resolvedEmail = email || cmsFooter?.email || "pavingjoss@gmail.com";
  const resolvedPhone = phoneDisplay || cmsFooter?.phone_display || "0811-1111-3993";
  const resolvedTelHref = `tel:${resolvedPhone.replace(/[^0-9+]/g, "")}`;
  const resolvedCopyright =
    copyright || cmsFooter?.footer_copyright || "Paving Joss - CV. Batu Emas Group";

  return (
    <footer className="bg-white text-stone-800 flex-none border-t border-stone-200/90 z-10 relative py-8 md:py-10 font-sans">
      <div className="container mx-auto px-4 lg:px-8 max-w-[1400px] flex flex-col sm:flex-row justify-between items-start sm:items-center gap-6">
        <div className="space-y-1.5">
          <Link
            to="/"
            className="public-focus-ring inline-flex items-center gap-2.5 hover:opacity-90 transition-opacity rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b02524]/30"
          >
            <img
              src="/logo.png"
              alt="Paving Joss Logo"
              width={24}
              height={24}
              loading="lazy"
              decoding="async"
              className="h-6 w-auto object-contain shrink-0"
              referrerPolicy="no-referrer"
              crossOrigin="anonymous"
            />
            <span className="font-sans text-lg font-extrabold text-stone-900 tracking-[-0.03em] leading-none">
              Paving Joss
            </span>
          </Link>
          <p className="text-xs text-stone-500 leading-relaxed">
            &copy; {currentYear} {resolvedCopyright} · Beton Pracetak &amp; Infrastruktur
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-stone-600">
          <a
            href={`mailto:${resolvedEmail}`}
            className="public-focus-ring hover:text-[#b02524] transition-colors inline-flex items-center gap-2 min-h-[36px] rounded-sm whitespace-nowrap"
          >
            <span>{resolvedEmail}</span>
          </a>
          <span aria-hidden="true" className="text-stone-300">
            ·
          </span>
          <a
            href={resolvedTelHref}
            className="public-focus-ring hover:text-[#b02524] transition-colors inline-flex items-center gap-2 min-h-[36px] rounded-sm whitespace-nowrap"
          >
            <span>{resolvedPhone}</span>
          </a>
        </div>
      </div>
    </footer>
  );
}
