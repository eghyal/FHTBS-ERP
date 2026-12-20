import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";

// Global error handler to prevent blank white screens in production
if (typeof window !== "undefined") {
  window.addEventListener("error", (event) => {
    console.error("[Global Error Caught]:", event.error || event.message);
    const root = document.getElementById("root");
    if (root && !root.hasChildNodes()) {
      const wrapper = document.createElement("div");
      wrapper.style.cssText =
        "min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#fafaf9;padding:24px;box-sizing:border-box;";
      const card = document.createElement("div");
      card.style.cssText =
        "max-width:440px;width:100%;background:#fff;border:1px solid #fee2e2;border-radius:16px;padding:32px;box-shadow:0 10px 25px -5px rgba(0,0,0,0.05);text-align:center;";
      const badge = document.createElement("div");
      badge.style.cssText =
        "width:48px;height:48px;background:#fee2e2;color:#dc2626;border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 16px auto;font-size:22px;font-weight:700;";
      badge.textContent = "!";
      const heading = document.createElement("h2");
      heading.style.cssText = "font-size:18px;font-weight:700;color:#1c1917;margin:0 0 8px 0;";
      heading.textContent = "Memuat Ulang Aplikasi";
      const desc = document.createElement("p");
      desc.style.cssText = "font-size:13px;color:#78716c;margin:0 0 20px 0;line-height:1.5;";
      desc.textContent =
        "Terjadi pembaruan versi pada sistem. Silakan muat ulang halaman untuk memuat versi terbaru.";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.style.cssText =
        "background:#b02524;color:#fff;border:none;padding:10px 24px;border-radius:8px;font-weight:600;cursor:pointer;font-size:14px;box-shadow:0 2px 4px rgba(176,37,36,0.2);";
      btn.textContent = "Muat Ulang Sekarang";
      btn.addEventListener("click", () => window.location.reload());
      card.append(badge, heading, desc, btn);
      wrapper.appendChild(card);
      root.replaceChildren(wrapper);
    }
  });

  window.addEventListener("unhandledrejection", (event) => {
    console.error("[Unhandled Rejection Caught]:", event.reason);
  });
}

// Background authoritative time synchronization without breaking native window.Date
let serverTimeOffset = 0;
export function getServerTimeOffset(): number {
  return serverTimeOffset;
}

export function getSyncedTime(): number {
  return Date.now() + serverTimeOffset;
}

async function syncGlobalTime() {
  // 1. Authoritative internal server time (same-origin, zero CORS issues)
  try {
    const res = await fetch("/api/time");
    if (res.ok) {
      const data = await res.json();
      const rawTime = data?.epochMs || data?.iso || data?.timestamp || data?.time;
      if (rawTime) {
        const officialDate = new Date(rawTime);
        if (!isNaN(officialDate.getTime())) {
          serverTimeOffset = officialDate.getTime() - Date.now();
          return;
        }
      }
    }
  } catch {
    // Graceful fallback to client system time
  }

  // 2. Secondary fallback: /api/health
  try {
    const res = await fetch("/api/health");
    if (res.ok) {
      const data = await res.json();
      const rawTime = data?.timestamp || data?.time;
      if (rawTime) {
        const officialDate = new Date(rawTime);
        if (!isNaN(officialDate.getTime())) {
          serverTimeOffset = officialDate.getTime() - Date.now();
          return;
        }
      }
    }
  } catch {
    // Graceful fallback
  }
}

// Fire off background synchronization
syncGlobalTime();

// Safe storage access to prevent SecurityError in restrictive browser contexts
let cachedUserEmail: string | null = null;
let lastStorageCheck = 0;

function getUserEmail(): string | null {
  const now = Date.now();
  if (now - lastStorageCheck > 2000) {
    lastStorageCheck = now;
    try {
      const storedUser = localStorage.getItem("erp_user");
      if (storedUser) {
        const user = JSON.parse(storedUser);
        cachedUserEmail = user?.username || null;
      } else {
        cachedUserEmail = null;
      }
    } catch {
      cachedUserEmail = null;
    }
  }
  return cachedUserEmail;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === "erp_user") {
      lastStorageCheck = 0;
    }
  });
}

// Resilient fetch interceptor for /api/ authentication headers
if (typeof window !== "undefined") {
  try {
    const originalFetch = window.fetch;
    Object.defineProperty(window, "fetch", {
      configurable: true,
      enumerable: true,
      writable: true,
      value: async function (resource: RequestInfo | URL, config?: RequestInit) {
        try {
          const url =
            typeof resource === "string"
              ? resource
              : resource instanceof URL
                ? resource.pathname
                : (resource as Request)?.url || "";

          if (url.startsWith("/api/") || url.includes("/api/")) {
            const email = getUserEmail();
            config = config || {};
            if (config.headers instanceof Headers) {
              if (!config.headers.has("X-Requested-With")) {
                config.headers.set("X-Requested-With", "XMLHttpRequest");
              }
              if (email) config.headers.set("x-user-email", email);
            } else if (Array.isArray(config.headers)) {
              config.headers.push(["X-Requested-With", "XMLHttpRequest"]);
              if (email) config.headers.push(["x-user-email", email]);
            } else {
              config.headers = {
                "X-Requested-With": "XMLHttpRequest",
                ...config.headers,
                ...(email ? { "x-user-email": email } : {}),
              };
            }
          }
        } catch (err) {
          console.warn("[Fetch Interceptor] Non-fatal header injection warning:", err);
        }

        const methodUpper = String(config?.method || "GET").toUpperCase();
        const isIdempotentRead = methodUpper === "GET" || methodUpper === "HEAD";
        const maxRateRetries = isIdempotentRead ? 2 : 0;

        for (let attempt = 0; attempt <= maxRateRetries; attempt++) {
          const res = await originalFetch.call(window, resource, config);
          if (res.status === 429 && attempt < maxRateRetries && !config?.signal?.aborted) {
            const retryAfter = Number(res.headers.get("retry-after") || "0");
            const baseDelay =
              Number.isFinite(retryAfter) && retryAfter > 0
                ? Math.min(retryAfter * 1000, 8000)
                : 1400 * (attempt + 1);
            await new Promise((r) => setTimeout(r, baseDelay + Math.round(Math.random() * 500)));
            if (config?.signal?.aborted) return res;
            continue;
          }
          return res;
        }
        return originalFetch.call(window, resource, config);
      },
    });
  } catch {
    // In environments where window.fetch is non-configurable, apiFetch handles auth headers directly
  }
}

if (typeof window !== "undefined") {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("scrollperf") === "1") {
      let frames = 0;
      let minFps = Infinity;
      let windowStart = performance.now();
      let lastFrame = windowStart;

      const tickPerf = (now: number) => {
        if (!document.hidden) {
          frames += 1;
          const delta = now - lastFrame;
          if (delta > 0) {
            const instFps = 1000 / delta;
            if (instFps < minFps) minFps = instFps;
          }
          if (now - windowStart >= 2000) {
            const avgFps = (frames * 1000) / (now - windowStart);
            console.info(
              `[ScrollPerf] avg=${avgFps.toFixed(1)} fps | min=${
                Number.isFinite(minFps) ? minFps.toFixed(1) : "n/a"
              } fps | frames=${frames}`,
            );
            frames = 0;
            minFps = Infinity;
            windowStart = now;
          }
        } else {
          windowStart = now;
          frames = 0;
        }
        lastFrame = now;
        requestAnimationFrame(tickPerf);
      };
      requestAnimationFrame(tickPerf);

      if (typeof PerformanceObserver !== "undefined") {
        try {
          const ltObserver = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (entry.duration >= 50) {
                console.warn(
                  `[ScrollPerf][LongTask] duration=${entry.duration.toFixed(1)}ms name=${entry.name}`,
                );
              }
            }
          });
          ltObserver.observe({ entryTypes: ["longtask"] });
        } catch {
          // longtask observation unsupported in this browser
        }
      }
    }
  } catch {
    // non-fatal diagnostic setup error
  }
}

const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
