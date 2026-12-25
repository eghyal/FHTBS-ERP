# LAPORAN HARIAN PENGEMBANGAN SISTEM (DAILY DEVELOPMENT REPORT)

**Sistem**: ERP, HRIS & Shopfront Paving Joss (`fhtbs-erp`)  
**Tanggal**: 25 Desember 2026  
**Fokus Utama**: Eliminasi *AI Slop*, Konsolidasi Antarmuka Manufaktur (*Shop Floor Workspace*), Transformasi Visualisasi Proyek, dan Penguatan Input *Actual Daily Log* Per Proses

---

## Ringkasan Eksekutif

Pada hari ini dilakukan perombakan besar-besaran pada modul **Manufacturing / Shop Floor** dengan fokus utama menghilangkan elemen antarmuka bergaya generik (*AI Slop*), membuang redundansi fitur, serta menyederhanakan alur kerja operator dan supervisor ke dalam satu ruang kerja Light Stone ERP yang terpadu:

1. **Penghilangan *AI Slop* & Standarisasi Antarmuka ERP**:
   * Menghilangkan sidebar kiri yang penuh ikon dekoratif dan menggantinya dengan **Top Horizontal Iconless Dock + Expandable Projects & WOTs Drawer** (`ShopFloorDock.tsx`).
   * Menghapus seluruh penanda (*mark* / *badge*) serta tombol saklar manual **`Operator | Supervisor`** pada Command Bar (`ShopFloorCommandBar.tsx`); peran kerja kini otomatis ditentukan oleh level & role akun di sisi sistem (`resolveDefaultWorkspaceMode`).
   * Mengganti kartu persentase model *circular SVG ring* yang boros ruang vertikal menjadi **Percentage Progress Bar Card** (angka monospace besar dengan *progress bar* horizontal di bawahnya).
   * Menghapus total 10 file halaman/komponen usang (*Execute Station Floor UI*, halaman legacy Shop Floor terpisah, dan form duplikat `DailyRecordWorkspace.tsx`), sekaligus menjaga agar **seluruh kernel penjadwalan PPIC & orkestrasi stasiun di backend tetap utuh 100%**.
2. **Eliminasi Redundansi Input Daily Log & Transformasi Halaman Proyek Shop Floor**:
   * Halaman proyek pada Shop Floor (`ShopFloorBlockDocument.tsx`) tidak lagi memuat form input *Daily Log*. Fungsinya diubah penuh menjadi **Project Analytics & Visualization Hub (Read-Only)** (`ShopFloorProjectAnalytics.tsx`) yang menyajikan **4 Kartu Persentase Bar**, **Grafik Dot-Line Trajectory Planned vs Actual (%)**, dan **Kalender Jadwal & Aktivitas Harian Proyek**.
   * Seluruh input **Actual Daily Log** dipusatkan secara tunggal di dalam tab **Plan vs Actual** (`PlanVsActualComparisonTab.tsx` → `DailyRecordPanel.tsx`).
3. **Spesifikasi Input Log Per Proses (*Process-Only Scope*) & Akselerasi Input**:
   * Menghapus pilihan *multi-scope* generik (`PROJECT / WOT / STATION`) sehingga setiap log wajib terikat pada **WOT + Langkah Proses BOP (`PROCESS`)** beserta stasiun terkait.
   * Menambahkan kartu langkah proses interaktif (`ProcessProgressStrip.tsx`), pemilihan otomatis proses aktif WOT, tombol preset persentase (`+10%`, `25%`, `50%`, `75%`, `100%`), *Quick Activity Templates*, **`Repeat Last`** / **`Duplicate`**, filter riwayat per proses (`#N Only`), dan tabel input massal **Batch Table** (`ProcessBatchTable.tsx`) dengan transaksi atomik `POST /api/production/terminal/daily-records/batch`.

Seluruh perubahan telah lulus kompilasi aplikasi, pemeriksaan tipe TypeScript (`0 error`), serta rangkaian pengujian otomatis Vitest (**10/10 file, 40/40 test lulus**).

---

## Fokus Khusus: Penghilangan "AI Slop" & Redundansi UI

Dalam audit antarmuka modul Manufacturing sebelumnya, ditemukan beberapa pola desain generik yang menurunkan kejelasan operasional lantai produksi dan memicu kebingungan pengguna:

| Kategori *AI Slop* / Masalah Sebelumnya | Implementasi Lama | Solusi Bersih (Light Stone ERP Standar Baru) |
| :--- | :--- | :--- |
| **Navigasi Penuh Ikon & Sidebar Ramai** | Panel samping kiri tetap menyita lebar layar, penuh ikon dekoratif pada setiap tab/tombol pohon proyek. | Diganti dengan **Iconless Horizontal Dock** (`ShopFloorDock.tsx`) di bawah *Command Bar* + **Expandable Projects & WOTs Drawer** dengan struktur pohon teks/tabular bersih (`+`/`-`, kode SPK monospace, dot status kecil). |
| **Badge & Toggle Role Artifisial** | Terdapat toggle manual `Operator \| Supervisor` dan label penanda peran di header Shop Floor yang memberi kesan artifisial dan rawan salah klik. | Toggle dan label *Supervisor/Operator* **dihapus total** dari `ShopFloorCommandBar.tsx`. Penyesuaian permukaan KPI & urutan tab dijalankan otomatis oleh `resolveDefaultWorkspaceMode(user)`. |
| **Duplikasi Form Input Daily Log** | Operator/SPV menemukan dua form input Daily Log yang mirip di halaman **Project Landing Page** (`DOCUMENT`) dan di tab **Plan vs Actual**. | Form di halaman **Project Landing Page** **dieliminasi**. Halaman Proyek murni bersifat visualisasi *read-only*, sementara **Plan vs Actual** menjadi satu-satunya pusat pencatatan *Daily Log*. |
| **Visualisasi *Circular Progress Ring* Berlebihan** | Kartu metrik persentase memakai lingkaran SVG besar yang memakan ruang vertikal dan membuat pembandingan antar metrik kurang cepat. | Diubah menjadi **Percentage Bar Card** (`PercentageBarCard` di `ShopFloorProjectAnalytics.tsx`): label huruf kapital ringkas, angka persentase besar `font-mono tabular-nums`, **horizontal progress bar di bawah angka**, dan sub-teks target/realisasi. |
| **Selector Scope Generik 4-Arah** | Form log memiliki tombol `PROJECT / WOT / STATION / PROCESS` sehingga banyak catatan log tidak terikat ke proses BOP spesifik maupun WOT. | Diperketat menjadi **Process-Only Scope (`scope: "PROCESS"`)** yang mewajibkan pemilihan **WOT** dan **Process Step** agar data *roll-up* dan *Plan vs Actual* selalu akurat. |
| **Rute & Halaman Eksekusi Stasiun Usang** | Rute `/production/project/:id` dan halaman terminal/hub terpisah menyebabkan fragmentasi navigasi antar tampilan Shop Floor. | Dihapus dari `App.tsx`, `permissions.ts`, dan 10 file komponen/halaman lama; QR pada `BopPreviewModal.tsx` diarahkan ke `/production/execution?project=...&surface=DOCUMENT`. |

---

## Rincian Perubahan Halaman Manufacturing & Backend

### 1. Arsitektur Terpadu Shop Floor (`ShopFloorWorkspacePage.tsx`)

Seluruh aktivitas lantai produksi kini beroperasi melalui satu *Unified Workspace* (`/production`, `/production/execution`, `/shopfloor`) yang diorkestrasi oleh hook `useShopFloorWorkspace.ts`:

```text
+----------------------------------------------------------------------------------+
| ShopFloorCommandBar.tsx                                                          |
| [Breadcrumb: Shop Floor / Project / WOT]   [Station Filter] [Sync] [Refresh]     |
| (Tanpa toggle & tanpa badge Supervisor/Operator; banner Stop-Line bila aktif)    |
+----------------------------------------------------------------------------------+
| ShopFloorDock.tsx (Iconless Horizontal Sub-Header Dock + Expandable Drawer)       |
| [Projects & WOTs (N)] | Directory | Plan vs Actual | WIP Ledger | SPV Checklists |
|                       | Issues & NDP | Floor Requests | Machine Fleet | Finished |
+----------------------------------------------------------------------------------+
        |                                                |
        v (Pilih Proyek -> Surface: DOCUMENT)            v (Surface: PLAN_VS_ACTUAL)
+-----------------------------------------+    +-----------------------------------+
| ShopFloorBlockDocument.tsx              |    | PlanVsActualComparisonTab.tsx     |
|  - Header SPK, Properti Proyek, Pin     |    |  - Kiri (6 col):                  |
|  - Tombol "Open Plan vs Actual & Log"   |    |    Daftar Proses Terjadwal PPIC,  |
|  - ShopFloorProjectAnalytics (ReadOnly):|    |    Filter OnTrack/Lag/Critical    |
|     1. 4x PercentageBarCard (Angka+Bar) |    |  - Kanan (6 col):                 |
|     2. Dot-Line Chart Planned vs Actual |    |    DailyRecordPanel.tsx           |
|     3. Project Schedule & Log Calendar  |    |    (Quick Entry + Batch Table)    |
+-----------------------------------------+    +-----------------------------------+
```

#### Pemisahan Ketat UI vs Kernel Backend
* **Yang Dihapus**: Seluruh UI *Execute Station Floor* dan halaman Shop Floor terpisah (`ShopFloorProjectDetailPage.tsx`, `ShopFloorPage.tsx`, `ShopFloorExecutionPage.tsx`, `FloorTerminalPage.tsx`, `DailyRecordWorkspace.tsx`, serta 4 komponen di `components/shopfloor/`).
* **Yang Dipertahankan Utuh**: Seluruh mesin penjadwalan PPIC, perhitungan takt/kapasitas, manajemen WOT otomatis, WIP ledger, dan rute orkestrasi backend (`planningRoutes.ts`, `executionRoutes.ts`, `bopRoutes.ts`, `assemblyRoutes.ts`, `cuttingRoutes.ts`, `oeeRoutes.ts`, `ndpRoutes.ts`) tidak diganggu dan tetap berjalan di balik layar.

---

### 2. Transformasi Halaman Proyek Shop Floor menjadi Visualisasi Data (`ShopFloorBlockDocument.tsx` & `ShopFloorProjectAnalytics.tsx`)

Ketika pengguna membuka suatu proyek dari Directory atau dari laci *Projects & WOTs*, sistem menampilkan ringkasan properti proyek (Order Qty, Lot Size, WOT Lots, BOP Completion, Records Today, Due Date) diikuti tiga blok visualisasi *read-only*:

1. **4 Kartu Persentase (*Percentage Bar Cards*)**:
   * **Overall Progress**: akumulasi progres berbobot dari `scopeRollup` / proyek.
   * **WOT Completion**: persentase sub-lot WOT berstatus `COMPLETED` / `FINISHED`.
   * **Process Steps**: persentase langkah BOP yang selesai terhadap total langkah.
   * **Schedule Adherence**: tingkat kepatuhan jadwal PPIC dengan indikator warna *amber* jika ada langkah *lagging* atau *critical delay*.
   * Masing-masing kartu menampilkan angka utama besar (`text-2xl font-black font-mono tabular-nums`) dan **progress bar horizontal langsung di bawah angka**.
2. **Grafik Dot-Line *Planned vs Actual Progress Trajectory (%)* (Recharts)**:
   * Membandingkan kurva kumulatif rencana PPIC (**Planned %**, garis putus-putus dengan *hollow dot*) terhadap realisasi log lantai produksi (**Actual %**, garis solid hijau emerald dengan *filled dot*).
   * Dilengkapi lencana varians otomatis (`+X% Ahead` atau `-X% Variance`) serta *Custom Tooltip* per titik tanggal yang menampilkan `Planned %`, `Actual %`, `Variance`, milestone jadwal (`Today`, `Target Due`, `#N Target`), dan jumlah *daily log* pada tanggal tersebut.
3. **Kalender Jadwal & Aktivitas Proyek (*Project Schedule & Activity Calendar*)**:
   * Grid kalender bulanan interaktif yang menandai rentang jadwal langkah BOP (*Scheduled Window*), tanggal `Start` dan `Due`, jumlah catatan harian per hari (hijau jika normal, *amber* jika ada isu/blocker), serta panel kanan **Day Snapshot (Read-Only)** yang menampilkan proses terjadwal dan log shift pada tanggal yang dipilih.
   * Tombol pintas **`Open Plan vs Actual & Log`** / **`Log in Plan vs Actual`** mengarahkan pengguna langsung ke tab input bila ingin mencatat progres.

---

### 3. Konsolidasi & Percepatan Input *Actual Daily Log* Per Proses (`PlanVsActualComparisonTab.tsx` & `DailyRecordPanel.tsx`)

Tab **Plan vs Actual** diubah menjadi tata letak seimbang 6/6 kolom (sinkronisasi dua arah antara langkah proses di kiri dan form input di kanan):

* **Wajib WOT & Langkah Proses (`PROCESS` Scope)**:
  * Pilihan **Target Work Order Ticket (WOT)** wajib dipilih di bagian atas panel (otomatis memilih WOT aktif jika tersedia, atau mengikuti `defaultWotId` dari *workspace*).
  * Saat pengguna berpindah WOT, sistem otomatis memilih proses aktif WOT tersebut (`current_process_id`).
* **Kartu Progres Proses Interaktif (`ProcessProgressStrip.tsx`)**:
  * Menampilkan kartu per langkah BOP (lengkap dengan nomor urut `#N`, lencana `Active`, jumlah blocker terbuka, persentase progres, bar progres, nama stasiun, dan jumlah log) serta chip filter stasiun (*All Stations* / per stasiun).
* **Mode 1 — *Quick Entry***:
  * Input tanggal laporan, persentase progres, tombol preset cepat (**`+10%`**, **`25%`**, **`50%`**, **`75%`**, **`100%`**), chip **Quick Templates** kontekstual sesuai nama proses (*Setup & Prep*, *Running OK*, *Done 100%*, *QC / Adjust*), flag **Blocker**, serta tombol **`Repeat Last`** dan **`Duplicate`** dari riwayat log untuk menyalin isian dengan satu klik.
* **Mode 2 — *Batch Table* (`ProcessBatchTable.tsx`)**:
  * Memungkinkan operator atau supervisor mengisi banyak langkah proses sekaligus dalam satu layar tabel inline, dilengkapi tombol **`Pre-fill Active Steps`**, preset per baris (*Setup OK*, *In Progress*, *Done 100%*), toggle `Issue` per baris, dan pengiriman massal satu klik.
* **Filter Riwayat Log Per Proses**:
  * Riwayat **WOT Process Logs** di bawah form memiliki filter **`All Steps`** vs **`#N Only (jumlah)`** dan **`All`** vs **`Issues (jumlah)`** agar operator cepat meninjau histori proses yang sedang dikerjakan.

---

### 4. Pembaruan Backend & Perbaikan Stabilitas Runtime

1. **Timeline Kurva `progress_series` pada `computePlanVsActual()` (`src/services/planVsActualService.ts`)**:
   * Menghitung deret waktu harian kumulatif berbobot (`planned_hours`) antara kurva rencana BOP (`planned_start_date` s/d `planned_end_date`) dan kurva aktual dari catatan historis `wot_daily_records` (`dr.process_step_id` & `dr.progress_pct`), lengkap dengan penanda milestone.
   * Memperbaiki query SQLite pada `notice_to_down_processes` yang sebelumnya merujuk kolom `type` yang tidak ada menjadi `COALESCE(reason_category, 'DOWNTIME') AS type`.
2. **Endpoint Transaksional Batch Daily Log (`src/routes/production/terminalDailyRecordRoutes.ts`)**:
   * Menambahkan **`POST /api/production/terminal/daily-records/batch`** (maks. 100 entri per submit, validasi format tanggal `YYYY-MM-DD`, `wot_id`, `process_step_id`, serta penyelesaian `station_id` otomatis dari `bill_of_processes`) dalam satu transaksi SQLite atomik (`db.transaction`) yang menulis ke `wot_daily_records` (`scope = 'PROCESS'`) dan `production_logs`, sekaligus memancarkan pembaruan real-time (`emitProductionUpdate`).
   * Menambahkan `b.step_sequence` (`process_step_sequence`) pada respons riwayat `daily-records`.
3. **Dukungan Offline Queue & Hook (`useShopFloorWorkspace.ts`)**:
   * `handleSubmitDailyRecord` dan `handleSubmitBatchDailyRecords` mendukung antrean *offline sync* (`useOfflineSyncStore`) dengan tetap menyimpan metadata `process_step_id`, `process_step_sequence`, `progress_pct`, dan `blocker_flag`.
4. **Perbaikan Warning React Render (`ShopFloorDock.tsx`)**:
   * Memindahkan pemanggilan `onExpandProject(projectId)` keluar dari fungsi *updater* `setExpandedProjectIds` guna menghilangkan peringatan React `Cannot update a component (ShopFloorWorkspace) while rendering a different component (ShopFloorDock)`.
5. **Konsistensi Skema `item_supplier_prices`**:
   * Memastikan query harga supplier pada rute terkait (`inventoryRoutes.ts`, `overviewTasksRoutes.ts`, `mrpProcurementRoutes.ts`, dll.) menggunakan kolom `isp.updated_at` yang valid pada skema SQLite tanpa error kolom `created_at` yang hilang.

---

## Ringkasan File yang Diubah, Ditambahkan, dan Dihapus

### File Baru & Diubah

| Area | File | Ringkasan Perubahan |
| :--- | :--- | :--- |
| Hook Workspace | `src/features/production/hooks/useShopFloorWorkspace.ts` | Otomatisasi `resolveDefaultWorkspaceMode`, penghapusan toggle manual, penegakan `PROCESS` scope wajib WOT, serta `handleSubmitBatchDailyRecords` |
| Halaman Utama | `src/features/production/pages/ShopFloorWorkspacePage.tsx` | Orkestrasi surface `DOCUMENT` (Analytics Read-Only) dan penerusan `defaultWotId` ke `PlanVsActualComparisonTab` |
| Command Bar | `src/features/production/pages/workspace/ShopFloorCommandBar.tsx` | Bar perintah Light Stone minimalis tanpa badge/mark dan tanpa toggle `Supervisor \| Operator` |
| Navigasi Dock | `src/features/production/pages/workspace/ShopFloorDock.tsx` | Horizontal iconless dock + drawer proyek & WOT; perbaikan pemanggilan `onExpandProject` di luar *state updater* |
| Visualisasi Proyek | `src/features/production/pages/workspace/ShopFloorProjectAnalytics.tsx` | **Baru** — 4 `PercentageBarCard` (angka + bar), grafik dot-line Recharts, dan kalender jadwal + *Day Snapshot* |
| Landing Proyek | `src/features/production/pages/workspace/ShopFloorBlockDocument.tsx` | Eliminasi form Daily Log duplikat; diubah menjadi header properti proyek + `ShopFloorProjectAnalytics` + jump ke Plan vs Actual |
| Direktori Proyek | `src/features/production/pages/workspace/ShopFloorDirectoryView.tsx` | Tampilan multi-view `Board`, `Grid`, dan `Calendar` untuk order manufaktur |
| Plan vs Actual | `src/features/production/components/PlanVsActualComparisonTab.tsx` | Split 6/6 seimbang dengan sinkronisasi pilihan proses dua arah ke `DailyRecordPanel` |
| Panel Daily Log | `src/features/production/components/DailyRecordPanel.tsx` | Pusat tunggal *Quick Entry*, preset `%`, *Quick Templates*, `Repeat Last`/`Duplicate`, filter riwayat per proses, dan *Batch Table* |
| Kartu Proses | `src/features/production/pages/terminal/ProcessProgressStrip.tsx` | **Baru** — Strip kartu progres per langkah proses dengan filter stasiun dan badge `Active`/blocker |
| Input Massal | `src/features/production/pages/terminal/ProcessBatchTable.tsx` | **Baru** — Tabel input multi-proses dalam satu submit beserta *Pre-fill Active Steps* dan preset cepat |
| Tipe Data | `src/features/production/pages/terminal/types.ts`, `workspace/types.ts` | Penambahan `process_step_sequence` pada `DailyRecordEntry` dan tipe `BatchDailyRecordItem` |
| Backend Service | `src/services/planVsActualService.ts` | Penambahan `progress_series` pada `computePlanVsActual` & perbaikan `COALESCE(reason_category, 'DOWNTIME') AS type` |
| Backend Route | `src/routes/production/terminalDailyRecordRoutes.ts` | Endpoint atomik `POST /api/production/terminal/daily-records/batch` & sertakan `step_sequence` pada query log |
| Routing & QR | `src/App.tsx`, `src/utils/permissions.ts`, `src/features/production/components/BopPreviewModal.tsx` | Penghapusan rute `/production/project/:id` & `/production/projects/:id`; pembaruan tautan QR ke `/production/execution?project=...&surface=DOCUMENT` |
| Pengujian | `src/features/production/__tests__/shopFloorWorkspace.vitest.test.tsx` | Cakupan uji untuk `resolveDefaultWorkspaceMode`, multi-view directory, read-only `ShopFloorProjectAnalytics`, dan `DailyRecordPanel` (`Quick` & `Batch`) |

### File Usang yang Dihapus (10 File)

| File yang Dihapus | Alasan Penghapusan |
| :--- | :--- |
| `src/features/production/pages/ShopFloorProjectDetailPage.tsx` | Halaman proyek legacy; digantikan oleh surface `DOCUMENT` di `ShopFloorWorkspacePage` |
| `src/features/production/pages/ShopFloorExecutionPage.tsx` | UI *Execute Station Floor* lama dihapus; logika penjadwalan tetap di backend |
| `src/features/production/pages/terminal/FloorTerminalPage.tsx` | Halaman terminal terpisah sudah dilebur ke `ShopFloorWorkspacePage` |
| `src/features/production/pages/terminal/DailyRecordWorkspace.tsx` | Dieliminasi setelah seluruh input Daily Log dikonsolidasi ke `DailyRecordPanel.tsx` di dalam Plan vs Actual |
| `src/features/production/pages/hub/ShopFloorPage.tsx` | Halaman hub Shop Floor legacy yang sudah tergantikan |
| `src/features/production/pages/hub/shopFloorTypes.ts` | Tipe data halaman hub Shop Floor legacy |
| `src/features/production/components/shopfloor/CommunicateSection.tsx` | Sub-komponen legacy Shop Floor yang tidak lagi digunakan |
| `src/features/production/components/shopfloor/ControlSection.tsx` | Sub-komponen legacy Shop Floor yang tidak lagi digunakan |
| `src/features/production/components/shopfloor/ScmModals.tsx` | Modal legacy Shop Floor yang sudah tergantikan |
| `src/features/production/components/shopfloor/ViewSection.tsx` | Sub-komponen legacy Shop Floor yang tidak lagi digunakan |

---

## Hasil Verifikasi & Pengujian (QA)

Seluruh pemeriksaan dilakukan setelah rangkaian perubahan terakhir selesai:

* **`compile_applet`**: Berhasil (`Build succeeded - the applet is compiled`).
* **`lint_applet` (`NODE_OPTIONS=--max-old-space-size=2048 tsc --noEmit`)**: Lulus dengan **`0 error`**.
* **`npm run test:vitest`**: **10/10 file lulus, 40/40 skenario test lulus** (durasi `27.10s`), termasuk `src/features/production/__tests__/shopFloorWorkspace.vitest.test.tsx` (4/4 test lulus: verifikasi otomatis role mode, navigasi Board/Grid/Calendar, verifikasi halaman Analytics *read-only* tanpa tombol submit log, serta pengujian input cepat `DailyRecordPanel` & submit atomik `Batch Table`).

---

## Panduan Singkat Penggunaan Shop Floor Terbaru

1. **Memantau Progres Proyek (Visualisasi Read-Only)**:
   * Buka **Shop Floor** → pilih proyek dari **Directory** (*Board / Grid / Calendar*) atau dari tombol **`Projects & WOTs`** di dock atas.
   * Halaman proyek menampilkan **4 kartu persentase bar**, grafik garis bertitik **Planned vs Actual %**, dan **kalender aktivitas**. Klik tanggal di kalender untuk meninjau proses terjadwal dan log hari tersebut di panel **Day Snapshot**.
2. **Mencatat Actual Daily Log (Per Proses)**:
   * Klik tombol **`Open Plan vs Actual & Log`** di halaman proyek, atau langsung pilih tab **`Plan vs Actual`** pada dock.
   * Pilih **Target Work Order Ticket (WOT)** di kanan atas panel (sistem otomatis menandai proses aktif WOT), klik kartu proses di **Process Steps & Live Progress**, lalu pilih preset `%` / *Quick Template* / **`Repeat Last`** dan tekan **`Save Process Log`**.
   * Untuk mengisi beberapa langkah proses sekaligus di akhir shift, beralih ke mode **`Batch Table`**, klik **`Pre-fill Active Steps`** atau isi baris yang dikerjakan, lalu tekan **`Save N Process Logs`**.
