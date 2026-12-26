import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import * as esbuild from "esbuild";
import path from "path";
import fs from "fs";
import os from "os";
import { createRequire } from "module";

const cjsRequire = createRequire(import.meta.url);

const CJS_NAMED_EXPORT_PACKAGES = new Set([
  "react",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "react-dom",
  "react-dom/client",
]);

const JS_RESERVED_WORDS = new Set([
  "default",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "new",
  "null",
  "return",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
  "let",
  "static",
  "implements",
  "interface",
  "package",
  "private",
  "protected",
  "public",
  "await",
]);

function buildCjsEsmWrapper(specifier: string): { resolvedPath: string; code: string } | null {
  try {
    const resolvedPath = cjsRequire.resolve(specifier);
    const mod = cjsRequire(resolvedPath);
    if (!mod || (typeof mod !== "object" && typeof mod !== "function")) {
      return null;
    }
    const keys = Object.keys(mod).filter(
      (k) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) && !JS_RESERVED_WORDS.has(k),
    );
    const lines = [
      `import __cjsMod from ${JSON.stringify(resolvedPath)};`,
      `export default __cjsMod;`,
    ];
    if (keys.length > 0) {
      lines.push(`export const { ${keys.join(", ")} } = __cjsMod;`);
    }
    return { resolvedPath, code: lines.join("\n") + "\n" };
  } catch {
    return null;
  }
}

const PREBUNDLED_VENDOR_PACKAGES = [
  "react",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "react-dom",
  "react-dom/client",
  "react-router-dom",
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
  "pdf-lib",
] as const;

function collectLucideExportsForBuild(srcDir: string): { hasStarImport: boolean; usedIcons: string[] } {
  const entryPath = path.resolve(__dirname, "node_modules/lucide-react/dist/esm/lucide-react.js");
  const validExports = new Set<string>();
  if (fs.existsSync(entryPath)) {
    try {
      const content = fs.readFileSync(entryPath, "utf8");
      for (const m of content.matchAll(/export\s*\{([^}]+)\}\s*from\s*['"][^'"]+['"]/g)) {
        for (const spec of m[1].split(",")) {
          const parts = spec.trim().split(/\s+as\s+/);
          const exported = (parts[1] || parts[0] || "").trim();
          if (exported && exported !== "icons") validExports.add(exported);
        }
      }
    } catch {
      return { hasStarImport: true, usedIcons: [] };
    }
  }

  const used = new Set<string>();
  let hasStarImport = false;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "__tests__") walk(fullPath);
      } else if (/\.(tsx?|jsx?|mjs)$/.test(entry.name) && !/\.test\.|\.spec\./.test(entry.name)) {
        const code = fs.readFileSync(fullPath, "utf8");
        if (!code.includes("lucide-react")) continue;
        if (/import\s+\*\s+as\s+\w+\s+from\s+['"]lucide-react['"]/.test(code)) {
          hasStarImport = true;
        }
        for (const m of code.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]lucide-react['"]/g)) {
          for (const raw of m[1].split(",")) {
            const trimmed = raw.trim();
            if (!trimmed || trimmed.startsWith("type ")) continue;
            const imported = trimmed.split(/\s+as\s+/)[0].trim();
            if (validExports.size === 0 || validExports.has(imported)) {
              used.add(imported);
            }
          }
        }
      }
    }
  };
  if (fs.existsSync(srcDir)) walk(srcDir);
  return { hasStarImport, usedIcons: [...used].sort() };
}

/**
 * Pre-bundles heavy npm dependencies once via esbuild during production builds so Rollup
 * only parses ~460 app files instead of ~2,000 node_modules files, cutting build time in half.
 */
function vendorPrebundleBuildPlugin(): Plugin {
  const entryMap = new Map<string, string>();
  const emittedAssets: Array<{ fileName: string; source: Uint8Array }> = [];

  return {
    name: "vendor-esbuild-prebundle",
    apply: "build",
    enforce: "pre",
    async buildStart() {
      entryMap.clear();
      emittedAssets.length = 0;

      const lucideEntryPath = path.resolve(__dirname, "node_modules/lucide-react/dist/esm/lucide-react.js");
      const hasLucideEntry = fs.existsSync(lucideEntryPath);
      const { hasStarImport, usedIcons } = hasLucideEntry
        ? collectLucideExportsForBuild(path.resolve(__dirname, "src"))
        : { hasStarImport: false, usedIcons: [] as string[] };
      const lucideCode =
        !hasStarImport && usedIcons.length > 0
          ? `export { ${usedIcons.join(", ")} } from ${JSON.stringify(lucideEntryPath)};\n`
          : `export * from ${JSON.stringify(lucideEntryPath)};\n`;

      const flatKeyToSpecifier = new Map<string, string>();
      const entryPoints: Record<string, string> = {};

      const addEntry = (specifier: string, target: string) => {
        const flatKey = specifier.replace(/[^a-zA-Z0-9_-]/g, "_");
        flatKeyToSpecifier.set(flatKey, specifier);
        entryPoints[flatKey] = target;
      };

      const virtualCjsModules = new Map<string, { resolvedPath: string; code: string }>();

      addEntry("lucide-react", hasLucideEntry ? "__virtual_lucide__" : "lucide-react");
      for (const pkg of PREBUNDLED_VENDOR_PACKAGES) {
        if (pkg === "pdfjs-dist") {
          addEntry(pkg, path.resolve(__dirname, "./node_modules/pdfjs-dist/build/pdf.min.mjs"));
        } else if (pkg === "pdf-lib") {
          addEntry(pkg, path.resolve(__dirname, "./node_modules/pdf-lib/dist/pdf-lib.esm.min.js"));
        } else if (CJS_NAMED_EXPORT_PACKAGES.has(pkg)) {
          const wrapper = buildCjsEsmWrapper(pkg);
          if (wrapper) {
            const virtualId = `__virtual_cjs__:${pkg}`;
            virtualCjsModules.set(virtualId, wrapper);
            addEntry(pkg, virtualId);
          } else {
            addEntry(pkg, pkg);
          }
        } else {
          addEntry(pkg, pkg);
        }
      }

      // Pure in-memory vendor prebundle (write: false) avoids node_modules/.cache EACCES
      // and lockfile mtimeMs churn on clean cloud deploy runners.
      const virtualOutdir = path.join(os.tmpdir(), "pavingjoss-vendor-esbuild");
      const esbuildPlugins: esbuild.Plugin[] = [];
      if (hasLucideEntry) {
        esbuildPlugins.push({
          name: "virtual-lucide-entry",
          setup(build) {
            build.onResolve({ filter: /^__virtual_lucide__$/ }, () => ({
              path: "__virtual_lucide__",
              namespace: "virtual-lucide",
            }));
            build.onLoad({ filter: /^__virtual_lucide__$/, namespace: "virtual-lucide" }, () => ({
              contents: lucideCode,
              loader: "js",
              resolveDir: path.dirname(lucideEntryPath),
            }));
          },
        });
      }
      if (virtualCjsModules.size > 0) {
        esbuildPlugins.push({
          name: "virtual-cjs-esm-wrappers",
          setup(build) {
            build.onResolve({ filter: /^__virtual_cjs__:/ }, (args) => ({
              path: args.path,
              namespace: "virtual-cjs-esm",
            }));
            build.onLoad({ filter: /.*/, namespace: "virtual-cjs-esm" }, (args) => {
              const entry = virtualCjsModules.get(args.path);
              if (!entry) return null;
              return {
                contents: entry.code,
                loader: "js",
                resolveDir: path.dirname(entry.resolvedPath),
              };
            });
          },
        });
      }

      const result = await esbuild.build({
        entryPoints,
        outdir: virtualOutdir,
        write: false,
        bundle: true,
        splitting: true,
        format: "esm",
        platform: "browser",
        target: "esnext",
        minify: true,
        treeShaking: true,
        entryNames: "[name]-[hash]",
        chunkNames: "chunk-[hash]",
        define: {
          "process.env.NODE_ENV": '"production"',
          global: "globalThis",
        },
        external: ["*.css", "three", "three/*", "three-pathfinding"],
        plugins: esbuildPlugins,
      });

      for (const outFile of result.outputFiles || []) {
        const baseName = path.basename(outFile.path);
        const assetFileName = `assets/v/${baseName}`;
        emittedAssets.push({ fileName: assetFileName, source: outFile.contents });

        if (!baseName.startsWith("chunk-") && baseName.endsWith(".js")) {
          const flatKey = baseName.replace(/-[A-Z0-9]{8}\.js$/, "");
          const specifier = flatKeyToSpecifier.get(flatKey);
          if (specifier) {
            entryMap.set(specifier, `/${assetFileName}`);
          }
        }
      }
    },
    resolveId(source) {
      const mapped = entryMap.get(source);
      if (mapped) {
        return { id: mapped, external: true };
      }
    },
    generateBundle() {
      for (const asset of emittedAssets) {
        this.emitFile({
          type: "asset",
          fileName: asset.fileName,
          source: asset.source,
        });
      }
      emittedAssets.length = 0;
      entryMap.clear();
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

  const swSource = `const CACHE_PREFIX = 'pavingjoss-v2';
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

export default defineConfig(({ command }) => {
  if (command === "build" && process.env.NODE_ENV !== "production") {
    process.env.NODE_ENV = "production";
  }
  return {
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
    vendorPrebundleBuildPlugin(),
    react(),
    tailwindcss(),
    lightweightPwaPlugin(),
  ],
  esbuild:
    command === "build"
      ? {
          jsx: "automatic",
          jsxDev: false,
          sourcemap: false,
          tsconfigRaw: {
            compilerOptions: {
              experimentalDecorators: true,
              useDefineForClassFields: false,
            },
          },
        }
      : undefined,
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
    alias:
      command === "build"
        ? [{ find: "@", replacement: path.resolve(__dirname, "./src") }]
        : [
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
    emptyOutDir: true,
    target: "esnext",
    minify: false,
    cssMinify: false,
    sourcemap: false,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      maxParallelFileOps: 4,
      treeshake: false,
      external: ["three", /^three\/examples\/jsm\//, "three-pathfinding"],
      onwarn(warning, defaultHandler) {
        if (
          warning.code === "THIS_IS_UNDEFINED" ||
          warning.code === "SOURCEMAP_ERROR" ||
          warning.code === "MODULE_LEVEL_DIRECTIVE"
        ) {
          return;
        }
        defaultHandler(warning);
      },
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
  };
});
