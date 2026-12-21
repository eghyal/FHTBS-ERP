import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { requireRole } from "./auth.ts";

export type CspMode = "report-only" | "enforce";

export interface CspViolationRecord {
  receivedAt: string;
  documentUri: string;
  violatedDirective: string;
  blockedUri: string;
  sourceFile?: string;
}

const cspViolationLog: CspViolationRecord[] = [];
const MAX_CSP_LOG_ENTRIES = 100;

export function getCspMode(): CspMode {
  const raw = String(process.env.CSP_MODE || "report-only").trim().toLowerCase();
  return raw === "enforce" ? "enforce" : "report-only";
}

function getConfiguredAllowedOrigins(): Set<string> {
  const allowed = new Set<string>();
  const rawList = [
    process.env.APP_URL || "",
    ...(process.env.ALLOWED_ORIGINS || "").split(","),
  ];
  for (const item of rawList) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    try {
      allowed.add(new URL(trimmed).origin.toLowerCase());
    } catch {
      // Ignore malformed origin entries
    }
  }
  return allowed;
}

export function isOriginAllowed(
  origin: string | undefined,
  requestHost?: string,
): boolean {
  if (!origin) return true; // Non-browser / same-origin navigation without Origin header
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  const normalizedOrigin = parsed.origin.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();

  // Local development & loopback
  if (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "0.0.0.0"
  ) {
    return true;
  }

  // Same-host match (accounting for reverse proxies / Cloud Run)
  if (requestHost) {
    const cleanHost = requestHost.split(",")[0].trim().toLowerCase();
    if (
      parsed.host.toLowerCase() === cleanHost ||
      hostname === cleanHost.split(":")[0]
    ) {
      return true;
    }
  }

  // Explicitly allowlisted origins via env
  const configured = getConfiguredAllowedOrigins();
  if (configured.has(normalizedOrigin)) {
    return true;
  }

  // AI Studio / Cloud Run preview domains & published custom domain (HTTPS only)
  if (
    parsed.protocol === "https:" &&
    (hostname.endsWith(".run.app") ||
      hostname.endsWith(".googleusercontent.com") ||
      hostname === "pavingjoss.ai.studio" ||
      hostname === "www.pavingjoss.ai.studio")
  ) {
    return true;
  }

  return false;
}

export function createStrictCorsMiddleware() {
  return cors((req, callback) => {
    const origin = req.headers.origin;
    const host =
      (req.headers["x-forwarded-host"] as string | undefined) ||
      req.headers.host;

    if (isOriginAllowed(origin, host)) {
      return callback(null, {
        origin: origin || true,
        credentials: true,
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: [
          "Content-Type",
          "Authorization",
          "X-Requested-With",
          "X-Idempotency-Key",
          "X-User-Email",
          "X-Document-Token",
          "X-Client-Platform",
        ],
        maxAge: 600,
      });
    }

    return callback(null, { origin: false });
  });
}

export function createSecurityHeadersMiddleware(): express.RequestHandler[] {
  const cspMode = getCspMode();
  const isReportOnly = cspMode !== "enforce";

  const cspDirectives: Record<string, string[]> = {
    defaultSrc: ["'self'"],
    scriptSrc: [
      "'self'",
      "'unsafe-inline'",
      "'wasm-unsafe-eval'",
      "blob:",
      "https://cdn.jsdelivr.net",
      "https://accounts.google.com",
      "https://www.youtube.com",
      "https://s.ytimg.com",
    ],
    workerSrc: ["'self'", "blob:"],
    styleSrc: [
      "'self'",
      "'unsafe-inline'",
      "https://fonts.googleapis.com",
      "https://accounts.google.com",
    ],
    fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
    imgSrc: ["'self'", "data:", "blob:", "https:"],
    mediaSrc: ["'self'", "blob:", "data:", "https:"],
    connectSrc: ["'self'", "https:", "wss:", "ws:", "blob:", "data:"],
    frameSrc: [
      "'self'",
      "https://accounts.google.com",
      "https://www.youtube.com",
      "https://www.youtube-nocookie.com",
    ],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    reportUri: ["/api/security/csp-report"],
  };

  const helmetMw = helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      reportOnly: isReportOnly,
      directives: cspDirectives,
    },
    // AI Studio runs inside an authorized preview iframe; avoid breaking embedding with X-Frame-Options
    frameguard: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    crossOriginResourcePolicy: { policy: "cross-origin" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  });

  const permissionsPolicyMw = (
    _req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    res.setHeader(
      "Permissions-Policy",
      "camera=(self), microphone=(self), display-capture=(self), geolocation=(self), payment=()",
    );
    res.setHeader("X-CSP-Mode", cspMode);
    next();
  };

  return [helmetMw, permissionsPolicyMw];
}

/**
 * CSRF Guard for Cookie-Authenticated State-Changing Requests.
 * Requests bearing an explicit Authorization: Bearer header are immune to ambient cookie CSRF.
 * Cookie-only mutations must match an allowed Origin/Host OR supply X-Requested-With.
 */
export function csrfOriginGuardMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!req.path.startsWith("/api/")) return next();
  if (["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase())) {
    return next();
  }
  if (
    req.path === "/api/security/csp-report" ||
    req.path === "/api/auth/login" ||
    req.path === "/api/auth/register" ||
    req.path.startsWith("/api/public/")
  ) {
    return next();
  }

  const hasBearer =
    typeof req.headers.authorization === "string" &&
    req.headers.authorization.startsWith("Bearer ");
  if (hasBearer) {
    return next();
  }

  const hasAuthCookie = Boolean(req.cookies?.auth_token || req.cookies?.shop_customer_token);
  if (!hasAuthCookie) {
    return next();
  }

  const origin = req.headers.origin;
  const host =
    (req.headers["x-forwarded-host"] as string | undefined) || req.headers.host;
  const hasCustomHeader = Boolean(req.headers["x-requested-with"]);

  if (origin && !isOriginAllowed(origin, host)) {
    return res.status(403).json({
      error: "Forbidden: Cross-origin state-changing request rejected by CSRF guard.",
    });
  }

  if (!origin && !hasCustomHeader) {
    return res.status(403).json({
      error: "Forbidden: Missing Origin or X-Requested-With header on cookie-authenticated mutation.",
    });
  }

  next();
}

const rateLimitValidate = {
  xForwardedForHeader: false,
  forwardedHeader: false,
  keyGeneratorIpFallback: false,
  default: true,
};

const getRateLimitKey = (req: Request): string => {
  const userEmail = String(req.headers["x-user-email"] || "").trim().toLowerCase();
  const clientIp =
    (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ||
    req.ip ||
    "unknown";
  return userEmail ? `${clientIp}:${userEmail}` : clientIp;
};

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: getRateLimitKey,
  message: {
    error: "Too many authentication attempts. Please try again after 15 minutes.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  validate: rateLimitValidate,
});

export const sensitiveWriteRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 240,
  keyGenerator: getRateLimitKey,
  message: {
    error: "Rate limit exceeded for sensitive write or export operations.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  validate: rateLimitValidate,
});

export const generalApiRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 2500,
  keyGenerator: getRateLimitKey,
  message: {
    error: "API rate limit exceeded. Please slow down and retry shortly.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  validate: rateLimitValidate,
});

export function createSecurityRouter(): express.Router {
  const router = express.Router();

  const cspReportLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: false,
    legacyHeaders: false,
    validate: rateLimitValidate,
  });

  router.post(
    "/api/security/csp-report",
    cspReportLimiter,
    express.json({
      type: ["application/csp-report", "application/json", "application/reports+json"],
      limit: "32kb",
    }),
    (req, res) => {
      try {
        const body = req.body || {};
        const report = body["csp-report"] || body.body || body;
        const entry: CspViolationRecord = {
          receivedAt: new Date().toISOString(),
          documentUri: String(report["document-uri"] || report.documentURL || "").slice(0, 200),
          violatedDirective: String(
            report["violated-directive"] || report.effectiveDirective || "",
          ).slice(0, 120),
          blockedUri: String(report["blocked-uri"] || report.blockedURL || "").slice(0, 200),
          sourceFile: report["source-file"]
            ? String(report["source-file"]).slice(0, 200)
            : undefined,
        };
        if (entry.violatedDirective || entry.blockedUri) {
          cspViolationLog.unshift(entry);
          if (cspViolationLog.length > MAX_CSP_LOG_ENTRIES) {
            cspViolationLog.length = MAX_CSP_LOG_ENTRIES;
          }
        }
      } catch {
        // Ignore malformed telemetry payloads
      }
      return res.status(204).end();
    },
  );

  router.get(
    "/api/security/posture",
    requireRole(["FC", "ADMIN", "SUPERADMIN"]),
    (_req, res) => {
      res.json({
        cspMode: getCspMode(),
        recentCspViolationsCount: cspViolationLog.length,
        recentCspViolations: cspViolationLog.slice(0, 25),
        corsPolicy: "strict-origin-allowlist",
        csrfProtection: "origin-and-custom-header",
        rateLimiters: ["auth", "sensitive-write", "general-api"],
      });
    },
  );

  return router;
}
