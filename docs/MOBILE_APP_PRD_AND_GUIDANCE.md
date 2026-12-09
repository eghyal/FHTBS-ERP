# Product Requirements Document (PRD) & UI/UX Engineering Guidance
## FHTBS-ERP Companion Mobile Application ("Paving Joss Mobile")

**Version:** 1.0  
**Target Platform:** Android & iOS (Standalone Mobile App / Native or Cross-Platform React Native / Capacitor / Flutter)  
**Backend Integration:** FHTBS-ERP Unified REST API + Socket.IO Real-Time Bus (SQLite WAL Primary + Supabase PostgreSQL Cloud Sync)  
**UI/UX Design Reference:** [`RubenGlez/mobile-design`](https://github.com/RubenGlez/mobile-design) — Clean-Look, Elegant, Minimalist & Craft-Floor Disciplined

---

## 1. Executive Summary & Product Vision

**Paving Joss Mobile** adalah aplikasi mobile pendamping (*companion app*) yang terintegrasi langsung ke database dan logika bisnis **FHTBS-ERP**. Tujuan utamanya adalah menghadirkan portabilitas penuh (*pocket-first execution*) bagi pekerja lapangan, operator mesin, staf gudang, tim QC, tim HR, hingga eksekutif agar dapat memantau operasional, berkolaborasi, melakukan absensi/ESS, dan mencatat transaksi lapangan (*entry/logging*) langsung dari smartphone dengan kamera QR/barcode, GPS, dan dukungan **offline queue**.

### Mengapa Aplikasi Ini Dibutuhkan
1. **Akses Khusus Operator (`OPERATOR_MOBILE`):** Role `OPERATOR` diblokir dari antarmuka Web ERP back-office (`/api/auth/login` mengembalikan `OPERATOR_MOBILE_ONLY` jika bukan dari mobile client) dan diarahkan sepenuhnya melalui aplikasi mobile untuk akses **Shop Floor 2-Way**, **Team/Messages**, dan **ESS**.
2. **Eksekusi Portable Berbasis Kamera & GPS:** Scanner kamera HP menggantikan scanner USB meja untuk scan QR WOT, QR Rak/Bin Gudang, SKU Material, serta foto bukti penerimaan/pengiriman (GRN/DO/OPEX) dan GPS attendance.
3. **Kecepatan Keputusan & Approval di Mana Saja:** Supervisor/Manager/FC dapat meninjau dokumen tertunda (PR, PO, Quotation, Delivery, HR Leave, Project SPK) dan menyetujuinya secara aman menggunakan **6-Digit Daily Auth PIN** & **Ed25519 QRSig**.
4. **Ketahanan Jaringan Pabrik (Offline-First Queue):** Area shop floor dan gudang sering mengalami dead-zone Wi-Fi. Setiap entry logging (WOT completion, Floor Request, NDP, Consumption) harus dapat diantrekan secara lokal dengan `Idempotency-Key` dan tersinkron otomatis saat koneksi pulih.

---

## 2. UI/UX Design Philosophy & Reference (`RubenGlez/mobile-design`)

Untuk memastikan tampilan mobile terasa **clean-look, elegan, minimalis, dan fungsional**, seluruh desain layar wajib mengikuti prinsip *Craft Floor* dan playbook *Shape → Design → Critique → Refine → Harden → Adapt* dari `RubenGlez/mobile-design`:

### 2.1 Prinsip Inti Desain ("Craft Floor")
1. **Material Honesty & Zero Clutter:**
   - Hindari kartu berlapis-lapis (*card-in-card-in-card*) dan efek dekoratif murahan (gradient neon, glass blur berlebihan di atas konten padat, animasi memantul yang memperlambat kerja).
   - Gunakan ruang kosong (*whitespace*) sebagai struktur pemisah utama, diperkuat garis batas tipis (`1px hairline`) dan tipografi yang jelas hierarkinya.
2. **One-Thumb Ergonomics & Ergonomic Zones:**
   - Aksi utama (Scan QR, Clock-In, Confirm Output, Submit Request) selalu ditempatkan di **Thumb Zone** (bagian bawah layar atau bottom bar/sheet), minimal touch target **48 × 48 dp** (iOS min **44 × 44 pt**).
   - Header atas tetap ringkas (`56dp`), hanya menampilkan judul layar, status koneksi/offline chip, dan tombol utilitas esensial (Notifikasi / Profile Sheet).
3. **No Horizontal ERP Tables on Phone:**
   - Tabel desktop dengan 6–10 kolom **dilarang keras** dirender mentah di mobile. Konversi menjadi **Structured Summary Cards** (maksimal 3 baris data per kartu: Identitas + Status Badge, Judul/Item + Kuantitas `tabular-nums`, dan Metadata sekunder + 1 aksi cepat).
4. **Strict State Safety (Harden Mode):**
   - Setiap layar & komponen terminal wajib menangani 5 state secara eksplisit:
     1. **Loading:** Skeleton layout yang cocok proporsinya dengan kartu asli (bukan spinner kosong di tengah layar putih).
     2. **Empty:** Ilustrasi/ikon minimal + penjelasan singkat mengapa kosong + 1 CTA yang relevan.
     3. **Error:** Pesan kesalahan spesifik dari backend + tombol *Retry* tanpa menghilangkan input yang sudah diketik user.
     4. **Offline / Queued:** Banner non-blokir yang menandai jumlah log tertunda di antrean sinkronisasi lokal.
     5. **Worst-Case Data:** Nama item/proyek super panjang (`truncate` / max 2 baris), angka besar miliaran Rupiah (`tabular-nums`), atau 0 item.
5. **Anti-"Generic AI Slop" Reflexes:**
   - Jangan gunakan warna aksen acak. Pertahankan palet industrial presisi Paving Joss: netral hangat (`Stone`) sebagai kanvas, **Crimson (`#B02524`)** khusus identitas brand & alert kritikal/NDP, dan semantic badge yang tenang (*muted emerald/amber/rose*).

### 2.2 Design Tokens & Visual Language

| Token Category | Light Mode (Primary Field) | Dark Mode (Night Shift / Low-Light) | Usage |
| :--- | :--- | :--- | :--- |
| **Background Canvas** | `#FAFAF9` (`Stone-50`) | `#0C0E13` | Latar utama halaman |
| **Elevated Surface / Card** | `#FFFFFF` | `#151821` | Kartu list, bottom sheet, input container |
| **Subtle Surface** | `#F5F5F4` (`Stone-100`) | `#1E222D` | Pill filter, badge netral, input field |
| **Hairline Border** | `#E7E5E4` (`Stone-200`) | `#262B38` | Pemisah baris & border kartu `1px` |
| **Primary Ink** | `#1C1917` (`Stone-900`) | `#F5F5F4` | Judul, angka KPI, teks utama |
| **Secondary Ink** | `#78716C` (`Stone-500`) | `#9CA3AF` | Label metadata, timestamp, subjudul |
| **Primary CTA / Active Nav** | `#1C1917` (Ink Solid) | `#F5F5F4` | Tombol primer, tab aktif |
| **Brand / Critical Accent** | `#B02524` (Paving Joss Crimson) | `#E04F4E` | Brand mark, NDP alert, reject action |
| **Success / Passed** | `#047857` on `#ECFDF5` | `#34D399` on `#064E3B/40` | WOT Valid, QC Passed, Clocked-In |
| **Warning / Pending** | `#B45309` on `#FFFBEB` | `#FBBF24` on `#78350F/40` | Pending approval, offline queue, low stock |

**Typography & Spacing System:**
- **Primary Sans:** `Inter` / System SF Pro (iOS) / Roboto (Android) — `Page Title: 20sp Bold`, `Section Header: 14sp SemiBold`, `Body: 14sp Regular`, `Caption/Meta: 11–12sp Medium`.
- **Numeric & Code Mono:** `JetBrains Mono` dengan `font-variant-numeric: tabular-nums` wajib untuk SKU, nomor WOT/PO/GRN/DO, jam clock-in, dan nominal Rupiah.
- **Grid & Radius:** Base grid `4dp` (`12dp` / `16dp` padding internal kartu, `16dp` radius kartu standar, `24dp` radius bottom sheet).

---

## 3. Role-Based Scope, Authentication & Security Architecture

### 3.1 Mobile Client Handshake & App Scope
Semua request dari aplikasi mobile wajib menyertakan header identitas client agar backend mengenali mode mobile dan mengizinkan login role `OPERATOR`:
- Header: `x-client-platform: mobile-app` dan `x-mobile-os: Android` atau `iOS`
- Auth Endpoint Utama: `POST /api/mobile/auth/login` (mengembalikan JWT 7 hari, profil user, `app_scope`, `allowed_modules`, data `manpower`, dan `assigned_machine`).
- Fallback Auth Header: `Authorization: Bearer <token>` + `x-user-email: <username>`.

### 3.2 Matriks Akses Per Role (`app_scope`)

| Role | `app_scope` | Bottom Navigation Utama (4–5 Tabs) | Akses Terminal Entry/Logging |
| :--- | :--- | :--- | :--- |
| **`OPERATOR`** | `OPERATOR_MOBILE` | `Shop Floor`, `Team`, `ESS`, `Profile` *(4 tabs)* | Shop Floor Terminal (Scan WOT, Output Qty, Floor Request, NDP, Shift Handover) |
| **`WAREHOUSE`** | `BACKOFFICE_MOBILE` | `Dashboard`, `Terminals`, `Team`, `ESS` *(+ Drawer/Sheet)* | **Warehouse Terminal** (Stock Lookup, Part Consumption/Return, Pending GRN Intake, STO Opname, Dispatch Sign-Off) |
| **`QA_QC`** | `BACKOFFICE_MOBILE` | `Dashboard`, `Terminals`, `Team`, `ESS` | **QC Inspection Terminal** (Incoming GRN QC, IPQC Measurements, NCR Quick Log) + Warehouse Pending QC |
| **`PRODUCTION`** | `BACKOFFICE_MOBILE` | `Dashboard`, `Terminals`, `Team`, `ESS` | **Shop Floor Terminal** (2-Way Supervision, NDP Resolution, Floor Request Fulfillment, WOT Scan) |
| **`SALES`** | `BACKOFFICE_MOBILE` | `Dashboard`, `Hub`, `Team`, `ESS` | **Delivery & Field Terminal** (Delivery Note Sign-Off, Upload Foto Surat Jalan, Quotation Approvals) |
| **`HR`** | `BACKOFFICE_MOBILE` | `Dashboard`, `Hub`, `Team`, `ESS` | **ESS Team Approvals** (Leave Approval) + **Operational OPEX Receipt Capture** |
| **`FC` / `MANAGER` / `PURCHASING` / `PPIC` / `FINANCE` / `ENGINEERING`** | `BACKOFFICE_MOBILE` | `Dashboard`, `Hub`, `Team`, `ESS` | Multi-Module Approvals (6-digit Daily Auth PIN), Role Hub Monitor, Terminal Read/Entry sesuai PBAC (`Action.*`) |

### 3.3 Otorisasi Transaksi & Keamanan Lapangan
1. **6-Digit Daily Auth PIN (`has_daily_pin`):**
   - Setiap aksi approval/otorisasi dokumen dari mobile (`POST /api/mobile/backoffice/authorize` untuk PR, PO, Quotation, Delivery, HR Leave, Project SPK) wajib memunculkan **PIN Bottom Sheet 6-digit** (mendukung biometric unlock lokal seperti FaceID/Fingerprint untuk auto-fill PIN tersimpan di Keychain/Keystore yang terenkripsi).
2. **Ed25519 Digital Signature (`QRSig`):**
   - Mendukung penandatanganan & verifikasi QR dokumen (`GET /api/qrsig/me`, `POST /api/qrsig/stamp`) untuk serah terima fisik barang di lapangan.
3. **Biometric Session Lock & Quick Switch:**
   - Token JWT tersimpan aman di Secure Storage (`EncryptedSharedPreferences` / iOS Keychain), dilengkapi lock opsional saat app kembali dari background untuk role Manager/Finance/FC.

---

## 4. Information Architecture & Core Navigation

Untuk menjaga tampilan tetap minimalis dan bersih (*clean-look*), aplikasi menggunakan maksimal **4 Tab Bottom Bar** (mengikuti pola `MobileAppShell.tsx` yang sudah ada di codebase):

1. **Tab 1 — Dashboard (`Home` / `Dashboard`)**
   - *Khusus `OPERATOR`:* Tab 1 langsung menampilkan ringkasan shift aktif + **Shop Floor Terminal** (tanpa menu back-office yang tidak relevan).
   - *Untuk `BACKOFFICE_MOBILE`:* Ringkasan KPI personal/departemen, **Action Required / Pending Approvals**, akses cepat ke **Portable Terminals Launcher**, dan status sinkronisasi offline.
2. **Tab 2 — Terminals / Role Hub (`Terminals` atau `Action Hub`)**
   - Pintu masuk utama untuk seluruh aktivitas **Entry / Logging** berbasis role:
     - **Warehouse Terminal**
     - **Shop Floor Terminal (2-Way)**
     - **QC Inspection Terminal**
     - **Delivery Dispatch Terminal**
     - **Operational OPEX Expense Entry**
   - Sekaligus switcher ke **Role Monitor Hub** (Projects, Inventory Lookup, Procurement Docs, Deliveries, Contacts, Finance Summary).
3. **Tab 3 — Team (`Team`)**
   - Pusat kolaborasi lintas divisi & antar shift: Chat/Forum Threads, Direct Voice/Video Call & Meeting Studio, Schedule & Availability, Action Tasks, serta Meeting Minutes/Recordings.
4. **Tab 4 — ESS (`HR Portal / ESS`)**
   - Self-service karyawan: GPS Clock-In/Out, Pengajuan Cuti/Izin, Jadwal Lembur, Slip Gaji Digital, Skor KPI, dan Manager Leave Approvals.

*(Header Bar kanan atas menyediakan akses cepat 1-tap ke **Notification Center Sheet** & **Profile / System Info / Dark Mode / PIN Sheet**).*

---

## 5. Detailed Functional Requirements Per Page

### 5.1 Halaman Dashboard (`/erp` & `/api/mobile/bootstrap`, `/api/mobile/backoffice/hub`)

**Tujuan:** Memberikan snapshot kondisi pabrik & antrean keputusan dalam < 3 detik setelah aplikasi dibuka, tanpa grafik yang sesak.

#### Komponen & Fitur Utama:
1. **Minimal Identity & Status Header:**
   - Avatar + Nama + Badge Role/Level (`e.g., WAREHOUSE · SUPERVISOR`).
   - Chip status jaringan & database sync (`Online · Synced` atau `Offline · 2 Logs Queued`).
   - Status absensi hari ini dalam 1 pill interaktif (*"Belum Clock-In · Tap untuk Absen"* atau *"Clocked In 07:58"*).
2. **Hero KPI Strip (Horizontal Snap Scroll / 2×2 Minimal Grid):**
   - Disesuaikan secara dinamis berdasarkan role (*Dynamic Role Profile*):
     - *Sales/FC/Finance:* Revenue, Active Projects, Pending Quotations, Open Approvals.
     - *Warehouse/PPIC:* Low Stock Alerts, Pending GRNs, Active Projects, Open PR/PO.
     - *Production:* Active WOTs, Machine Availability, Open Floor Requests, Active NDPs.
   - Angka besar memakai `tabular-nums`, tanpa border tebal; cukup label, angka, dan delta status.
3. **Quick Portable Terminals Launcher (Horizontal Pill / Action Grid):**
   - Tombol 1-tap langsung membuka layar kamera/form terminal sesuai hak akses user:
     - `Scan WOT (Shop Floor)`
     - `Warehouse Terminal`
     - `Pending GRN / QC`
     - `Dispatch DO`
     - `Log OPEX Receipt`
4. **Action Required & Pending Approvals Queue (`GET /api/mobile/approvals/pending`):**
   - Daftar dokumen yang membutuhkan tindak lanjut: `PURCHASE_REQUEST`, `PURCHASE_ORDER`, `HR_LEAVE`, `QUOTATION`, `DELIVERY`, `PROJECT_SPK`.
   - Setiap item menampilkan: Tipe Dokumen, Nomor Referensi, Pemohon/Vendor, Nilai (jika ada), dan SLA/Urgency pill.
   - **Tap Item → Inspector Bottom Sheet:** Ringkasan detail item + histori catatan + tombol **Approve / Revise / Reject** → memicu **6-Digit Daily PIN Pad** → memanggil `POST /api/mobile/backoffice/authorize`.
5. **Active Projects Monitor (Compact Cards):**
   - Progress bar minimalis proyek aktif, status material (`READY / PARTIAL / SHORTAGE`), dan tombol **Share to Team Chat**.

---

### 5.2 Halaman Team (`/team` & `/api/chat/*`, `/api/team/*`)

**Tujuan:** Menyatukan komunikasi operasional (Floor ↔ Supervisor ↔ Warehouse ↔ Office), task tracking, dan meeting dalam antarmuka mirip messenger modern yang ringan.

#### Sub-Tabs di Dalam Halaman Team (Segmented Pill Top Bar):
1. **Messages (Forum & Operational Threads)**
   - List thread berbasis konteks ERP (`THREAD-GENERAL`, `PROJECT`, `WOT`, `PO`, `GRN`, `DO`, DM antar user) dengan badge unread count.
   - Mendukung **Deep-Link Entity Cards** (jika ada link dokumen ERP yang dibagikan lewat `shareToForum`, tap kartu membuka ringkasan dokumen langsung di Mobile Inspector).
   - Mendukung upload foto kamera langsung dari lapangan (kompresi otomatis sebelum `POST /api/upload`), @mention user, dan reply thread.
   - Real-time via **Socket.IO** (`chat:message`).
2. **Tasks (`GET /api/team/tasks`, `PATCH /api/team/tasks/:id`)**
   - Daftar action item pribadi & tim hasil rapat atau delegasi.
   - Filter cepat: `Assigned to Me`, `Due Today`, `Completed`.
   - Swipe / 1-tap toggle status selesai, serta form singkat pengajuan perpanjangan deadline (`POST /api/team/tasks/:id/extension`).
3. **Meet & Studio (`GET /api/team/meetings`, `POST /api/team/calls/direct`)**
   - Jadwal rapat tim, tombol **Join Room** (WebRTC / audio-video call mobile dengan floating call bar), RSVP (`PATCH /api/team/meetings/:id/rsvp`), dan tombol panggilan langsung (*Direct Call*) ke supervisor/rekan.
   - **Availability Status Pill:** User dapat mengubah status kehadirannya (`ONLINE`, `BUSY`, `ON_FLOOR`, `OFFLINE`) melalui `PUT /api/team/availability`.
4. **Archive & Minutes (`GET /api/team/archive`)**
   - Membaca ringkasan rapat (`minutes.md`) dan memutar rekaman audio/video rapat dengan kontrol ringan di mobile.

---

### 5.3 Halaman ESS — Employee Self-Service (`/ess` & `/api/mobile/ess-summary`, `/api/hr/*`)

**Tujuan:** Mempermudah seluruh karyawan (dari Operator hingga Manager) mengakses kebutuhan HR harian secara cepat, akurat dengan validasi GPS.

#### Komponen & Fitur Utama:
1. **Attendance Hero Card (GPS + Live Clock):**
   - Jam live server-synced (`Asia/Jakarta`, WIB) menggunakan ref/timer ringan.
   - Status hari ini: Jam Clock-In, Jam Clock-Out, Lokasi Koordinat / Nama Shift.
   - **Primary Action Button (Large Thumb Zone CTA):**
     - Jika belum absen: `Clock In Now` → meminta GPS (`latitude,longitude`), verifikasi radius lokasi pabrik (opsional geofence feedback), opsional selfie verifikasi jika diaktifkan kebijakan HR → `POST /api/hr/attendances/clock-in`.
     - Jika sudah Clock-In: `Clock Out` → `PUT /api/hr/attendances/clock-out`.
   - Riwayat 14 hari terakhir (`recentAttendances`) dalam list kartu ringkas (*Hadir / Terlambat / Izin / Lembur*).
2. **Leave & Permission (`GET/POST /api/hr/leaves`):**
   - Ringkasan saldo cuti tahunan (*Annual Quota: 12*, *Used*, *Remaining*).
   - Tombol `+ Ajukan Cuti / Izin` membuka Bottom Sheet: Jenis Cuti (`Annual Paid Leave`, `Sick Leave`, `Unpaid Leave`, `Special Permit`), Date Range Picker, Alasan, dan Lampiran foto surat dokter via kamera.
   - **Manager Approval Mode (Segmented Toggle `My ESS` ↔ `Team Approvals`):** Muncul otomatis untuk `MANAGER`, `HR`, `FC`. Menampilkan pengajuan cuti bawahan dengan tombol cepat `Approve` / `Reject` + catatan singkat.
3. **Overtime Schedules (`project_overtime_schedules`):**
   - Daftar jadwal lembur proyek yang disetujui/pending agar operator & staf tahu penugasan lembur hari ini.
4. **Payslip & Tax Identity (`GET /api/hr/payslips`):**
   - Daftar slip gaji bulanan dengan masking nominal default (*Tap eye icon / biometric auth to reveal* agar aman dibuka di area publik/pabrik).
   - Rincian: Gaji Pokok, Tunjangan, Lembur, Potongan, PPh21/BPJS, Take Home Pay + Export/Share PDF.
5. **KPI & Employee Profile Card:**
   - Skor KPI terbaru, ID Karyawan (`employee_no`), Status Kontrak (`PKWT/PKWTT`), Work Center, dan tombol pengaturan **6-Digit Daily Auth PIN**.

---

## 6. Portable Entry & Logging Terminals (Core Field Features)

Bagian ini adalah pembeda utama aplikasi mobile dibandingkan dashboard baca-saja: **layar entry/logging terdedikasi yang dioptimalkan untuk 1 tangan, kamera barcode/QR, dan input cepat di kondisi lapangan**.

### 6.1 Terminal 1: Shop Floor Terminal (2-Way Workstation)
**Target User:** `OPERATOR`, `PRODUCTION`  
**Route Web Terkait:** `/shopfloor`  
**Endpoints:** `/api/mobile/shopfloor/workstation`, `/api/wots/scan`, `/api/wots/confirm-completion`, `/api/floor-requests`, `/api/production/ndp`, `/api/mobile/shopfloor/thread-reply`, `/api/mobile/shopfloor/quick-action`

#### Alur & Struktur Layar (4 Segmented Sub-Tabs):
1. **Sub-Tab `SCAN` (Eksekusi WOT & Output Logging):**
   - **Station / Mesin Selector:** Otomatis ter-preselect dari `assigned_machine` / `work_center_id` milik operator, dengan opsi ubah stasiun (`GET /api/production/stations/list`).
   - **Camera-First QR Scanner Viewfinder:** Area scan langsung dengan toggle senter/flash (penting di area pabrik yang redup) + fallback input manual kode lot WOT.
   - **WOT Verification Card (Hasil Scan):** Menampilkan Lot Number, Project, Proses BOP, Target Qty, dan status validasi (*Machine Lockdown / Station Constraint Check*).
   - **Quantity Stepper Input:** Input **Good Qty** & **Reject/Scrap Qty** dengan tombol stepper besar (`-1`, `+1`, `+10`, `MAX`) agar nyaman ditekan memakai sarung tangan kerja + Dropdown/Chip Alasan Reject.
   - **Confirm Completion CTA:** Mengirim ke `POST /api/wots/confirm-completion` (atau masuk antrean offline dengan `Idempotency-Key` bila jaringan terputus).
2. **Sub-Tab `FLOOR REQ` (Permintaan Material / Tooling Urgent):**
   - Form super ringkas: Tipe (`MATERIAL`, `TOOLING`, `SPAREPART`), Urgensi (`NORMAL`, `URGENT`), Nama/Scan Item, Qty & Satuan, Mesin Tujuan, Foto Kondisi (opsional), dan Catatan.
   - Daftar status permintaan saya (`PENDING`, `FULFILLED`, `REJECTED`) dengan pembaruan real-time dari Gudang/Produksi.
3. **Sub-Tab `NDP` (Notice to Down Process — Lapor Mesin Rusak / Stop):**
   - Tombol darurat merah terkalibrasi (*Crimson*) untuk melapor breakdown mesin/proses (`MACHINE_BREAKDOWN`, `MATERIAL_ISSUE`, `QUALITY_HOLD`, `POWER_OUTAGE`).
   - Input Mesin (`GET /api/setup-master/machines/availability`), Severity (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`), Deskripsi gangguan + Foto kerusakan.
   - Mengirim ke `POST /api/production/ndp` dan otomatis menandai status mesin menjadi `MAINTENANCE`.
4. **Sub-Tab `NOTES & HANDOVER` (2-Way Floor Chat & Shift Handover):**
   - **Floor Thread:** Chat 2-arah khusus project/WOT antara Operator dan Supervisor Produksi (`POST /api/mobile/shopfloor/thread-reply`).
   - **Shift Handover Sheet:** Form serah terima shift (`SHIFT_1 / SHIFT_2 / SHIFT_3`), ringkasan tugas selesai, kendala tertunda, dan penerima shift berikutnya (`action_type: "SHIFT_HANDOVER"`).

---

### 6.2 Terminal 2: Warehouse Physical Terminal
**Target User:** `WAREHOUSE`, `FC` (serta read-only stock lookup untuk `PPIC`/`ENGINEERING`/`SALES`)  
**Route Web Terkait:** `/warehouse` (Tab Terminal, Pending GRN, STO, Stock)  
**Endpoints:** `/api/inventory/items`, `/api/items/code/:code`, `/api/inventory/consume`, `/api/inventory/return`, `/api/warehouse/pending-incoming`, `/api/warehouse/intake-grn`, `/api/warehouse/return-grn`, `/api/inventory/sto`, `/api/warehouse/locations/*`, `/api/sales/deliveries`

#### Alur & Struktur Layar (4 Segmented Sub-Tabs):
1. **Sub-Tab `CONSUME / RETURN` (Pengeluaran & Pengembalian Material):**
   - Scan QR Label SKU / Bin Gudang atau ketik kode item (`GET /api/items/code/:code`).
   - Toggle arah transaksi yang jelas secara visual: **`WITHDRAW` (Keluar ke Proyek)** vs **`RETURN` (Kembali ke Rak)**.
   - Pilih Proyek Aktif & lihat daftar **BOM Allocation Remaining** proyek tersebut agar staf gudang tidak salah mengeluarkan kuota material.
   - Input Qty + Nama Penerima Lapangan (`recordedBy`) + Submit (`POST /api/inventory/consume` atau `/api/inventory/return`).
2. **Sub-Tab `GRN INTAKE` (Penerimaan Fisik PO ke Rak):**
   - Menampilkan antrean `pending-incoming` (PO yang sudah melewati/siap terima di gudang).
   - Verifikasi **kuantitas fisik diterima** per item (tanpa menampilkan/mengubah harga PO di terminal penerimaan fisik sesuai aturan tata kelola), assign kode **Rak / Bin 3D** (`location_id`), cetak/preview QR label intake, atau ajukan return GRN jika fisik tidak sesuai (`POST /api/warehouse/intake-grn`).
3. **Sub-Tab `STO OPNAME` (Stock Take / Stock Opname Berjalan):**
   - Daftar sesi STO aktif (`GET /api/inventory/sto`).
   - Mode **"Walk & Scan"**: Staf berjalan menyusuri lorong rak, scan QR Bin/SKU, masukkan jumlah hitungan fisik aktual (*System Qty vs Physical Count*), sistem langsung menandai selisih (*Variance*) dan menyimpan ke sesi STO (`POST /api/inventory/sto`).
4. **Sub-Tab `DISPATCH SIGN-OFF` (Serah Terima Pengiriman DO):**
   - Antrean `DRAFT` / `READY_TO_DISPATCH` Delivery Notes.
   - Checklist barang termuat, **Foto Bukti Muat / Surat Jalan Tertanda** langsung dari kamera (`POST /api/upload`), dan konfirmasi Dispatch (`Dispatch Sign-Off`).

---

### 6.3 Terminal 3: QC Inspection Terminal (Incoming & Process QC)
**Target User:** `QA_QC`, `FC`  
**Route Web Terkait:** `/qc/incoming-material`, `/qc/process-inspection`  
**Endpoints:** `/api/purchasing/pos`, `/api/purchasing/grns`, `/api/purchasing/complete-grn`, `/api/qc/process-hub`

#### Fitur Utama Portable QC:
1. **Incoming Material QC (GRN Inspection):**
   - Daftar PO siap inspeksi kedatangan barang.
   - Per item: Input `Qty Received`, `Qty Passed`, `Qty Rejected`, nomor `Batch/Lot Number`, status QC (`PASSED` / `PARTIAL` / `REJECTED`), foto bukti defect bila reject, dan otorisasi dengan **6-Digit Daily Auth PIN**.
   - **Rule Ketat:** Fokus 100% pada verifikasi kuantitas fisik & kualitas barang (mengabaikan pricing di layar GRN).
2. **In-Process QC (IPQC) & NCR Quick Log:**
   - Pilih Proyek & Langkah BOP (`ProcessBopGateStepper`), isi parameter pengukuran (`Sample Size`, `Passed Qty`, `Defect Qty`, `Measured Value`, `Disposition`), dan foto komponen.
   - **Quick NCR Button:** Jika ditemukan cacat produksi di lantai pabrik, inspektor cukup memotret cacat, memilih kategori (`DIMENSIONAL_OUT_OF_TOLERANCE`, `SURFACE_DEFECT`, dll.), severity (`MINOR / MAJOR / CRITICAL`), dan aksi disposisi (`REWORK / SCRAP / USE_AS_IS`).

---

### 6.4 Terminal 4: Operational Expense (OPEX) & Delivery Proof Logger
**Target User:** `HR`, `FC` (OPEX) | `SALES`, `WAREHOUSE` (Delivery Proof)  
**Endpoints:** `/api/finance/opex`, `/api/sales/deliveries`, `/api/upload`

1. **Portable OPEX Receipt Capture (HR & Operational):**
   - Memudahkan staf operasional/HR memfoto struk/kwitansi di lapangan (BBM, tol, utilitas, pembelian mendadak petty cash) langsung saat transaksi terjadi.
   - Mengisi template cepat (`RECURRING_OPEX_TEMPLATES` atau manual): Kategori/COA, Tanggal, Sumber Bayar (`Petty Cash 1109` / `Bank 1101` / `Accrual 2107`), Nominal DPP/PPN/PPh, dan langsung simpan sebagai **Draft** atau **Submit** ke antrean HR/Finance.
2. **Delivery Proof & Revision Logger:**
   - Sopir/Sales/Gudang dapat memfoto Surat Jalan bertanda tangan penerima di lokasi proyek customer dan memperbarui status pengiriman secara real-time.

---

## 7. Offline-First Synchronization & Real-Time Architecture

Mengingat kondisi jaringan di area produksi/gudang beton pracetak tidak selalu stabil, aplikasi mobile wajib menerapkan arsitektur sinkronisasi berikut:

### 7.1 Local Offline Mutation Queue (`offlineSyncStore`)
- Setiap transaksi terminal yang bersifat *append/log* (`POST /api/wots/confirm-completion`, `POST /api/floor-requests`, `POST /api/production/ndp`, `POST /api/inventory/consume`, `POST /api/inventory/sto`) saat offline:
  1. Disimpan ke penyimpanan persisten lokal (SQLite/MMKV/IndexedDB) dengan `id` UUID unik sebagai header `Idempotency-Key`.
  2. Menampilkan badge **Pending Sync Counter** di top bar dan daftar antrean yang bisa dilihat user.
  3. Begitu jaringan kembali online (`NetInfo` / `window.online`), worker memproses antrean secara sekuensial (FIFO):
     - Status `2xx`: hapus dari antrean, tampilkan toast konfirmasi sinkronisasi.
     - Status `4xx` (error validasi permanen): pindahkan ke **"Sync Attention / Failed Log"** agar user bisa meninjau & memperbaiki tanpa membuat loop retry macet.
     - Status `5xx` / timeout: tahan di antrean untuk retry otomatis dengan exponential backoff.

### 7.2 Real-Time Push & Event Subscriptions (Socket.IO)
Aplikasi mempertahankan koneksi Socket.IO (auto-pause/disconnect rapi saat app *backgrounded* untuk hemat baterai, reconnect instan saat *foreground*) untuk mendengarkan event:
- `chat:message` — Pesan baru di Team / Shop Floor Thread.
- `production:updated` — Perubahan status WOT, Floor Request baru, NDP aktif, atau Shift Handover.
- `workflow:updated` — Dokumen disetujui/direvisi/ditolak dari Web atau Mobile lain.
- `team:call:incoming` — Panggilan langsung / undangan meeting studio.

### 7.3 Media & Camera Upload Pipeline
- Semua foto yang diambil kamera (bukti GRN, cacat NCR, struk OPEX, bukti DO, lampiran chat) **wajib dikompresi di sisi klien** sebelum upload ke `POST /api/upload` (maksimal sisi terpanjang `1600px`, JPEG quality `0.78`, target `< 400KB`) untuk menghemat kuota seluler dan menghindari timeout di area sinyal lemah.

---

## 8. Performance & Craft Standards (Mobile UX Checklist)

Mengacu pada standar performa FHTBS-ERP dan audit checklist `RubenGlez/mobile-design`:

1. **Zero Scroll Jank:**
   - Seluruh daftar panjang (Stock SKU, Riwayat Absensi, Pesan Team, Antrean Approval) wajib menggunakan virtualized list (`FlatList` / `FlashList` pada React Native, atau `LazyColumn` pada Compose, atau virtualizer/CSS containment pada Web/Capacitor).
   - Dilarang melakukan kalkulasi formatter (`Intl.NumberFormat`, `Intl.DateTimeFormat`) atau `backdrop-filter: blur()` berat di dalam setiap item list yang di-scroll.
2. **60fps Navigation & Sheet Transitions:**
   - Transisi bottom sheet & modal menggunakan GPU-accelerated transform (`translateY` / `opacity`) dengan spring natural, tanpa memicu layout reflow.
3. **Touch & Accessibility:**
   - Minimum touch target `48×48dp` pada seluruh tombol terminal (termasuk tombol `+`/`-` kuantitas untuk pemakaian sambil berdiri).
   - Kontras teks memenuhi rasio WCAG AA (`>= 4.5:1`), terutama di bawah cahaya matahari luar ruangan (*high-brightness outdoor readability*).
4. **Trunk & Nielsen Critique Guardrails:**
   - **Trunk Test:** Dari layar mana pun, user dalam 1 lirikan harus tahu: *Saya ada di modul/terminal apa*, *Saya login sebagai role apa*, *Apakah device sedang Online/Offline*, dan *Bagaimana cara kembali 1 tap*.
   - **Destructive Action Guard:** Aksi berisiko (Report NDP yang menghentikan mesin, Reject dokumen, Sign-off Dispatch) wajib menampilkan konfirmasi eksplisit atau PIN 6-digit.

---

## 9. API Integration Summary (Contract Reference)

Seluruh endpoint di bawah sudah tersedia pada backend FHTBS-ERP (`src/routes/*`):

| Domain | Method & Endpoint | Kegunaan di Mobile |
| :--- | :--- | :--- |
| **Auth & Bootstrap** | `POST /api/mobile/auth/login` | Login mobile (termasuk role `OPERATOR`), return JWT + scope + assigned machine |
| | `GET /api/mobile/bootstrap` | Handshake profil, status DB parity, & counters awal |
| | `GET /api/auth/daily-key` | Cek status apakah 6-digit Daily Auth PIN sudah diatur |
| | `GET /api/qrsig/me`, `POST /api/qrsig/stamp` | Identitas & stempel tanda tangan digital Ed25519 |
| **Dashboard & Approvals** | `GET /api/mobile/backoffice/hub` | Data agregat 8 kategori monitoring + summary KPI |
| | `GET /api/mobile/approvals/pending` | Daftar antrean PR, PO, Leave, Project siap tindak lanjut |
| | `POST /api/mobile/backoffice/authorize` | Approve/Revise/Reject dokumen dengan 6-digit Daily PIN |
| | `GET /api/dashboard/pending-actions` | Action items spesifik departemen |
| **Team & Comms** | `GET /api/team/overview`, `GET /api/chat/threads` | Daftar channel, thread operasional, & unread count |
| | `GET /api/team/tasks`, `PATCH /api/team/tasks/:id` | Manajemen task & update progres |
| | `GET /api/team/meetings`, `POST /api/team/calls/direct` | Jadwal meeting & panggilan langsung |
| | `PUT /api/team/availability` | Update status kehadiran tim (`ONLINE/BUSY/ON_FLOOR`) |
| **ESS & HR** | `GET /api/mobile/ess-summary` | Bundle absensi hari ini, kuota cuti, slip gaji, KPI, lembur |
| | `POST /api/hr/attendances/clock-in` | Clock-in berbasis GPS koordinat |
| | `PUT /api/hr/attendances/clock-out` | Clock-out berbasis GPS koordinat |
| | `GET / POST /api/hr/leaves` | Lihat riwayat & ajukan cuti/izin baru |
| **Shop Floor Terminal** | `GET /api/mobile/shopfloor/workstation` | Data workstation operator (WOT, BOP, Floor Req, NDP, Handover, Notes) |
| | `POST /api/wots/scan` | Scan & validasi QR WOT terhadap stasiun/mesin |
| | `POST /api/wots/confirm-completion` | Catat hasil output (Good & Reject qty) |
| | `POST /api/floor-requests` | Kirim permintaan material/tooling mendadak |
| | `POST /api/production/ndp` | Laporkan breakdown/downtime mesin (NDP) |
| | `POST /api/mobile/shopfloor/thread-reply` | Balas catatan Shop Floor 2-arah |
| | `POST /api/mobile/shopfloor/quick-action` | Quick action (`WOT_STATUS`, `FLOOR_REQUEST`, `REPORT_NDP`, `SHIFT_HANDOVER`) |
| **Warehouse Terminal** | `GET /api/items/code/:code`, `GET /api/inventory/items` | Lookup item/SKU dari scan QR/Barcode |
| | `POST /api/inventory/consume`, `POST /api/inventory/return` | Catat pengambilan & pengembalian material terhadap proyek |
| | `GET /api/warehouse/pending-incoming` | Daftar PO menunggu penerimaan fisik |
| | `POST /api/warehouse/intake-grn`, `POST /api/warehouse/return-grn` | Intake barang masuk ke rak atau return fisik |
| | `GET / POST /api/inventory/sto` | Sesi & input hitungan fisik Stock Opname (STO) |
| **QC & Field Terminals** | `GET /api/purchasing/pos`, `POST /api/purchasing/complete-grn` | Inspeksi kualitas material masuk (Incoming QC) |
| | `GET /api/qc/process-hub` | Hub inspeksi IPQC & log NCR |
| | `GET / POST /api/finance/opex` | Entry & foto kwitansi Operational OPEX |
| | `GET /api/sales/deliveries`, `POST /api/upload` | Sign-off Delivery Note & upload foto bukti lapangan |

---

## 10. Phased Delivery Roadmap

### Phase 1 — Core Shell, Auth & Shop Floor Operator MVP
- Login Mobile (`OPERATOR` & `BACK_OFFICE`), Biometric + Secure Token Storage.
- **Dashboard** ringkas (berbasis scope) + **ESS** (GPS Clock-In/Out, Leave Request, Payslip viewer).
- **Shop Floor Terminal** penuh (Kamera QR Scanner WOT, Output Stepper, Floor Request, NDP, 2-Way Notes, Shift Handover) + **Offline Sync Queue**.

### Phase 2 — Warehouse, QC & Field Logging Terminals
- **Warehouse Physical Terminal** (Consumption/Return, Pending GRN Intake, STO Walk & Scan Opname, Dispatch Sign-Off).
- **QC Inspection Terminal** (Incoming GRN QC & Quick NCR with compressed photo upload).
- **OPEX Receipt Logger** & **Delivery Note Proof Sign-Off**.

### Phase 3 — Full Team Collaboration & Executive Approvals
- **Team Hub** penuh (Real-time Socket.IO Chat, Mention & ERP Entity Deep-Link Cards, Direct Audio/Video Call & Tasks).
- **Back-Office Approval Engine** dengan **6-Digit Daily Auth PIN Bottom Sheet** & **Ed25519 QRSig** verification.
- Dark Mode shift malam, widget shortcut scan cepat, dan audit polish menggunakan playbook *Critique & Harden* dari `RubenGlez/mobile-design`.
