import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import fs from "fs";

function lucideTreeShakePlugin(): Plugin {
  const iconExportMap = new Map<string, string>();
  let loaded = false;

  const loadMap = () => {
    if (loaded) return;
    loaded = true;
    const entryPath = path.resolve(__dirname, "node_modules/lucide-react/dist/esm/lucide-react.js");
    if (!fs.existsSync(entryPath)) return;
    const content = fs.readFileSync(entryPath, "utf8");
    const re = /export\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/g;
    for (const m of content.matchAll(re)) {
      const target = path.resolve(path.dirname(entryPath), m[2]).replace(/\\/g, "/");
      for (const spec of m[1].split(",")) {
        const parts = spec.trim().split(/\s+as\s+/);
        const exported = (parts[1] || parts[0] || "").trim();
        if (exported && exported !== "icons") {
          iconExportMap.set(exported, target);
        }
      }
    }
  };

  return {
    name: "lucide-react-direct-imports",
    apply: "build",
    buildStart() {
      loadMap();
    },
    transform(code, id) {
      if (id.includes("node_modules") || !code.includes("lucide-react")) {
        return null;
      }
      if (!/\.(tsx?|jsx?|mjs)$/.test(id.split("?")[0])) return null;
      loadMap();
      if (iconExportMap.size === 0) return null;

      let changed = false;
      const next = code.replace(
        /import\s*\{([^}]+)\}\s*from\s*(['"])lucide-react\2\s*;?/g,
        (fullMatch, specifiers: string) => {
          const lines: string[] = [];
          const fallback: string[] = [];
          for (const raw of specifiers.split(",")) {
            const trimmed = raw.trim();
            if (!trimmed) continue;
            if (trimmed.startsWith("type ")) {
              fallback.push(trimmed);
              continue;
            }
            const parts = trimmed.split(/\s+as\s+/);
            const imported = parts[0].trim();
            const local = (parts[1] || parts[0]).trim();
            const target = iconExportMap.get(imported);
            if (target) {
              lines.push(`import ${local} from "${target}";`);
            } else {
              fallback.push(trimmed);
            }
          }
          if (lines.length === 0) return fullMatch;
          changed = true;
          if (fallback.length > 0) {
            lines.push(`import { ${fallback.join(", ")} } from "lucide-react";`);
          }
          return lines.join("\n");
        },
      );
      return changed ? { code: next, map: null } : null;
    },
  };
}

function lightweightPwaPlugin(): Plugin {
  const manifest = {
    id: "/",
    name: "Paving Joss ERP & MES",
    short_name: "PavingJoss",
    description: "Comprehensive Operational ERP, MES & HRIS system for Paving Joss.",
    theme_color: "#b02524",
    background_color: "#ffffff",
    display: "standalone",
    start_url: "/",
    scope: "/",
    icons: [
      {
        src: "/pwa-192x192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/pwa-512x512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/pwa-maskable-512x512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };

  const swSource = `const CACHE_PREFIX = 'pavingjoss-v1';
const FONT_CACHE = CACHE_PREFIX + '-fonts';
const API_CACHE = CACHE_PREFIX + '-api';
const ASSET_CACHE = CACHE_PREFIX + '-assets';
const ACTIVE_CACHES = new Set([FONT_CACHE, API_CACHE, ASSET_CACHE]);

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('pavingjoss-') && !ACTIVE_CACHES.has(key))
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  if (url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com') {
    event.respondWith(
      caches.open(FONT_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            if (res && (res.status === 0 || res.status === 200)) {
              cache.put(req, res.clone());
            }
            return res;
          });
        })
      )
    );
    return;
  }

  if (url.origin === self.location.origin && /^\\/api\\/(public|shop\\/products)/i.test(url.pathname)) {
    event.respondWith(
      caches.open(API_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          const networkPromise = fetch(req)
            .then((res) => {
              if (res && res.status === 200) {
                cache.put(req, res.clone());
              }
              return res;
            })
            .catch(() => cached);
          return cached || networkPromise;
        })
      )
    );
    return;
  }

  if (
    url.origin === self.location.origin &&
    (
      /^\\/assets\\/.*\\.(?:js|css|png|webp|avif|svg|woff2?)$/i.test(url.pathname) ||
      /\\.(?:css|png|webp|avif|ico|svg|woff2?)$/i.test(url.pathname)
    )
  ) {
    event.respondWith(
      caches.open(ASSET_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            if (res && res.status === 200) {
              cache.put(req, res.clone());
            }
            return res;
          });
        })
      )
    );
  }
});
`;

  const registerSwSource = `if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  });
}
`;

  return {
    name: "lightweight-pwa",
    apply: "build",
    transformIndexHtml(html) {
      let next = html.replace(/href="\/manifest\.json"/g, 'href="/manifest.webmanifest"');
      if (!next.includes("registerSW.js")) {
        next = next.replace(
          "</head>",
          '    <script id="vite-plugin-pwa:register-sw" src="/registerSW.js"></script>\n  </head>',
        );
      }
      return next;
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "manifest.webmanifest",
        source: JSON.stringify(manifest, null, 2),
      });
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: swSource,
      });
      this.emitFile({
        type: "asset",
        fileName: "registerSW.js",
        source: registerSwSource,
      });
    },
  };
}

export default defineConfig({
  plugins: [
    {
      name: "disable-vite-client-ws",
      apply: "serve",
      enforce: "post",
      transform(code, id) {
        if (id.includes("vite/dist/client/client.mjs")) {
          return {
            code: code.replace(
              "transport.connect(createHMRHandler(handleMessage));",
              "/* HMR WebSocket connection disabled */",
            ),
            map: null,
          };
        }
      },
    },
    {
      name: "external-three-cdn",
      resolveId(source) {
        if (
          source === "three" ||
          source.startsWith("three/examples/jsm/") ||
          source === "three-pathfinding"
        ) {
          return { id: source, external: true };
        }
      },
    },
    lucideTreeShakePlugin(),
    react(),
    tailwindcss(),
    lightweightPwaPlugin(),
  ],
  server: {
    port: 3000,
    host: "0.0.0.0",
    allowedHosts: true,
    hmr: false,
    watch: {
      ignored: [
        "**/dist/**",
        "**/build/**",
        "**/data/**",
        "**/uploads/**",
        "**/logs/**",
        "**/.git/**",
      ],
    },
  },
  optimizeDeps: {
    entries: ["index.html"],
    holdUntilCrawlEnd: true,
    include: [
      "react",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "react-dom",
      "react-dom/client",
      "react-router-dom",
      "lucide-react",
      "motion/react",
      "recharts",
      "qrcode",
      "qrcode.react",
      "html5-qrcode",
      "html-to-image",
      "socket.io-client",
      "zustand",
      "clsx",
      "tailwind-merge",
      "dexie",
      "dexie-react-hooks",
      "papaparse",
      "zod",
      "react-markdown",
      "lenis",
      "gsap",
      "gsap/ScrollTrigger",
      "@gsap/react",
      "idb-keyval",
      "copy-to-clipboard",
      "@xyflow/react",
      "@supabase/supabase-js",
      "@tanstack/react-virtual",
      "pdfjs-dist",
    ],
  },
  resolve: {
    alias: [
      {
        find: /^pdfjs-dist$/,
        replacement: path.resolve(__dirname, "./node_modules/pdfjs-dist/build/pdf.min.mjs"),
      },
      {
        find: /^pdf-lib$/,
        replacement: path.resolve(__dirname, "./node_modules/pdf-lib/dist/pdf-lib.esm.min.js"),
      },
      { find: "@", replacement: path.resolve(__dirname, "./src") },
      { find: "react", replacement: path.resolve(__dirname, "./node_modules/react") },
      { find: "react-dom", replacement: path.resolve(__dirname, "./node_modules/react-dom") },
      {
        find: "react/jsx-runtime",
        replacement: path.resolve(__dirname, "./node_modules/react/jsx-runtime"),
      },
      {
        find: "react/jsx-dev-runtime",
        replacement: path.resolve(__dirname, "./node_modules/react/jsx-dev-runtime"),
      },
    ],
    dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime"],
  },
  build: {
    target: "esnext",
    minify: false,
    cssMinify: false,
    sourcemap: false,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      maxParallelFileOps: 8,
      treeshake: false,
      external: ["three", /^three\/examples\/jsm\//, "three-pathfinding"],
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (
              id.includes("/node_modules/react/") ||
              id.includes("/node_modules/react-dom/") ||
              id.includes("/node_modules/react-router/") ||
              id.includes("/node_modules/react-router-dom/") ||
              id.includes("/node_modules/clsx/") ||
              id.includes("/node_modules/tailwind-merge/")
            ) {
              return "vendor-react";
            }
            if (id.includes("/node_modules/lucide-react/")) {
              return "vendor-icons";
            }
            if (
              id.includes("/node_modules/motion/") ||
              id.includes("/node_modules/framer-motion/")
            ) {
              return "vendor-motion";
            }
            if (
              id.includes("/node_modules/recharts/") ||
              id.includes("/node_modules/@xyflow/") ||
              id.includes("/node_modules/d3-")
            ) {
              return "vendor-viz";
            }
            if (id.includes("/node_modules/pdfjs-dist/")) {
              return "vendor-pdfjs";
            }
            if (id.includes("/node_modules/pdf-lib/")) {
              return "vendor-pdflib";
            }
            if (id.includes("/node_modules/html-to-image/")) {
              return "vendor-pdf";
            }
            if (
              id.includes("/node_modules/qrcode/") ||
              id.includes("/node_modules/qrcode.react/") ||
              id.includes("/node_modules/html5-qrcode/")
            ) {
              return "vendor-qrcode";
            }
            if (id.includes("/node_modules/@supabase/")) {
              return "vendor-supabase";
            }
            if (id.includes("/node_modules/react-markdown/")) {
              return "vendor-markdown";
            }
            if (
              id.includes("/node_modules/dexie/") ||
              id.includes("/node_modules/papaparse/") ||
              id.includes("/node_modules/zod/") ||
              id.includes("/node_modules/zustand/")
            ) {
              return "vendor-data";
            }
            if (
              id.includes("/node_modules/socket.io-client/") ||
              id.includes("/node_modules/engine.io-client/")
            ) {
              return "vendor-realtime";
            }
          }
        },
      },
    },
  },
});
