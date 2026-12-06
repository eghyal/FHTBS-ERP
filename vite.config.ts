import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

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

  if (url.origin === self.location.origin && /\\.(?:css|png|ico|svg|woff2?)$/i.test(url.pathname)) {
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
          '    <script id="vite-plugin-pwa:register-sw" src="/registerSW.js"></script>\n  </head>'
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
      enforce: "post",
      transform(code, id) {
        if (id.includes("vite/dist/client/client.mjs")) {
          return {
            code: code.replace(
              "transport.connect(createHMRHandler(handleMessage));",
              "/* HMR WebSocket connection disabled */"
            ),
            map: null,
          };
        }
      },
    },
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
    exclude: [
      "onnxruntime-web",
      "@huggingface/transformers",
      "recast-navigation",
      "@recast-navigation/core",
      "@recast-navigation/generators",
      "@recast-navigation/three",
      "@recast-navigation/wasm",
    ],
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "react-router-dom",
      "lucide-react",
      "motion/react",
      "recharts",
      "qrcode",
      "qrcode.react",
      "date-fns",
      "socket.io-client",
      "zustand",
      "clsx",
      "tailwind-merge",
    ],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    target: "es2020",
    minify: "esbuild",
    cssMinify: "esbuild",
    sourcemap: false,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (
              id.includes("/node_modules/react/") ||
              id.includes("/node_modules/react-dom/") ||
              id.includes("/node_modules/react-router/") ||
              id.includes("/node_modules/react-router-dom/")
            ) {
              return "vendor-react";
            }
            if (id.includes("/node_modules/lucide-react/")) {
              return "vendor-icons";
            }
            if (id.includes("/node_modules/motion/") || id.includes("/node_modules/framer-motion/")) {
              return "vendor-motion";
            }
            if (id.includes("/node_modules/three/")) {
              return "vendor-three";
            }
            if (
              id.includes("/node_modules/recharts/") ||
              id.includes("/node_modules/@xyflow/") ||
              id.includes("/node_modules/d3-")
            ) {
              return "vendor-viz";
            }
            if (
              id.includes("/node_modules/jspdf/") ||
              id.includes("/node_modules/jspdf-autotable/") ||
              id.includes("/node_modules/html-to-image/") ||
              id.includes("/node_modules/html2canvas/")
            ) {
              return "vendor-pdf";
            }
            if (
              id.includes("/node_modules/qrcode/") ||
              id.includes("/node_modules/qrcode.react/") ||
              id.includes("/node_modules/html5-qrcode/")
            ) {
              return "vendor-qrcode";
            }
            if (
              id.includes("/node_modules/@mediapipe/") ||
              id.includes("/node_modules/onnxruntime-web/")
            ) {
              return "vendor-vision";
            }
            if (id.includes("/node_modules/@supabase/")) {
              return "vendor-supabase";
            }
            if (id.includes("/node_modules/react-markdown/")) {
              return "vendor-markdown";
            }
            if (id.includes("/node_modules/firebase/") || id.includes("/node_modules/@firebase/")) {
              return "vendor-firebase";
            }
            if (
              id.includes("/node_modules/dexie/") ||
              id.includes("/node_modules/papaparse/") ||
              id.includes("/node_modules/zod/") ||
              id.includes("/node_modules/zustand/") ||
              id.includes("/node_modules/date-fns/")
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
