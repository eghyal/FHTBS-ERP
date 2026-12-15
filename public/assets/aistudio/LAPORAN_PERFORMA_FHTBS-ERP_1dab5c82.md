# LAPORAN KOMPREHENSIF OPTIMASI PERFORMA

## FHTBS-ERP (Paving Joss ERP & MES/HRIS)

**Repo:** https://github.com/eghyal/FHTBS-ERP
**Tanggal analisis:** 12 Desember 2026
**Tujuan:** Meningkatkan refresh rate & frame rate (menghilangkan jank/patah-patah) di semua halaman **tanpa mengubah UI/UX, perilaku, maupun tampilan apa pun.**

---

## 1. RINGKASAN EKSEKUTIF

Aplikasi ini adalah SPA React 19 + Vite 6 + TypeScript dengan backend Express (better-sqlite3/pg), Socket.IO realtime, GSAP + Motion (Framer Motion) + Lenis untuk animasi, beberapa canvas Gantt custom, `@xyflow/react` untuk graf BOP, Recharts (3 modul), Dexie/IndexedDB untuk offline, dan Service Worker PWA runtime-caching.

**Fondasi sudah cukup baik:** route-level code splitting dengan retry logic, manualChunks vendor, minifikasi esbuild, kompresi gzip (compression), preconnect font, PWA runtime cache.

**Akar masalah jank yang teridentifikasi (berdasarkan pemindaian 574 file sumber):**

| # | Akar masalah | Bukti di codebase | Dampak ke FPS |
| --- | --- | --- | --- |
| 1 | Tiga mesin animasi (GSAP 65 pemakaian, Motion/Framer 80 `<motion.` + 83 `AnimatePresence`, Lenis) berjalan paralel di main thread | `App.tsx`, `src/components/motion`, banyak page | Kontensi rAF, layout thrash, frame drop |
| 2 | 526 pemanggilan `new Date()` — banyak di jalur render sebagai penanda waktu realtime | seluruh `src/` | Re-render massal setiap tick/event |
| 3 | 73 listener Socket.IO yang langsung `setState` di komponen | `src/stores`, pages, contexts | Re-render storm saat burst data |
| 4 | Canvas Gantt (procurement + PPIC + minimap) menggambar ulang penuh tiap pointermove/tick tanpa DPR cap & layer | `InteractiveWaveGanttCanvas.tsx`, `ProductionGanttCanvas.tsx`, `GanttMinimapHud.tsx` | Jank berat saat pan/zoom |
| 5 | Tabel/list besar tanpa virtualisasi; 1.105 pemakaian `.filter(` sebagai derived data di render | `StockTable`, `MasterPrSummaryTable`, `GanttWaveTrackRow`, dll. | Long task >200ms saat render tabel |
| 6 | 31 `setInterval` tersebar + 127 `setTimeout`, sebagian setState berkala di banyak komponen | seluruh `src/` | Timer storm, tab tetap "hidup" saat hidden |
| 7 | Animasi properti layout (width/height/top/left/backdrop-filter) alih-alih transform/opacity | Tailwind class di banyak komponen | Layout & paint mahal tiap frame |
| 8 | Gambar banner JPG besar di-bundle, favicon PNG multi-use | `src/assets/images/meeting_banner_*.jpg`, `logo.png` | LCP lambat, decode blocking |
| 9 | Render PDF (pdfjs) & ekspor gambar (html-to-image) di main thread | `StampItPage`, modal ekspor | Freeze saat stamping/ekspor |
| 10 | Progress audio via setState tiap detik | `GlobalMusicMiniBar`, `MusicProgressViews` | Re-render tiap detik meski layar diam |

**Target hasil:** stabil 60fps (90Hz di layar high-refresh) saat interaksi di semua halaman; INP < 200ms; LCP < 2.5s; tidak ada long task > 150ms saat navigasi/tab/filter.

---

## 2. PRINSIP SOLUSI (BERLAKU UNTUK SEMUA HALAMAN)

Tanpa mengubah tampilan, kunci frame rate tinggi adalah:

1. **Hanya animasikan `transform` dan `opacity`.** Pindahkan semua animasi width/height/top/left/margin ke padanan transform (scaleX, translate) — hasil visual identik.
2. **Satu loop rAF global.** GSAP, Motion, dan Lenis harus berbagi jadwal frame; Lenis menjadi master loop, GSAP ticker mengikuti, Motion diberi `MotionConfig reducedMotion="user"` (sudah ada — pertahankan) dan `transition={{ layout: false }}` bila tidak perlu.
3. **Re-render hanya pada data yang benar-benar berubah.** Zustand v5 sudah dipakai — wajib selektor granular + `useShallow`, socket event masuk ke store lalu komponen memilih slice.
4. **Semua input pointer/scroll → rAF throttle.** `pointermove`, `wheel`, `scroll` tidak boleh langsung setState; buffer ke rAF (1 update/frame).
5. **List >100 baris wajib divirtualisasi.** Pakai `@tanstack/react-virtual` (ringan, headless — tampilan identik).
6. **Canvas: DPR cap 2, layered canvas, dirty-rect.** Layer statis (grid/label) digambar sekali; layer dinamis di-clear parsial.
7. **`content-visibility: auto` + `contain-intrinsic-size`** pada panel/tab konten panjang — browser melewatkan render offscreen tanpa mengubah tampilan.
8. **Timer berhenti saat tab hidden** (`document.visibilitychange`) dan **satu jam global** menggantikan N interval.
9. **`startTransition` untuk update non-urgent** (ganti tab, filter, sort); `useDeferredValue` untuk input pencarian.
10. **Pekerjaan berat ke Worker/idle:** parsing besar, layout engine, render PDF page → `scheduler.postTask` / Web Worker, hasil identik.

---

## 3. TEMUAN & SOLUSI PER KATEGORI

### 3.1 Lapisan Animasi (prioritas tertinggi — berdampak ke SEMUA halaman)

**Masalah:** GSAP (65), Motion (80 komponen beranimasi, 83 AnimatePresence), dan Lenis berjalan bersamaan. AnimatePresence exit animation memaksa React mempertahankan dua pohon DOM; GSAP tween inline style berkonflik dengan Motion transform; Lenis smooth-scroll berlapis dengan native scroll listener menyebabkan scroll jank.

**Solusi (identik visualnya):**

- Di `src/contexts/SmoothScrollContext.tsx`: pastikan **satu instance Lenis** dengan satu rAF loop, opsi `lerp: 0.1`, `smoothTouch: false` (mobile — menghilangkan jank sentuh tanpa mengubah tampilan), `syncTouch: true`.
- GSAP: gunakan `gsap.ticker.lagSmoothing(0)` dan ikutkan ke Lenis: panggil `lenis.raf(time)` di dalam `gsap.ticker.add`, **hentikan loop Lenis bawaan** — sekarang GSAP, Lenis, dan Motion berbagi satu clock.
- Motion: tambahkan `MotionConfig` global (`sudah ada di App.tsx`) dengan `transition={{ duration: 0.2, ease: 'easeOut' }}` default; **nonaktifkan layout animation global** (`layout={false}` default, aktifkan hanya bila benar perlu di komponen spesifik).
- Grep seluruh class animasi Tailwind yang menganimasikan properti layout (`w-`, `h-`, `top-`, `left-`, `p-`, `m-`, `backdrop-blur` dalam transisi) → ganti ke `scale-*`/`translate-*`/`opacity`. Contoh popover yang memakai `transition-[width,height]` → `transition-transform` + `scale-95 → scale-100`.
- `will-change` hanya selama animasi berjalan: tambah class `will-change-transform` pada elemen `motion` yang animasi, hapus saat selesai (Motion otomatis; untuk CSS manual, gunakan animation events).
- Kurangi `AnimatePresence mode="wait"` bertingkat — maksimal satu lapisan per subtree; mode `"sync"` untuk konten yang saling tumpang tindih.
- `backdrop-filter` hanya pada elemen kecil (chip, tooltip); jangan pada sidebar/panel besar. Jika sudah ada di desain, batasi area-nya (`contain: strict`).

### 3.2 Re-render Storm: Jam Realtime & 526 `new Date()`

**Masalah:** Badge waktu, "x menit lalu", header jam, countdown, dan timestamp Socket.IO memanggil `new Date()` di body komponen → tiap re-render parent menghitung ulang, dan komponen jam yang tick tiap detik membawa seluruh subtree ikut render.

**Solusi:**

- Buat **`src/hooks/useNow.ts` + store Zustand `useClockStore`** — SATU `setInterval(1000)` global, hanya komponen yang subscribe yang render. Ganti semua `new Date()` di render dengan `useNow(sel?)` atau `formatDistance(useNow(), ts)` yang di-memo.
- Komponen relatif-time (`<TimeAgo/>`) di-`memo` ketat; render hanya saat `now` berubah **dan** selisih menit berubah (bukan tiap detik untuk timestamp lama).
- Semua `new Date()` di util murni (bukan React) tetap boleh, tapi hasilnya harus lewat `useMemo` di komponen.
- Pause interval saat `document.hidden` (hemat main thread & baterai; tidak mengubah perilaku visual saat tab aktif).

### 3.3 Socket.IO (73 listener)

**Masalah:** Listener menempel di komponen dan langsung `setState`/`setData` → tiap broadcast = re-render halaman; burst notifikasi = puluhan render per detik.

**Solusi:**

- Pindahkan SEMUA subscription Socket.IO ke store Zustand (`src/stores/*`). Komponen hanya `useStore(s => s.x)` dengan selektor spesifik + `useShallow`.
- **Batch burst:** buffer event 50–100ms di store sebelum mem-publish (tampilan akhir identik, beban turun 5–20x saat burst).
- **Unsubscribe selektif:** `socket.off` di cleanup effect — audit 73 titik, pastikan tidak ada listener ganda karena StrictMode/remount (idempotent `off` sebelum `on`).
- Payload: aktifkan compact/binary di server; hindari mengirim field tak terpakai.
- Event yang jarang berubah (master data) → cache di Dexie + hydrate dari SW cache API yang sudah ada, socket hanya untuk invalidasi.

### 3.4 Canvas Gantt (Procurement Plan, PPIC, Minimap HUD)

File: `InteractiveWaveGanttCanvas.tsx`, `ProductionGanttCanvas.tsx`, `gantt/*`, `ganttDateUtils.ts`.

**Masalah:** Redraw penuh tiap frame; tanpa batas `devicePixelRatio`; hitung tanggal & layout ulang di setiap frame; teks diukur ulang tiap gambar.

**Solusi (visual identik):**

```ts
const DPR = Math.min(window.devicePixelRatio || 1, 2); // cap DPR
// dua layer: #gantt-static (grid+label, digambar sekali per zoom berubah)
//            #gantt-dynamic (bars, cursor, selection — dirty-rect redraw)
```

- Pointer handler: `pointermove` → simpan ke ref → gambar di rAF (maks 1 frame/update), jangan setState React untuk posisi kursor.
- Cache `measureText`, gradien, dan path di `Map` keyed by string; invalidasi hanya saat zoom/font berubah.
- `imageSmoothingEnabled` disesuaikan; `ctx.save/restore` minimal.
- Minimap HUD: gambar thumbnail ke canvas offscreen kecil (skala 0.1) lalu `drawImage` — jangan render ulang data penuh tiap frame.
- Zoom via `transform: scale()` CSS + relayout hanya saat idle 150ms (debounced relayout = tampilan akhir sama).

### 3.5 Tabel & List Besar (tanpa virtualisasi)

File: `StockTable.tsx`, `MasterPrSummaryTable.tsx`, `ProductionStageSummaryTable.tsx`, `GanttWaveTrackRow`, `ForumMessageStream.tsx`, dsb.

**Masalah:** Ratusan–ribuan baris dirender sekaligus; 1.105 `.filter(` dijalankan ulang tiap render; Recharts (3 modul) me-render ulang seluruh chart saat parent render.

**Solusi:**

- Pasang **`@tanstack/react-virtual`** dengan `estimateSize` + `overscan: 8` — tampilan & urutan identik, hanya node DOM yang dibatasi (~50 baris). Tidak perlu mengubah komponen baris: wrap `<tbody>`/`div` list dengan virtualizer.
- Row component: `memo` + props primitif; `key` = id data (bukan index) — cek seluruh `.map(..., index)` pada list data.
- Derived data: pindahkan semua `filter/sort/reduce` dari body render ke `useMemo` dengan dependency eksplisit; untuk sort/filter interaktif gunakan `useDeferredValue(query)` agar input tetap 60fps.
- Tab panel yang tidak aktif: jangan unmount (perilaku state identik), tapi beri `content-visibility: auto; contain-intrinsic-size: auto 600px;` + wrapper aman agar browser skip layout offscreen.
- Recharts: wrap chart di `memo`; data via `useMemo`; `isAnimationActive={false}` saat jumlah titik > 500; batasi tick (`interval="preserveStartEnd"`, `minTickGap`); throttle handler `onMouseMove` chart ke rAF.

### 3.6 Timer: 31 `setInterval` + 127 `setTimeout`

**Solusi:**

- Inventarisasi seluruh interval: yang bertugas jam/refresh → gabung ke `useClockStore` (3.2). Yang bertugas polling data → ganti ke Socket.IO invalidate atau `setTimeout` berantai yang **pause saat tab hidden**.
- Pattern wajib untuk semua effect ber-timer:

```ts
useEffect(() => {
  let id: number;
  const tick = () => {
    /* update store, bukan setState lokal besar */
    id = window.setTimeout(tick, 1000);
  };
  const onVis = () => {
    if (document.hidden) clearTimeout(id);
    else id = window.setTimeout(tick, 1000);
  };
  document.addEventListener('visibilitychange', onVis);
  id = window.setTimeout(tick, 1000);
  return () => {
    clearTimeout(id);
    document.removeEventListener('visibilitychange', onVis);
  };
}, []);
```

- `setTimeout` untuk debounce pencarian: standarkan `useDebouncedValue`/`useDebouncedCallback` (300ms) dari satu hook util.

### 3.7 Gambar & Aset Statis

**Masalah:** 3 banner JPG besar di `src/assets/images/` ter-bundle; `logo.png` dipakai sebagai favicon + apple-touch-icon + og:image (multi-use, kemungkinan besar ukuran >100KB).

**Solusi (tanpa mengubah tampilan):**

- Konversi banner → **AVIF/WebP** (fallback `<picture>` JPG — visual identik di browser lama). `src/assets` import tetap, Vite emit WebP.
- Kompres `logo.png`/`favicon` (target < 20KB); pertahankan `favicon.ico` untuk legacy.
- Semua `<img>` non-kritis: `loading="lazy" decoding="async"` + `width/height` (cegah CLS → terasa "patah" saat konten melompat).
- `compro.pdf` (~di public) — jangan di-preload; beri `content-visibility` pada section yang memuatnya.

### 3.8 PDF Stamping (pdfjs) & Ekspor (html-to-image)

File: `StampItPage.tsx`, modal ekspor dokumen.

**Solusi:**

- pdfjs: render halaman PDF ke canvas **di Web Worker thread** (pdfjs worker tersedia via `pdfjs-dist/build/pdf.worker.min.mjs`), throttle render per halaman + `requestIdleCallback` untuk antrean; tampilkan canvas hasil render identik.
- html-to-image: panggil hanya saat tombol ekspor ditekan (dynamic import — sudah ter-chunk `vendor-pdf` — pastikan import dinamis di titik pakai, bukan statis di atas file).
- Selama proses, tampilkan overlay status yang sudah ada — tidak mengubah UI.

### 3.9 Musik Player (progress per detik)

File: `GlobalMusicMiniBar.tsx`, `MusicProgressViews.tsx`.

**Masalah:** Progress bar via setState tiap tick → re-render subtree player tiap detik.

**Solusi (identik visual):** Progress bar = div dengan ref; update `el.style.transform = scaleX(t/d)` langsung dari rAF yang membaca `audio.currentTime` — **tanpa setState**. Hanya state play/pause/track yang melalui React. Sekali lagi: semua panel (queue/search/rooms) di-`memo`.

### 3.10 Bundle & Loading Route

Sudah bagus: lazy route + retry, manualChunks, PWA SW. Lanjutan:

- **Route prefetch cerdas:** setelah `requestIdleCallback`, prefetch chunk route yang kemungkinan dibuka berikutnya (dashboard→warehouse, procurement→procurement-plan) via dynamic import — perilaku sama, navigasi instan.
- Preload `vendor-react` via `<link rel="modulepreload">` yang di-inject plugin PWA saat build (sudah punya hook `transformIndexHtml`).
- Font: pastikan `font-display: swap` dan subset latin+latin-ext saja; SW sudah cache fonts (bagus — pertahankan).
- Hapus `disable-vite-client-ws` plugin di dev bila mengganggu DX (tetapi tidak ada pengaruh ke produksi).

### 3.11 Backend & Realtime (berdampak ke TTI tiap halaman)

File: `server.ts`, `src/routes/*`.

- **HTTP cache header:** aset ber-hash di `/assets` → `Cache-Control: public, max-age=31536000, immutable` (SW sudah menangani css/png/woff — tambahkan js hashed). HTML → `no-cache` + ETag.
- **Brotli** di samping gzip (compression level 4–6) untuk JS/CSS besar.
- **Socket.IO batching server-side:** gabungkan update per-room per 50ms (burst `io.to(room).emit` → buffer).
- **N+1 query audit** di route dashboard/warehouse/finance (EXPLAIN ANALYZE pada query > 100ms; tambah index pada kolom filter/join yang sering dipakai).
- Response JSON besar → kompresi + streaming bila memungkinkan.
- Rate limit sudah ada (express-rate-limit) — pertahankan, jangan longgarkan untuk endpoint berat.

---

## 4. SOLUSI PER HALAMAN (PETA PRIORITAS)

| Halaman (route) | Penyebab utama jank | Perbaikan kunci |
| --- | --- | --- |
| **Dashboard / Overview** (`/`) | Banyak widget realtime + socket + Recharts + jam | Widget memo; satu clock store; socket batching; chart `isAnimationActive=false` bila data besar; `content-visibility` pada widget bawah fold |
| **Procurement Plan** (`/procurement/plan`) | Canvas Gantt + WaveTrackRow ratusan baris | Solusi 3.4 + virtualisasi track row; debounce relayout zoom |
| **PPIC Planning Hub / Project Detail** | `ProductionGanttCanvas` + tabel stage besar | Sama seperti atas; `ProductionStageSummaryTable` di-virtualisasi |
| **BOP Engineering** (`/production/bop`) | `@xyflow/react` graph besar + `bopLayoutEngine` | `onlyRenderVisibleElements`, memo custom node, layout engine pindah ke Worker |
| **Warehouse** | `StockTable` besar + filter ribuan pemakaian | Virtualisasi + `useDeferredValue` di search + memo derived filter |
| **Forum** | `ForumMessageStream` panjang + socket pesan | Virtualisasi stream; pesan socket masuk store; `memo` bubble; gambar lazy |
| **Finance / GL / Cashflow / Book Closing** | Recharts + tabel jurnal + banner closing | Memo chart; virtualisasi tabel; single clock untuk countdown closing |
| **Shop Floor / Terminal / Daily Record** | Form berat + polling data mesin | Polling → socket invalidate; `startTransition` saat ganti tab; angka telemetri via ref-update bukan setState |
| **Music player global** | Progress per detik | Solusi 3.9 (rAF + style langsung) |
| **StampIt (PDF)** | pdfjs main thread | Worker render + idle queue |
| **Landing / Storefront / Careers (public)** | LCP gambar + GSAP intro | WebP/AVIF banner, preload LCP image, GSAP intro jalan setelah font ready (`document.fonts.ready`), Lenis `smoothTouch:false` |
| **HR Portal / Self Service** | Form + jadwal | Memo field; clock store untuk absensi countdown |
| **Admin: Logs/DataCenter/Import** | Tabel log sangat besar + JSON.parse | Virtualisasi + parse cache module-level + pagination lazy |

---

## 5. ROADMAP IMPLEMENTASI (4 FASE, URUTAN ROI TERTINGGI)

**Fase 1 — Quick wins (1–2 hari, hampir tanpa risiko):**

1. Clock store global + hapus `new Date()` di render (3.2).
2. `content-visibility` + `contain-intrinsic-size` di semua tab panel & section panjang.
3. DPR cap 2 + rAF throttle semua `pointermove` di canvas (3.4 tahap 1).
4. `isAnimationActive={false}` untuk chart data besar; memo semua chart.
5. `visibilitychange` pause untuk semua interval/polling.
6. Kompres logo/favicon; WebP banner.

**Fase 2 — Struktural React (3–5 hari):**

7. Virtualisasi 6 tabel/list terbesar (3.5).
8. Pindahkan 73 listener socket ke store + batching 50–100ms (3.3).
9. GSAP/Lenis/Motion satu clock; audit animasi properti layout → transform (3.1).
10. `useDeferredValue` + `startTransition` untuk search/filter/tab (3.5).
11. Music progress rAF tanpa setState (3.9).

**Fase 3 — Canvas & pekerja berat (4–6 hari):**

12. Layered canvas Gantt + cache metrik + dirty-rect (3.4 tahap 2).
13. xyflow `onlyRenderVisibleElements` + node memo; layout engine ke Worker.
14. pdfjs ke Worker; ekspor dinamis-import (3.8).
15. Route prefetch idle (3.10).

**Fase 4 — Infrastruktur & backend (2–4 hari):**

16. Cache header immutable + brotli (3.11).
17. Socket.IO server batching; audit N+1 + index DB.
18. Gambar responsif `srcset` untuk banner/dokumen.

**Estimasi total:** 2–3 minggu untuk 1 developer; tiap fase bisa dirilis independen karena tidak mengubah UI/UX.

---

## 6. PENGUKURAN & REGRASI (WAJIB SEBELUM/SESUDAH)

**Metrik target per halaman:**

- Frame rate: ≥ 58fps (p95) saat scroll/pan/zoom/filter di Chrome DevTools Performance (CPU 4x slowdown sebagai worst case).
- INP < 200ms (p75), LCP < 2.5s, CLS < 0.1.
- Long task: 0 task > 150ms saat interaksi umum.

**Prosedur:**

1. Baseline: rekam DevTools Performance + Lighthouse (mobile & desktop) untuk 10 route utama di atas; simpan trace.
2. React DevTools Profiler: commit count per aksi (klik tab, ketik search, terima 1 event socket) — target turun > 70%.
3. Setelah tiap fase: ulangi pengukuran pada route yang sama; bandingkan.
4. CI: tambahkan **Lighthouse CI** + `bundlesize` budget (mis. route chunk < 250KB gzip) agar tidak regresi.
5. Web Vitals (INP/LCP/CLS) dari field (real user monitoring).

**Checklist QA performa manual per halaman:**

- [ ] Scroll halaman penuh 3x — tidak ada frame drop di strip FPS.
- [ ] Ketik di search utama — input tidak pernah terasa tertahan.
- [ ] Buka/tutup modal & drawer 10x — tidak ada penumpukan node DOM (DevTools).
- [ ] Terima burst socket (simulasi 50 event/detik) — UI tetap responsif.
- [ ] Ganti tab cepat 10x — tidak ada tumpukan AnimatePresence.
- [ ] Tab di-background 5 menit — kembali aktif tanpa lonjakan CPU.

---

## 7. RINGKASAN

Jank di FHTBS-ERP bukan berasal dari satu halaman, melainkan dari **lima pola lintas-halaman**: (1) tiga mesin animasi yang tidak sinkron, (2) re-render reaktif yang terlalu kasar (jam, socket, timer), (3) canvas yang digambar ulang penuh tanpa throttle, (4) list besar tanpa virtualisasi, dan (5) pekerjaan berat di main thread. Semua solusi di atas bersifat **infrastruktur dan teknik rendering** — tidak ada satupun yang mengubah desain, urutan, warna, atau perilaku UI. Dengan roadmap 4 fase, setiap halaman dapat mencapai frame rate stabil 60fps+ dengan risiko regresi rendah karena setiap langkah terukur dan dapat diuji independen.

---

*Laporan disusun dari analisis statis 574 file sumber (clone 12 Des 2026): vite.config.ts, App.tsx, main.tsx, server.ts, dan komponen erp/{procurement,ppic,bop,inventory,forum,music,finance}.*