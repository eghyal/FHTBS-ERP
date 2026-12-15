# LAPORAN KOMPREHENSIF
## Deep-Dive & Rekomendasi Solusi Robustness Unit Proses — FHTBS-ERP

**Repo:** https://github.com/eghyal/FHTBS-ERP (branch `main`, bahasa utama TypeScript)  
**Tanggal analisis:** 13 Desember 2026  
**Lingkup:** Bagian A (Unit Proses Production & Procurement) poin 1–6, Bagian B (General) poin 1–2  
**Status validasi:** Seluruh klaim kode telah diverifikasi langsung terhadap repo (718 entri / 612 file, push terakhir 2026-12-12). Detail hasil validasi ada di Lampiran F.

---

## 0. Catatan Metodologi & Temuan Arsitektur (Current State)

Analisis dilakukan dengan memetakan seluruh struktur repo (718 entri / 612 file) dan membaca inti engine yang paling relevan:

- `src/services/procurementPlanEngineService.ts` (4.436 baris / 159.388 byte) — *diverifikasi*
- `src/utils/procurementCalculator.ts` (695 baris)
- Skema tabel `procurement_plans`, `procurement_plan_waves`, `procurement_plan_items` (`src/db/migrations/03_inventory.ts`)
- Modul PPIC: `PpicPlanningHubPage.tsx`, `evaluatePpicTaktAndCapacity` (`taktTimeCalculator.ts`), `scheduleCalculator.ts`
- Shop Floor: `ShopFloorExecutionPage.tsx`, `FloorTerminalPage.tsx`, `DailyRecordWorkspace.tsx`, `terminalDailyRecordRoutes.ts`, `executionRoutes.ts`
- Modul dokumen: `DocumentWorkspacePage.tsx` + `workspace/studio/*`, `StampItPage.tsx`, `stampRoutes.ts`, `stampPdfService.ts`, `stampConverter.ts`, `stampPlacementUtils.ts`
- Modul harga & pemasok: `src/pages/erp/procurement/PricingPage.tsx` (memuat modul Pricing **dan** Sourcing), `src/pages/erp/procurement/VendorsPage.tsx`

Beberapa file halaman tidak dibaca baris-per-baris; pada bagian yang bersifat detail UI murni, asumsi ditandai eksplisit dan direkomendasikan untuk divalidasi saat implementasi dimulai dari file-file tersebut.

**Stack:** React + TypeScript (Vite), Express backend + SQLite (better-sqlite3 via `src/db/database.ts`), adapter Postgres/Firebase/Supabase, RBAC multi-role, PWA, serta **isomorphic calculation engine** — kalkulasi procurement dipakai identik oleh frontend dan backend sehingga tidak ada drift antara preview UI dan data tersimpan. Pola ini menjadi fondasi semua rekomendasi di bawah.

**Modul relevan:**

| Area | File kunci |
|---|---|
| PPIC Planning | `src/pages/erp/ppic/PpicPlanningHubPage.tsx`, `src/components/erp/ppic/workspace/*` (`ProductionGanttCanvas`, `ProductionStageSummaryTable`, `ProductionTelemetryModal`) |
| Procurement Plan Engine | `src/services/procurementPlanEngineService.ts`, `src/utils/procurementCalculator.ts`, `src/components/erp/procurement/ProcurementPlanWorkspace.tsx` |
| Wave Gantt | `src/components/erp/procurement/InteractiveWaveGanttCanvas.tsx`, `gantt/GanttWaveTrackRow.tsx`, `GanttLeftMenuPane.tsx`, `ganttTypes.ts`, `ganttDateUtils.ts` |
| Shop Floor ("Okestra") | `src/pages/erp/production/ShopFloorExecutionPage.tsx`, `src/pages/erp/production/hub/ShopFloorPage.tsx`, `src/components/erp/production/shopfloor/{View,Control,Communicate}Section.tsx` |
| Floor Terminal & Daily Record | `src/pages/erp/production/terminal/FloorTerminalPage.tsx`, `DailyRecordWorkspace.tsx`, `src/routes/production/terminalDailyRecordRoutes.ts` |
| Pricing & Sourcing (SSOT harga) | `src/pages/erp/procurement/PricingPage.tsx` (kedua modul dalam satu halaman), `src/pages/erp/procurement/VendorsPage.tsx` |
| Document Workspace | `src/pages/erp/workspace/DocumentWorkspacePage.tsx`, `src/components/erp/workspace/studio/*`, `src/routes/documents/documentWorkflowExportRoutes.ts` |
| Stamp It | `src/pages/erp/general/StampItPage.tsx`, `src/components/erp/stamp/*`, `src/routes/stampRoutes.ts`, `src/services/stampPdfService.ts` |

**Skema aktual (diverifikasi dari `src/db/migrations/03_inventory.ts`):**

```text
procurement_plans:
total_waves INTEGER DEFAULT 1, lead_time_buffer_days INTEGER DEFAULT 3,
wave_interval_days INTEGER DEFAULT 5, wot_lots_per_wave INTEGER DEFAULT 1,
master_lot_size INTEGER DEFAULT 10, total_wot_lots INTEGER DEFAULT 1,
shift_hours INTEGER DEFAULT 8, factory_factor REAL DEFAULT 85,
total_estimated_budget REAL DEFAULT 0, strategy_mode DEFAULT 'BOP_STAGE_AND_WOT_LOT', status DEFAULT 'ACTIVE'

procurement_plan_waves:
wave_number, wave_name, station_focus, station_id, station_code,
bop_process_summary, wot_lot_range, wot_batch_ratio REAL DEFAULT 1,
priority_focus DEFAULT 'CRITICAL_MAIN', critical/core/supporting_items_count,
target_order_date TEXT NOT NULL, target_arrival_date TEXT NOT NULL,
production_need_date TEXT NOT NULL,          <- kolom jadwal SUDAH ADA, nilainya
estimated_cost REAL DEFAULT 0,                  berasal dari parameter, bukan optimizer
total_qty_units REAL DEFAULT 0,
status DEFAULT 'PLANNED' -> PR -> PO -> GRN,
generated_pr_id/number, generated_po_id/number, generated_pos_json, executed_at

procurement_plan_items:
item_id/code/name, uom DEFAULT 'PCS',
total_project_qty REAL, allocated_wave_qty REAL NOT NULL,   <- REAL: akar masalah desimal
unit_price REAL DEFAULT 0, subtotal_cost REAL DEFAULT 0,    <- SNAPSHOT HARGA LOKAL
lead_time_days INTEGER DEFAULT 4, priority_tier, bom_id,
preferred_supplier_id/name, station_need_date, ...
```

> **Catatan koreksi:** `earliest_order_date` dan `qc_buffer_days` yang disebut pada analisis awal adalah *variabel hasil hitung di engine*, **bukan kolom tabel** — jadwal wave sebenarnya sudah tersimpan di `target_order_date` / `target_arrival_date` / `production_need_date`, sehingga solusi A.1 cukup menulis ke kolom yang sudah ada.

**Fondasi engine procurement yang sudah baik (dipakai ulang, bukan ditulis ulang):**

- Kalender kerja Senin–Jumat: `snapToWorkingDayIso`, `addWorkingDaysIso`, `workingDaysBetweenIso` — *diverifikasi ada di* `procurementCalculator.ts`
- Resolusi lead time bertingkat: `resolveEffectiveLeadTimeDays` (Supplier → Item master → fallback 4 hari kerja) — *diverifikasi*
- `applyLotSizingRule` + MOQ / order-multiple rounding + surplus tracking
- Gate rekonsiliasi 100% baseline kuantitas BOM/PR (`evaluateProcurementReconciliation`) — *diverifikasi*
- `syncPlanWavesWithMasterDatesByPlanId()` mensinkronkan wave dengan *Setup & Master Station Schedule* (`master_start_date`, `total_wot_lots`, `master_lot_size`) — *diverifikasi ada (dipanggil 2× di engine)*
- Kolom `allocated_wave_qty REAL` → akar masalah nilai desimal untuk UOM countable

---

## A. SOLUSI UNIT PROSES ROBUST

### A.1 — Procurement Plan: Wave Count & Schedule Deterministik dari Production Plan (PPIC)

**Masalah (root cause, diverifikasi di kode).** Di `procurementPlanEngineService.ts`, fungsi `buildManufacturingWaveSimulation()`:

```ts
// VERIFIED verbatim di repo:
const totalWotLots = Math.max(1, masterSchedule.total_wot_lots);
const defaultLotsPerWave = Math.max(
  1,
  Math.ceil(totalWotLots / Math.min(3, Math.max(1, totalWotLots))),  // <- "3" hardcoded
);
const wotLotsPerWave = Math.max(
  1,
  Math.min(totalWotLots, Number(params.wot_lots_per_wave) || defaultLotsPerWave),
);
```

1. Jumlah wave default selalu dibatasi 3 (proyek besar) atau default DB `total_waves = 1`. Jumlah wave tidak diturunkan dari pertimbangan ekonomis (MOQ supplier, lot ekonomis, lead time, biaya simpan) → sering tidak make sense.
2. Kolom jadwal `target_order_date` / `target_arrival_date` / `production_need_date` sudah ada dan NOT NULL, tetapi nilainya dihitung dari parameter statis (`wave_interval_days = 5` default, `wot_lots_per_wave` dari user) lalu disinkronkan pasif via `syncPlanWavesWithMasterDatesByPlanId()` — tidak ada optimizer yang menentukan jumlah wave dan jadwal ideal dari production plan (MPS + takt).
3. `allocated_wave_qty REAL` → pembagian antar wave menghasilkan desimal, padahal UOM seperti PCS/SET/UNIT tidak bisa desimal.

**Solusi — fungsi baru `suggestOptimalWaveCount()` di `procurementCalculator.ts` (isomorphic, konsisten UI↔backend):**

```text
Input  : masterSchedule (master_start_date, total_wot_lots, master_lot_size, takt),
         bom_items[], supplier_catalog[] (moq, order_multiple, lead_time_days,
         packing_capacity, unit_price), storage_cost_per_lot_day,
         wave_interval_days, qc_buffer_days, transport_min_batch
Output : { ideal_waves, lots_per_wave[], confidence, rationale[],
           waves: [ { wave_no, target_order_date, target_arrival_date,
                      production_need_date, itemAllocations[] } ] }

Algoritma jumlah wave:
  candidateWaves N e [1 .. min(totalWotLots, max_by_transport)] (mis. MAX 5)
  Untuk tiap N:
    - feasibility: qty per wave = ceil(lots/N) x lot_size harus memenuhi MOQ
      SEMUA item material (bila tidak, N ditolak)
    - cek kapasitas transport/packing per wave
    - biaya(N) = biaya simpan sisa material x hari tertahan + fixed_cost_per_wave x N
    - penalti interval: wave x wave_interval_days tidak boleh melewati total float
      = workingDaysBetween(plan_start, first_station_need_date) - longest_lead_time
  Pilih N feasible dengan biaya minimum; fallback N=1 dengan rationale eksplisit.
```

**Logika jadwal (back-scheduling dari MPS + takt) — menulis ke kolom yang sudah ada:**

```text
Untuk wave ke-i (1-indexed), lots_per_wave L:
  lot_start_i            = 1 + S_{k<i} L_k
  production_need_date_i = master_start_date + takt_days x (lot_start_i + L_i - 1)
  target_arrival_date_i  = snapToWorkingDayIso(production_need_date_i - qc_buffer_days)
  target_order_date_i    = snapToWorkingDayIso(
                             target_arrival_date_i
                             - resolveEffectiveLeadTimeDays(supplierLT, itemLT)
                             - lead_time_buffer_days
                           )      // DEFAULT 3, sudah ada di skema
```

**Pembulatan kuantitas:**

```text
allocated_qty = applyLotSizingRule( Math.ceil(allocated_wave_qty), policy )

UOM countable (PCS, SET, UNIT, BOX, PAIL, ROLL...) -> WAJIB integer
UOM measurable (M, M2, M3, KG, L...) -> boleh 2 desimal
Simpan class UOM di master items (kolom baru uom_class INTEGER|DECIMAL)
Surplus hasil rounding di-track (surplus tracking engine sudah ada)
```

**Implementasi konkret:**

- Skema items: tambah `uom_class TEXT DEFAULT 'INTEGER'`.
- Skema `procurement_plan_waves` — tambah kolom audit saja (kolom jadwal sudah ada): `order_deadline TEXT`, `schedule_source TEXT DEFAULT 'AUTO'`, `schedule_locked_by TEXT`, `schedule_locked_at TEXT`.
- Skema `procurement_plans`: tambah `wave_strategy TEXT DEFAULT 'AUTO'`, `auto_wave_snapshot_json TEXT`.
- Engine: di `buildManufacturingWaveSimulation()`, ganti `defaultLotsPerWave` dengan hasil `suggestOptimalWaveCount()`; tulis hasil ke `target_order_date` / `target_arrival_date` / `production_need_date` existing + kolom audit baru.
- UI (`ProcurementPlanWorkspace.tsx`): field "Jumlah Wave" berubah menjadi read-only chip "Auto: N wave (kalkulasi sistem)" + tombol "Ubah manual"; banner "Schedule otomatis dari Production Plan (MPS)" + tombol Regenerate dan Lock/Ubah Manual (men-set `schedule_source='MANUAL'`, tercatat di `AuditTimeline.tsx` yang sudah ada).
- Tampilkan `rationale[]` ("dipilih 5 wave: MOQ supplier X=200 unit, biaya simpan minimal").
- Gate: sebelum generate PR/PO, seluruh item countable wajib integer — masukkan ke `evaluateProcurementReconciliation`.

**Acceptance criteria A.1:** wave terisi otomatis dari production plan; mengubah production plan mengubah rekomendasi wave; nol nilai desimal untuk UOM countable; proyek 12 lot kecil → 1–2 wave; proyek 60 lot dengan MOQ ketat → jumlah wave ≠ 3 kecuali memang optimal; semua wave punya tanggal order & arrival yang dilacak mundur ke takt MPS; perubahan manual ter-audit (`schedule_source`, `AuditTimeline`).

### A.2 — Gantt: Variabel dari Station → Material (BOM)

**Masalah.** `GanttWaveTrackRow.tsx` + `InteractiveWaveGanttCanvas.tsx` memodelkan track per `station_focus`/`station_id` (kolom ini memang ada di `procurement_plan_waves`). Masalahnya: satu stasiun memproses banyak material dari BOM, dan satu material bisa melewati banyak stasiun — variabel yang benar untuk pengadaan adalah material, bukan stasiun.

**Solusi — dua-mode Gantt material-centric (refactor `InteractiveWaveGanttCanvas.tsx` + `GanttWaveTrackRow.tsx`):**

1. `ganttTypes.ts` diperluas:

```ts
interface GanttMaterialTrack {
  material_id: string;
  material_code: string;
  material_name: string;
  uom: string;
  total_project_qty: number;
  supplier_id: string | null;      // dari procurement_plan_items.preferred_supplier_id
  track_type: "MATERIAL";           // pengganti station_focus sebagai key track
  waves: GanttWaveSegment[];
}

interface GanttWaveSegment {
  wave_id: string; wave_number: number;
  allocated_wave_qty: number;       // dari procurement_plan_items.allocated_wave_qty
  order_date: string; arrival_date: string; need_date: string;
  status: WaveStatus;               // reuse status existing (PLANNED -> PR_... -> PO_... -> GRN)
  lot_range: string;                // wot_lot_range existing
}
```

2. Baris (y-axis) = material/item dari `procurement_plan_items` (GROUP BY item). Segment = wave. Mode switch: MATERIAL VIEW (default untuk procurement plan) dan STATION VIEW (legacy, tetap tersedia untuk beban stasiun). State mode di store gantt lokal.
3. Tooltip/inspector: qty per wave, tanggal order/arrival/need, supplier, status PR/PO.
4. Canvas: dirender dari GROUP BY `material_id` atas `procurement_plan_items`; `GanttLeftMenuPane` menjadi daftar material (search + filter supplier), bukan daftar stasiun.
5. Konsistensi: view material = read model yang sama dengan input optimizer A.1; menggeser segmen wave di canvas menulis ulang tanggal/qty via `src/routes/purchasing/procurementPlanMutationRoutes.ts` (diverifikasi ada).
6. Backend: endpoint baru `GET /api/procurement/plans/:id/gantt-by-material` di `procurementPlanQueryRoutes.ts` — pivot item × wave (data sudah ada, tinggal query reshape).
7. `ProductionGanttCanvas.tsx` (PPIC) tetap per station — jangan diubah; yang berubah hanya gantt procurement.

**Acceptance criteria A.2:** tiap material BOM punya tepat satu track; gantt procurement dapat di-group per material; perubahan wave terefleksi realtime; mode station masih bisa diakses.

### A.3 — Okestra/Execution Floor: Halaman Komparasi Plan vs Actual

**Masalah.** `ShopFloorExecutionPage.tsx` punya hitungan takt yang baik (`evaluatePpicTaktAndCapacity`), tetapi UX memaksa user mondar-mandir: plan di satu tempat, aktual di `FloorTerminalPage` yang fungsinya sudah mulai dialihkan ke `DailyRecordWorkspace` — implementasi "sebagian" (`terminalDailyRecordRoutes.ts` ada, flow belum menyatu).

**Solusi — layout dua kolom komparasi di `ShopFloorExecutionPage.tsx`:**

```text
+------------------------------ SHOP FLOOR EXECUTION --------------------------+
|  Project _ | WOT _ | Tanggal _ | Takt: 4,2 hari/lot | Shift _                |
+--------------------------------+-----------------------------------------------+
|  (P) PLAN (dari PPIC/MPS+Takt) |  (A) ACTUAL (dari Daily Record/Floor Terminal)|
|  Proses yang SEHARUSNYA        |  Proses yang TERCATAT hari ini               |
|  berjalan sekarang:            |  * ST-03 Cutting  W5 Lot 12  70% _ on-track  |
|  * ST-03 Cutting  W5 Lot 12    |    update 08:12 oleh Andi (terminal)         |
|    need_by: 14 Des 09:00       |  * ST-07 Assembly W5 Lot 11  45% _ -2 jam    |
|  * ST-07 Assembly W5 Lot 11    |    update 08:40 oleh Sari                    |
|    need_by: 14 Des 14:30       |                                               |
|  Deviasi: plan tanpa actual =  |  Deviasi: actual tanpa rencana = o            |
+--------------------------------+-----------------------------------------------+
        sinkronisasi per tick (30s polling / WebSocket)
```

**Rancangan teknis:**

1. Satu sumber takt-plan — service baru `src/services/planVsActualService.ts`:

```ts
getCurrentPlannedProcesses(projectId, wotLot, now): PlannedProcess[]
  -> bop_steps + stepSchedules + master_schedule -> proses aktif pada `now`

getRecordedProcesses(projectId, date): ActualRecord[]
  -> dari daily_records + floor_terminal_transactions (read-model)

buildComparison(plan, actual) -> { matched[], plan_only[], actual_only[], deviations[] }
```

2. Sisi PLAN read-only (cache 60 detik; invalidate lewat `PlanningChangeOrderModal` yang sudah ada).
3. Sisi ACTUAL — refactor `DailyRecordWorkspace.tsx` menjadi komponen `<DailyRecordPanel>` yang di-embed, sehingga input langsung dari halaman komparasi (menyelesaikan migrasi Terminal → Daily Record yang baru sebagian).
4. Indikator: on-track / lag (≤1 takt) / critical (>1 takt atau plan_only melewati shift).
5. Floor Terminal: jadi mode scan/confirm cepat (QR station/proses → actual terkirim), bukan form panjang; route `terminalDailyRecordRoutes.ts` sudah ada.
6. Route: `/production/execution/comparison` di `executionRoutes.ts`; halaman lama dibiarkan 1 rilis dengan banner deprecation.

**Acceptance criteria A.3:** user tidak pindah halaman untuk melihat & mencatat; deviasi terlihat < 1 takt setelah scan; proses plan_only muncul di panel kiri dengan jam target; terminal berfungsi sebagai mode scan cepat.

### A.4 — Checklist To-Do SPV/Manager sebagai Guidance Daily Record

**Masalah.** Pencatatan daily bebas sehingga rawan melenceng; tidak ada acuan tugas struktural dari level atasan.

**Solusi — entitas baru `daily_checklists`:**

```sql
CREATE TABLE daily_checklists (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  wot_id TEXT,                    -- NULL = semua WOT (general)
  station_id TEXT,                -- NULL = semua stasiun
  process_step_id TEXT,           -- NULL = semua proses
  scope TEXT NOT NULL,            -- GENERAL | WOT | STATION | PROCESS
  title TEXT NOT NULL,
  description TEXT,
  assigned_role TEXT NOT NULL,    -- SPV / MANAGER / ... (RBAC constants)
  assigned_user_id TEXT,          -- NULL = semua user ber-role
  due_date TEXT NOT NULL,
  deadline_time TEXT,             -- opsional jam dalam shift
  shift_date TEXT NOT NULL,
  status TEXT DEFAULT 'OPEN',     -- OPEN | DONE | MISSED | CANCELLED
  done_by TEXT, done_at TEXT, note TEXT,
  created_by TEXT, created_at TEXT
);
```

**Alur:**

1. SPV/Manager membuat checklist (modal baru `CreateChecklistModal.tsx`) dengan scope sesuai A.5.
2. Halaman komparasi (A.3) menampilkan checklist due hari ini sebagai panel guidance — tersinkron dengan proses yang sedang on-takt; operator mencentang saat update daily.
3. Reminder: banner di `ShopFloorPage` hub + entry di `OverviewCalendarNotes.tsx` untuk checklist MISSED; hook `NotificationContext` / `ActivityNotificationsList.tsx` untuk deadline hampir lewat; eskalasi ke Manager bila MISSED > 24 jam (pola email dari `ProcurementBannersAndEmail.tsx`).
4. Daily record selesai tetapi checklist terkait belum DONE → warning kuning, tidak blocking.
5. RBAC via `constants/rbac.ts`; endpoint `/api/production/checklists/*` dengan middleware role.

**Acceptance criteria A.4:** checklist SPV tampil di panel guidance; deadline lewat → notifikasi & status MISSED; completion rate checklist tampil di telemetry PPIC (`ProductionTelemetryModal`).

### A.5 — Segmentasi Project → WOT → Station → Proses + Update General

**Masalah.** Struktur hierarki belum konsisten: update daily bisa melekat di proses spesifik tapi tidak ada aturan turun-naik antar level.

**Solusi — scope path inheritance.** Hierarki wajib: Project → WOT → Station → Proses, diwujudkan sebagai scope path seragam: `project_id` / `wot_id?` / `station_id?` / `process_step_id?` (level kanan opsional; "general" = hanya `project_id`).

| Scope dipilih | WOT | Station | Process | Efek |
|---|---|---|---|---|
| Project | kosong | kosong | kosong | berlaku ke SEMUA WOT/station/proses |
| WOT | isi | kosong | kosong | semua stasiun di WOT itu |
| Station | isi | isi | kosong | semua proses di stasiun itu |
| Proses | isi | isi | isi | spesifik satu proses |

**Daily update general — field baru di daily record:**

```ts
interface DailyRecordGeneral {
  scope: 'PROJECT'|'WOT'|'STATION'|'PROCESS';
  wot_lot?: number; station_id?: string; process_id?: string;
  progress_pct: number; note: string; attachments?: string[];
  blocker_flag: boolean;   // memicu alert ke SPV
}
```

`daily_records` dan `daily_checklists` memakai scope path sama → query mudah ("semua record WOT X", "semua record station Y hari ini", agregat project). `DailyRecordWorkspace.tsx` refactor dengan Scope selector bertingkat (breadcrumb `P-2026-001 ▸ WOT-12 ▸ ST-07 ▸ Cutting`; level mana pun bisa dipilih). Filter panel actual (A.3) default "sesuai scope plan aktif".

**Acceptance criteria A.5:** user bisa update di level mana pun dari satu selector; dashboard roll-up progress % mengalir proses→station→WOT→project dengan rata-rata tertimbang qty.

### A.6 — SSOT Harga Raw Material: Pricing & Sourcing sebagai Sumber Nilai Tunggal (Temuan Baru, tervalidasi kode)

**Masalah (temuan, dengan bukti kode).** Halaman Procurement Plan menampilkan/memakai nilai harga item yang berbeda dengan halaman Pricing & Sourcing. Bukti paling jelas: material yang belum memiliki harga di Pricing & Sourcing justru memiliki harga lain di Procurement Plan.

**Akar masalah teridentifikasi di kode:**

1. `procurement_plan_items` punya kolom `unit_price REAL DEFAULT 0` dan `subtotal_cost REAL DEFAULT 0` — harga di plan adalah snapshot lokal yang ditulis oleh engine saat generate plan, bukan hasil baca langsung dari SSOT. Setelah snapshot terbentuk, perubahan harga di Pricing & Sourcing tidak otomatis tersinkron.
2. Sumber snapshot engine bukan price list Pricing/Sourcing (kemungkinan harga master item / harga historis PO), sehingga divergensi terjadi — termasuk "harga hantu" untuk item yang belum punya harga resmi.

**Dampak:** (a) budget Procurement Plan tidak kredibel (under/over-estimate), (b) perbandingan supplier tidak apple-to-apple, (c) keputusan negosiasi & approval PR/PO berbasis angka yang tidak terlacak.

**Solusi (preferensi user):** Pricing & Sourcing (`src/pages/erp/procurement/PricingPage.tsx`) dijadikan SSOT harga raw material.

1. **Kontrak harga tunggal** — fungsi `resolveItemUnitPrice(item_id, supplier_id?, qty?)` di `procurementCalculator.ts` (isomorphic), membaca harga hanya dari price list Pricing & Sourcing. Semua konsumen (Procurement Plan, BOM costing, BOP costing, PR/PO draft) wajib memanggil fungsi ini; dilarang baca harga master item/snapshot lokal lain.
2. **Selaraskan Procurement Plan** — regenerasi `procurement_plan_items.unit_price` & `subtotal_cost` dari SSOT setiap plan dibuka/regenerate; tambah jejak audit `price_source TEXT (PRICING_SOURCING)` dan `price_as_of TEXT` di `procurement_plan_items`.
3. **Remark RFQ untuk item tanpa harga.** Jika item belum punya harga di Pricing & Sourcing: jangan tampilkan angka alternatif — beri remark "RFQ (Request for Quotation)" di:
   - BOM — `src/components/erp/production/BomItemRowEditor.tsx`, `BomPreviewModal.tsx`;
   - BOP — `src/components/erp/bop/BopMaterialAllocationSection.tsx` (+ cost calc di `bopRoutes.ts`);
   - Procurement Plan — baris item di `ProcurementPlanWorkspace.tsx` menampilkan chip RFQ, `unit_price`/`subtotal_cost` = 0/blank (bukan angka non-SSOT).
4. **Efek rantai:** total `total_estimated_budget` diberi indikator "terdapat N item RFQ — total belum final"; item RFQ otomatis masuk daftar prioritas quotation di halaman Sourcing.
5. **Gate PR/PO.** PR/PO tidak dapat di-approve untuk item RFQ sebelum harga resmi ACTIVE tersimpan di Pricing & Sourcing; approval memaksa regenerasi harga dari SSOT.
6. **Migrasi data** — regenerasi sekali pakai: selaraskan semua `unit_price`/`subtotal_cost` plan lama ke SSOT; item tanpa harga di SSOT ditandai RFQ (bukan diisi harga lama); snapshot pra-migrasi disimpan untuk audit. Jalankan di maintenance window.

**Acceptance criteria A.6:** tidak ada selisih harga antara Procurement Plan dan Pricing & Sourcing untuk item yang sama; item tanpa harga di SSOT selalu tampil remark RFQ di BOM, BOP, dan Procurement Plan (tanpa angka pengganti); setiap angka harga di plan terlacak (`price_source`, `price_as_of`); PR/PO item RFQ tidak dapat di-approve sebelum harga SSOT aktif.

---

## B. GENERAL

### B.1 — Document Workspace + Integrasi Shifting ke StampIt

**Kondisi.** `StampItPage.tsx`, `stampRoutes.ts`, `stampPdfService.ts` sudah ada (commit 12 Des 2026: "feat: add document stamp functionality and PDF processing libraries"). Workspace belum "aware" kemampuan stamp; alur stamping tersebar (`PoDocumentModal.tsx`, `AuthorizeDocModal.tsx` dengan pola tanda tangan sendiri) → duplikasi.

**Solusi — "Stamp sebagai Capability, Document Workspace sebagai Orkestrator" (single source of truth = `StampItPage`):**

1. Contract shifting terpusat (`src/services/documentStampHandoff.ts`):

```ts
interface StampHandoffPayload {
  document_id: string;
  file_ref: string;            // PDF hasil export DocumentExportEngine
  file_name: string;
  return_url: string;
  intent: 'SIGN'|'STAMP'|'WATERMARK'|'APPROVE';
  required_approvers?: string[];
}
```

2. Shifting dialog — saat aksi memerlukan stamp (preview/approve dengan QR-signature — pemicu logis: `QrSigBadge.tsx` / `qrSignatureRoutes.ts`), tampilkan `StampHandoffDialog.tsx`: preview dokumen → pilih intent → "Buka di Stamp It" membuka `StampItPage` dengan payload (route `/erp/general/stamp-it?doc=<id>&return=<currentUrl>` / modal besar). Setelah selesai, StampIt postMessage / navigate ke `return_url` → Workspace refresh preview dengan status stamped.
3. Workflow baru: `DRAFT → PENDING_STAMP → STAMPED → AUTHORIZED → EXPORTED`; `documentWorkflowExportRoutes.ts` diperluas `POST /documents/:id/handoff-stamp` dan `POST /documents/:id/complete-stamp`.
4. Fitur tambahan: tipe blok "ERP Field" di studio (tarik nomor PO/PR/project live); template stamping per jenis dokumen; riwayat stamping per dokumen; batch handoff multi-dokumen.
5. Deprecasi bertahap: `PoDocumentModal` stamping internal diberi banner "pindah ke Stamp It" 1 rilis lalu diarahkan ke handoff dialog.

**Acceptance criteria B.1:** semua kebutuhan stamp dari workspace melewati satu dialog shifting ke StampIt; hasil stamp tercatat di riwayat dokumen; tidak ada lagi stamping inline duplikatif.

### B.2 — Selector Tipe 1/2 di Stamp → Checklist Mode

**Masalah.** Selector "pilih tipe 1 atau tipe 2" (pemilihan halaman target stamp di `PageTargetControl.tsx`) membingungkan dan error-prone.

**Solusi — checklist multi-select di `StampItPage.tsx`:**

1. Hapus selector tipe; ganti checklist halaman dari metadata PDF (`stampPdfService`) dengan pilihan cepat: `[ ] Semua halaman`, `[ ] Halaman ini`, `[ ] Ganjil`, `[ ] Genap`, `[ ] Rentang [__-__]`; user tetap bisa centang manual per halaman. Opsi stamp (posisi; jenis: QR-Sign / teks / gambar) juga checkbox multi-select dengan preview langsung.
2. Preview langsung: badge cap pada halaman tercentang, update real-time — reuse `PdfStampCanvas` + `stampPlacementUtils.ts`.
3. Migrasi state: "tipe 1/tipe 2" di-map ke checklist default (tipe 1 → halaman saat ini; tipe 2 → semua halaman) via `stampConverter.ts` agar preset lama tidak rusak.
4. Validasi: simpan `selected_pages: number[]` eksplisit menggantikan flag tipe (deterministik & testable); minimal 1 opsi tercentang, tombol Apply disabled jika kosong.

**Acceptance criteria B.2:** tidak ada lagi konfig "tipe"; setiap stamp menghasilkan daftar halaman eksplisit; preview konsisten dengan hasil export.

---

## C. PRIORITAS IMPLEMENTASI (ROADMAP)

| Fase | Item | Alasan |
|---|---|---|
| Fase 1 (quick win) | A.6 SSOT harga + remark RFQ, B.2 checklist stamp, A.4 checklist to-do | A.6 = koreksi integritas data finansial (dampak langsung ke kredibilitas anggaran); B.2 & A.4 scope kecil, risiko rendah |
| Fase 2 | A.3 komparasi plan-vs-actual + `<DailyRecordPanel>` + terminal scan cepat | Fondasi A.5; memanfaatkan `terminalDailyRecordRoutes` yang sudah ada |
| Fase 3 | A.1 wave optimizer + integer UOM + back-schedule, A.5 scope path | Butuh perhitungan & migrasi wave existing (backup via `DatabaseBackupPanel.tsx`) |
| Fase 4 | A.2 gantt by material, B.1 workspace re-develop + shifting | Dampak luas; gantt mengandung A.1; integrasi dokumen butuh kontrak stabil |

Catatan: A.6 di Fase 1 karena bersifat koreksi integritas data, bukan fitur baru — selama belum beres, semua angka biaya di Procurement Plan/BOM/BOP tidak dapat dipercaya.

---

## D. RISIKO & MITIGASI

1. Migrasi wave existing → jalankan `syncPlanWavesWithMasterDatesByPlanId` sebagai migrasi satu-kali dengan dry-run report; qty desimal dibulatkan + rekon; maintenance window.
2. Migrasi harga ke SSOT (A.6) → regenerasi sekali pakai dari Pricing & Sourcing; item tanpa harga ditandai RFQ (bukan diisi harga lama); snapshot pra-migrasi untuk audit.
3. Perubahan Floor Terminal → dual-run 1 rilis dengan banner deprecation.
4. Regress stamping → suite test `stampConverter` / `stampPlacementUtils` wajib hijau sebelum merge B.1/B.2.
5. Konsistensi isomorphic → semua logika hitung baru (wave optimizer, resolusi harga SSOT) wajib di `src/utils/*Calculator.ts` agar UI preview dan backend persist tidak drift.

---

## E. KETERBATASAN LAPORAN

Analisis code-level difokuskan pada file tabel Bagian 0 berbasis pembacaan langsung repo; detail internal komponen studio document dan perilaku visual gantt/stamp belum diinspeksi baris-per-baris, namun desain solusi kompatibel dengan struktur file yang ada. Direkomendasikan validasi langsung dari file saat implementasi dimulai.

---

## F. LAMPIRAN — HASIL VALIDASI TERHADAP REPO (2026-12-13)

**Terverifikasi akurat (klaim → bukti di repo):**

| Klaim laporan | Bukti |
|---|---|
| Engine procurement 4.436 baris / ~159K | `procurementPlanEngineService.ts` = 4.436 baris / 159.388 byte ✓ |
| Hardcode "3" di wave | Snippet `defaultLotsPerWave` ditemukan verbatim di `buildManufacturingWaveSimulation()` ✓ |
| Util kalender kerja & lot sizing | `snapToWorkingDayIso`, `addWorkingDaysIso`, `workingDaysBetweenIso`, `applyLotSizingRule`, `resolveEffectiveLeadTimeDays`, `evaluateProcurementReconciliation` ada di `procurementCalculator.ts` ✓ |
| Default skema plan | `total_waves=1`, `wave_interval_days=5`, `wot_lots_per_wave=1`, `master_lot_size=10`, `shift_hours=8`, `factory_factor=85` di `03_inventory.ts` ✓ |
| `allocated_wave_qty REAL` | Ada di `procurement_plan_items` ✓ |
| Route mutation gantt | `procurementPlanMutationRoutes.ts` (52 referensi procurement plan) ✓ |
| Halaman Pricing & Sourcing | `src/pages/erp/procurement/PricingPage.tsx` (53.513 byte) — memuat kedua modul ✓ |

**Dikoreksi setelah validasi:**

| Temuan koreksi | Perbaikan di laporan ini |
|---|---|
| Laporan awal menyebut `earliest_order_date` & `qc_buffer_days` sebagai kolom `procurement_plan_waves` | Keduanya variabel hasil hitung engine, bukan kolom tabel. Solusi A.1 kini menulis ke kolom existing `target_order_date`/`target_arrival_date`/`production_need_date` |
| Belum ada bukti kode untuk temuan A.6 | Ditemukan kolom `unit_price`/`subtotal_cost` (snapshot lokal) di `procurement_plan_items` sebagai titik divergensi harga; `PricingPage.tsx` memuat modul Pricing & Sourcing sehingga SSOT tunggal dan jelas lokasinya |