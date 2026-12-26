import "dotenv/config";
import express from "express";
import path from "path";
import fs from "fs";
import cookieParser from "cookie-parser";
import compression from "compression";
import { createServer } from "http";
import sqliteDb, { initDb, getDbResetEpoch } from "./src/db/database.ts";
import { populateUserSession } from "./src/middleware/auth.ts";
import { idempotencyMiddleware } from "./src/middleware/idempotency.ts";
import {
  createSecurityHeadersMiddleware,
  createStrictCorsMiddleware,
  csrfOriginGuardMiddleware,
  authRateLimiter,
  sensitiveWriteRateLimiter,
  generalApiRateLimiter,
  createSecurityRouter,
} from "./src/middleware/securityHardening.ts";
import {
  apiGatewayAuthMiddleware,
  globalApiErrorHandler,
  attachSocketServer,
  runServerStartupTasks,
} from "./src/middleware/serverBootstrap.ts";
import { router as adminRouter } from "./src/routes/adminRoutes.ts";
import { router as authRouter } from "./src/routes/authRoutes.ts";
import { chatRouter } from "./src/routes/chatRoutes.ts";
import { router as dashboardRouter } from "./src/routes/dashboardRoutes.ts";
import { router as datacenterRouter } from "./src/routes/dataCenterRoutes.ts";
import { router as financeRouter } from "./src/routes/financeRoutes.ts";
import { closingRouter } from "./src/routes/closingRoutes.ts";
import { forumRouter } from "./src/routes/forumRoutes.ts";
import { hrAttendanceRouter } from "./src/routes/attendanceRoutes.ts";
import { hrRouter } from "./src/routes/hrRoutes.ts";
import { router as hrPayrollRouter } from "./src/routes/payrollRoutes.ts";
import { inventoryRouter } from "./src/routes/inventoryRoutes.ts";
import { warehouseLocationsRouter } from "./src/routes/warehouse/warehouseLocationsRoutes.ts";
import migrationRouter from "./src/routes/migrationRoutes.ts";
import { router as productionRouter } from "./src/routes/productionRoutes.ts";
import { router as projectsRouter } from "./src/routes/projectsRoutes.ts";
import { purchasingRouter } from "./src/routes/purchasingRoutes.ts";
import { salesRouter } from "./src/routes/salesRoutes.ts";
import { shopRouter } from "./src/routes/shopRoutes.ts";
import systemRouter from "./src/routes/systemRoutes.ts";
import { usersRouter } from "./src/routes/usersRoutes.ts";
import { router as workflowRouter } from "./src/routes/workflowRoutes.ts";
import { uploadRouter } from "./src/routes/uploadRoutes.ts";
import { generalRequestsRouter } from "./src/routes/requestsRoutes.ts";
import { workspaceDocumentsRouter } from "./src/routes/documentsRoutes.ts";
import { integrityRouter } from "./src/routes/integrityRoutes.ts";
import { mobileRouter } from "./src/routes/mobileRoutes.ts";
import { teamRouter } from "./src/routes/teamRoutes.ts";
import { musicRouter } from "./src/routes/musicRoutes.ts";
import { calendarRouter } from "./src/routes/calendarRoutes.ts";
import { qrsigRouter } from "./src/routes/qrSignatureRoutes.ts";
import { stampRouter } from "./src/routes/stampRoutes.ts";
import { emailRouter } from "./src/routes/emailRoutes.ts";

process.on("unhandledRejection", (reason: any) => {
  console.warn(
    "[Server] Unhandled promise rejection caught:",
    reason?.message || reason,
  );
});

process.on("uncaughtException", (err: any) => {
  console.error("[Server] Uncaught exception caught:", err?.message || err);
});

try {
  initDb();
  console.log("[Server] SQLite database initialized successfully.");
} catch (err) {
  console.error("[Server] Failed to initialize SQLite database:", err);
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.set("trust proxy", 1);
app.set("etag", "weak");
app.disable("x-powered-by");

app.use(...createSecurityHeadersMiddleware());
app.use(compression({ threshold: 1024, level: 6 }));
app.use(createStrictCorsMiddleware());

// Fast-path health & clock endpoints before rate-limiters and session DB checks
app.get(["/api/health", "/health", "/healthz"], (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ status: "ok", timestamp: new Date().toISOString(), dbResetEpoch: getDbResetEpoch() });
});

app.get("/api/time", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    iso: new Date().toISOString(),
    epochMs: Date.now(),
    timezone: "Asia/Jakarta",
  });
});

app.use("/api/email/send-document", express.json({ limit: "16mb" }));
app.use(express.json({ limit: "10mb" }));
app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err?.type === "entity.too.large" || err?.status === 413) {
    return res.status(413).json({
      error: "PDF attachment payload exceeds the server size limit (16 MB). Please retry without attachment or compress the document.",
      code: "PAYLOAD_TOO_LARGE",
    });
  }
  return next(err);
});
app.use(cookieParser());

// Tiered Rate Limiters
app.use("/api/auth/login", authRateLimiter);
app.use("/api/auth/register", authRateLimiter);
app.use("/api/shop/auth", authRateLimiter);
app.use("/api/mobile/auth/login", authRateLimiter);
app.use("/api/upload", sensitiveWriteRateLimiter);
app.use("/api/supabase", sensitiveWriteRateLimiter);
app.use("/api/migration", sensitiveWriteRateLimiter);
app.use("/api/email/send-document", sensitiveWriteRateLimiter);
app.use("/api", generalApiRateLimiter);

app.use(
  "/uploads",
  express.static(path.join(process.cwd(), "uploads"), {
    maxAge: "7d",
    setHeaders: (res, filePath) => {
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "default-src 'none'");
      res.setHeader(
        "Cache-Control",
        "public, max-age=604800, stale-while-revalidate=86400",
      );
      const ext = path.extname(filePath).toLowerCase();
      if (![".jpg", ".jpeg", ".png", ".webp"].includes(ext)) {
        res.setHeader("Content-Disposition", "attachment");
      }
    },
  }),
);

// External CDN redirects for ONNX Runtime Web & MediaPipe Tasks Vision WASM assets (keeps deployment lightweight)
app.get("/onnx/wasm/:file", (req, res) => {
  const safeFile = path.basename(String(req.params.file || ""));
  if (!safeFile) return res.status(404).end();
  return res.redirect(
    302,
    `https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/${encodeURIComponent(safeFile)}`,
  );
});

app.get("/mediapipe/wasm/:file", (req, res) => {
  const safeFile = path.basename(String(req.params.file || ""));
  if (!safeFile) return res.status(404).end();
  return res.redirect(
    302,
    `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm/${encodeURIComponent(safeFile)}`,
  );
});

// Same-origin strictly allowlisted vision models (Primary: MediaPipe .tflite, Secondary: MMPose RTMPose-S ONNX)
const VISION_MODEL_CACHE_DIR = path.join(process.cwd(), "data", "models");
const ALLOWED_VISION_MODELS = {
  "selfie_segmenter_landscape.tflite": {
    url: "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter_landscape/float16/latest/selfie_segmenter_landscape.tflite",
    minBytes: 100_000,
    contentType: "application/octet-stream",
  },
  "efficientdet_lite0.tflite": {
    url: "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite",
    minBytes: 1_000_000,
    contentType: "application/octet-stream",
  },
  "rtmpose-s.onnx": {
    url: "https://huggingface.co/pzoltowski/rtmpose-s-onnx/resolve/main/rtmpose-s_working.onnx",
    minBytes: 5_000_000,
    contentType: "application/octet-stream",
  },
} as const;

type AllowedVisionModelKey = keyof typeof ALLOWED_VISION_MODELS;
const visionModelDownloadPromises = new Map<AllowedVisionModelKey, Promise<string>>();

// Purge any legacy YOLO11-seg model file if previously cached
try {
  const legacyYoloPath = path.join(VISION_MODEL_CACHE_DIR, "yolo11n-seg.onnx");
  if (fs.existsSync(legacyYoloPath)) {
    fs.unlinkSync(legacyYoloPath);
  }
} catch {
  // Non-fatal cleanup error
}

async function ensureVisionModelCached(modelKey: AllowedVisionModelKey): Promise<string> {
  const spec = ALLOWED_VISION_MODELS[modelKey];
  const resolvedPath = path.resolve(VISION_MODEL_CACHE_DIR, modelKey);
  if (!resolvedPath.startsWith(path.resolve(VISION_MODEL_CACHE_DIR) + path.sep)) {
    throw new Error("Invalid model cache path.");
  }

  if (fs.existsSync(resolvedPath)) {
    const stat = fs.statSync(resolvedPath);
    if (stat.size >= spec.minBytes) {
      return resolvedPath;
    }
  }

  const inflight = visionModelDownloadPromises.get(modelKey);
  if (inflight) return inflight;

  const downloadPromise = (async () => {
    fs.mkdirSync(VISION_MODEL_CACHE_DIR, { recursive: true });
    const tmpPath = `${resolvedPath}.tmp-${Date.now()}`;
    const resp = await fetch(spec.url, { redirect: "follow" });
    if (!resp.ok) {
      throw new Error(`Failed to fetch ${modelKey} (HTTP ${resp.status})`);
    }
    const arrayBuf = await resp.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length < spec.minBytes) {
      throw new Error(`Downloaded ${modelKey} appears incomplete.`);
    }
    fs.writeFileSync(tmpPath, buf);
    fs.renameSync(tmpPath, resolvedPath);
    return resolvedPath;
  })().finally(() => {
    visionModelDownloadPromises.delete(modelKey);
  });

  visionModelDownloadPromises.set(modelKey, downloadPromise);
  return downloadPromise;
}

app.get("/models/vision/:modelKey", async (req, res) => {
  const modelKey = String(req.params.modelKey || "").trim();
  if (!Object.prototype.hasOwnProperty.call(ALLOWED_VISION_MODELS, modelKey)) {
    return res.status(404).json({ error: "Unknown vision model artifact." });
  }
  const typedKey = modelKey as AllowedVisionModelKey;
  try {
    const localPath = await ensureVisionModelCached(typedKey);
    res.setHeader("Content-Type", ALLOWED_VISION_MODELS[typedKey].contentType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=2592000, immutable");
    return res.sendFile(localPath);
  } catch (err: any) {
    console.warn(`[Vision-Cache] Fetch failed for ${typedKey}:`, err?.message || err);
    return res.status(502).json({
      error: `Failed to load vision model (${typedKey}).`,
    });
  }
});

// DB fallback for legacy /uploads/:filename URLs if container local disk was reset
app.get("/uploads/:filename", (req, res) => {
  try {
    const filename = String(req.params.filename || "").trim();
    if (!filename) return res.status(404).end();
    const row = sqliteDb
      .prepare(
        "SELECT mime_type, data_base64 FROM media_assets WHERE filename = ? OR id = ? LIMIT 1",
      )
      .get(filename, filename) as
      | { mime_type?: string; data_base64?: string }
      | undefined;
    if (!row?.data_base64) {
      return res.status(404).json({ error: "Media file not found" });
    }
    const buf = Buffer.from(row.data_base64, "base64");
    res.setHeader("Content-Type", row.mime_type || "image/webp");
    res.setHeader("Content-Length", String(buf.length));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    return res.send(buf);
  } catch {
    return res.status(404).end();
  }
});

const logoPath = path.join(process.cwd(), "public", "logo.png");
app.get(
  [
    "/logo.png",
    "/favicon.ico",
    "/apple-touch-icon.png",
    "/apple-touch-icon-precomposed.png",
    "/pwa-192x192.png",
    "/pwa-512x512.png",
    "/pwa-maskable-512x512.png",
  ],
  (_req, res) => {
    if (fs.existsSync(logoPath)) {
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "public, max-age=604800, stale-while-revalidate=86400");
      return res.sendFile(logoPath);
    }
    res.status(404).end();
  },
);

const publicAssetsDir = path.join(process.cwd(), "public", "assets");
if (fs.existsSync(publicAssetsDir)) {
  app.use(
    "/assets/aistudio",
    express.static(path.join(publicAssetsDir, "aistudio"), {
      maxAge: "30d",
      immutable: true,
      fallthrough: true,
    }),
  );
}

app.use(populateUserSession);
app.use(csrfOriginGuardMiddleware);
app.use(apiGatewayAuthMiddleware);
app.use(idempotencyMiddleware);
app.use(createSecurityRouter());

// API Routers (Deduplicated mounts)
app.use(uploadRouter);
app.use(adminRouter);
app.use(authRouter);
app.use(chatRouter);
app.use(dashboardRouter);
app.use(datacenterRouter);
app.use(closingRouter);
app.use(financeRouter);
app.use(forumRouter);
app.use(hrAttendanceRouter);
app.use(hrRouter);
app.use(hrPayrollRouter);
app.use(warehouseLocationsRouter);
app.use(inventoryRouter);
app.use("/api", migrationRouter);
app.use(productionRouter);
app.use(projectsRouter);
app.use(purchasingRouter);
app.use(salesRouter);
app.use(shopRouter);
app.use("/api", systemRouter);
app.use(usersRouter);
app.use(workflowRouter);
app.use(generalRequestsRouter);
app.use(workspaceDocumentsRouter);
app.use(integrityRouter);
app.use(mobileRouter);
app.use(teamRouter);
app.use(musicRouter);
app.use(calendarRouter);
app.use(qrsigRouter);
app.use(stampRouter);
app.use(emailRouter);

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API endpoint not found" });
});

app.use(globalApiErrorHandler);

async function startServer() {
  const httpServer = createServer(app);
  attachSocketServer(httpServer);

  const isDev =
    process.env.NODE_ENV === "development" ||
    process.env.npm_lifecycle_event === "dev";
  const distPath = fs.existsSync(path.join(process.cwd(), "dist"))
    ? path.join(process.cwd(), "dist")
    : path.join(process.cwd(), "build");
  const distIndexExists = fs.existsSync(path.join(distPath, "index.html"));
  const isProduction =
    process.env.NODE_ENV === "production" || (!isDev && distIndexExists);

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      "/assets",
      express.static(path.join(distPath, "assets"), {
        maxAge: "1y",
        immutable: true,
        fallthrough: false,
      }),
    );

    app.use(
      express.static(distPath, {
        maxAge: "1d",
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith("sw.js") ||
            filePath.endsWith("registerSW.js") ||
            filePath.endsWith(".webmanifest")
          ) {
            res.setHeader(
              "Cache-Control",
              "no-cache, no-store, must-revalidate",
            );
          } else if (filePath.endsWith(".html") || filePath.endsWith(".json")) {
            res.setHeader("Cache-Control", "no-cache, must-revalidate");
          } else if (/\.(?:webp|png|avif|ico|svg|woff2?)$/i.test(filePath)) {
            res.setHeader(
              "Cache-Control",
              "public, max-age=604800, stale-while-revalidate=86400",
            );
          }
        },
      }),
    );

    app.use((req, res) => {
      if (
        req.path.startsWith("/api") ||
        req.path.startsWith("/assets") ||
        (req.path.includes(".") && !req.path.endsWith(".html"))
      ) {
        return res.status(404).send("Not Found");
      }
      res.setHeader("Cache-Control", "no-cache, must-revalidate");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  httpServer.requestTimeout = 120_000;

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
    runServerStartupTasks();
  });

  let shuttingDown = false;
  const shutdownGracefully = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const forceTimer = setTimeout(() => {
      process.exit(0);
    }, 1500);
    forceTimer.unref();

    try {
      const io = (global as any).io;
      if (io && typeof io.close === "function") {
        io.close();
      }
    } catch {}

    try {
      httpServer.close(() => {
        try {
          if (sqliteDb && typeof sqliteDb.close === "function") {
            sqliteDb.close();
          }
        } catch {}
        process.exit(0);
      });
    } catch {
      process.exit(0);
    }
    console.log(`[Server] Received ${signal}, shutting down cleanly...`);
  };

  process.once("SIGTERM", () => shutdownGracefully("SIGTERM"));
  process.once("SIGINT", () => shutdownGracefully("SIGINT"));
}

startServer();
