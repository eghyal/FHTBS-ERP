# LAPORAN KOMPREHENSIF
## Analisis & Rekomendasi Pengembangan Modul Rekrutmen — FHTBS-ERP

* **Tanggal:** 19 Desember 2026
* **Repositori:** `eghyal/FHTBS-ERP` (branch `main`, 776 file, 18+ commit aktif Okt–Des 2026)

> **Catatan Metodologi:** 
> Laporan ini disusun berdasarkan:
> 1. Arsitektur repositori yang terverifikasi (daftar 776 path dan riwayat commit).
> 2. Pola integrasi lintas modul yang terlihat (`Finance ↔ HRIS`, `Procurement`, `Production`).
> 3. Masalah yang dilaporkan oleh pengguna.
> 
> *Disclaimer:* File spesifik modul rekrutmen belum berhasil dibaca isinya karena daftar path terpotong pada direktori `src/components/erp/qc/`. Seluruh klaim yang belum terverifikasi pada tingkat kode ditandai secara eksplisit di tiap bagian.

---

## 1. Ringkasan Eksekutif

1. **Arsitektur Skala Besar & Preseden Integrasi:**  
   **FHTBS-ERP** merupakan aplikasi berbasis React/TypeScript (Vite + Bun + PWA) berskala besar yang mencakup modul Finance, Procurement, PPIC, Production (BOM/BOP, ISA-95), Inventory, QC, HR, Forum, Music, Calendar, CMS Admin, serta autentikasi berbasis PIN. Commit terakhir (19 Des 2026) memperkuat fitur *Finance Book Closing*, termasuk tab `BookClosingHrisPrqTab` — membuktikan bahwa pola integrasi lintas modul (`Finance ↔ HRIS`) sudah terbangun dan dapat direplikasi untuk alur `Rekrutmen → ERP`.
2. **Validitas Masalah Desain:**  
   Tiga keluhan utama yang dilaporkan valid secara arsitektural, yaitu:
   * Form *Post Vacancy* kelebihan muatan (*overloaded*) field.
   * Duplikasi skema kontrak dan *work schedule type*.
   * Workflow rekrutmen yang tidak tersambung dari hulu ke hilir.  
   Ketiganya merupakan gejala klasik dari ketiadaan *state machine* dan *master-data mapping layer*.
3. **Rekomendasi Inti:**  
   Jadikan modul rekrutmen sebagai **satu pipeline berstatus tunggal (*single source of truth*)** yang secara otomatis memicu pembuatan entitas **Employee + User ERP + Payroll Component** saat kandidat berstatus `HIRED`, serta memangkas form *Post Vacancy* menjadi **±8 field inti** dengan atribut sisanya ditarik otomatis (*default*) dari master data.

---

## 2. Temuan Arsitektur Repositori *(Terverifikasi)*

### 2.1 Stack & Pola yang Teridentifikasi

| Aspek | Bukti dari Repositori |
| :--- | :--- |
| **Frontend** | React + TypeScript (`src/App.tsx`), struktur komponen modular per domain (`components/erp/{finance,procurement,ppic,production,inventory,qc,hr,...}`) |
| **Backend Ringan** | `server.ts` dengan integrasi **Supabase** (`SupabaseSyncPanel.tsx`, `DatabaseBackupPanel.tsx`) |
| **PWA** | Tersedia `manifest.json` dan set ikon lengkap → siap dimanfaatkan sebagai portal pelamar mobile |
| **Auth & RBAC** | `MissingPinWarningModal` serta commit `feat(rbac): implement finance role and security phase 0` → fondasi RBAC tahap 0 sudah ada dan dapat diperluas ke rekrutmen |
| **Dokumen** | `AuthorizeDocModal`, `ReviseDocModal`, fitur *document stamp*, dan pustaka PDF (commit 12 Des) → pembuatan *offer letter* dan kontrak kerja dapat mengalir dalam workflow yang sama |
| **Integrasi Finance ↔ HRIS** | `BookClosingHrisPrqTab`, `PayrollSettlementModals` → preseden integrasi data antar-modul sudah tersedia |

### 2.2 Implikasi Arsitektural untuk Modul Rekrutmen

* **Konsistensi Pola UI/UX:** Modul lain seperti *Procurement* dan *Production* telah menerapkan pola **pipeline + modal + audit timeline** (`AuditTimeline.tsx`, `OrderLifecycleStepper.tsx`). Modul rekrutmen sebaiknya mengadopsi pola serupa alih-alih membangun pola baru demi menjaga konsistensi UX dan mempercepat pengembangan.
* **Reusabilitas Komponen:** Komponen `OrderLifecycleStepper` dapat langsung digunakan ulang (*reused*) sebagai visualisasi tahapan pelamar (`Applied → Screened → Interview → Offered → Hired → Onboarded`).

---

## 3. Analisis Masalah & Solusi

### 3.1 Masalah 1: Form *Post Vacancy* Terlalu Ramai + Redundansi Skema Kontrak & *Work Schedule*

#### Diagnosa
Pengisian skema kontrak dan *work schedule type* secara manual pada form lowongan (*vacancy*) bersifat redundan karena keduanya merupakan atribut melekat pada **jabatan/grade** di master data HRIS. Selain itu, keberadaan input *Target Work Center* menambah beban pengisian tanpa memberikan nilai tambah bagi pelamar (kandidat tidak melamar ke *work center* spesifik). Setiap input manual membuka celah inkonsistensi pada pengaturan gaji, jadwal kerja, dan penempatan.

#### Solusi — Prinsip *"Convention over Configuration"*

##### A. Pemangkasan Form Menjadi ±8 Field Inti

| # | Field | Sumber Data | Keterangan |
| :---: | :--- | :--- | :--- |
| **1** | **Judul Posisi** | Master `positions` | Menggunakan *autocomplete* (bukan *free text*) |
| **2** | **Departemen** | Otomatis dari posisi | *Read-only* |
| **3** | **Grade / Level** | Otomatis dari posisi | *Read-only* |
| **4** | **Tipe Kontrak** | Otomatis dari grade | PKWTT/PKWT — **hapus input manual untuk eliminasi redundansi** |
| **5** | **Work Schedule** | Otomatis dari grade/departemen | Shift/panitia — **hapus input manual untuk eliminasi redundansi** |
| **6** | **Rentang Gaji** | *Default* dari *grade band* | Dapat di-*override* dengan kewajiban mencantumkan alasan (terintegrasi ke payroll) |
| **7** | **Jumlah Kebutuhan & Target Tanggal Masuk** | Input HR | Kuota posisi dan target *join date* |
| **8** | **Deskripsi & Persyaratan** | Template per posisi | Terisi otomatis dari template jabatan dan tetap *editable* |

##### B. Eliminasi *Target Work Center*
* **Rekomendasi:** Hapus field *Target Work Center* dari form *Post Vacancy*.
* **Ketentuan:** Penempatan spesifik ke *work center* diputuskan pada fase **onboarding/penempatan**, bukan saat pembukaan lowongan. Apabila dalam kasus tertentu rekrutmen ditujukan khusus untuk *plant* atau unit tertentu, informasi tersebut cukup dicantumkan dalam deskripsi pekerjaan, bukan sebagai field struktural.

##### C. Pemetaan Role & Departemen via Tabel Jembatan (`position_map`)
Gunakan satu tabel pemetaan terpusat untuk menghubungkan master jabatan HRIS dengan konfigurasi ERP dan Payroll:

```text
positions (HRIS Master)
   │
   └──► position_map {
          default_department_id,
          default_grade_id,
          default_contract_type,
          default_work_schedule_id,
          salary_band_min,
          salary_band_max,
          erp_role_id (RBAC),
          payroll_component_set_id
        }
```

Dengan skema ini, saat kandidat berstatus *hired*, seluruh atribut krusial (role ERP, departemen, jadwal kerja, serta komponen gaji) otomatis terisi dari **satu sumber kebenaran (*single source of truth*)**.

---

### 3.2 Masalah 2: Workflow Rekrutmen Berantakan & Tidak Tersambung Hulu–Hilir

#### Diagnosa
Status pelamar berpotensi tersimpan secara tersebar (di dalam state komponen UI, tabel terpisah, atau diperbarui secara manual), belum memiliki *state machine* yang baku, ketiadaan pemicu (*trigger*) otomatis antar-tahap, serta belum ada mekanisme serah-terima (*handoff*) data kandidat menjadi entitas karyawan (*employee*).  
*(Catatan: Kondisi ini belum terverifikasi pada kode sumber dan memerlukan inspeksi file rekrutmen aktual.)*

#### Solusi — Definisi Satu Mesin Status (*State Machine*)

```text
DRAFT ──► PUBLISHED ──► (Otomatis: Portal PWA terbuka untuk pelamar)
             │
             ▼
          APPLIED ──► SCREENING ──► SHORTLISTED ──► INTERVIEW (1..n) ──► OFFERED
                                                                            │
   ┌────────────────────────────────────────────────────────────────────────┘
   ▼
ACCEPTED ──► HIRED ──► ONBOARDING ──► ACTIVE (Akun ERP aktif)

Cabang Terminasi / Pengecualian:
  • REJECTED       (Wajib mencantumkan alasan & tahap penolakan)
  • OFFER_DECLINED (Opsional)
  • WITHDRAWN      (Opsional)
  • BLACKLISTED    (Opsional)
```

##### Aturan Integrasi Hulu–Hilir (Otomasi Berbasis *Event*)

| Peristiwa (*Event*) | Aksi Otomatis Sistem |
| :--- | :--- |
| **`PUBLISHED`** | Menghasilkan URL lowongan publik (memanfaatkan kapabilitas PWA + CMS Public yang sudah tersedia). |
| **`APPLIED`** | Mengirim notifikasi ke HR; melakukan deduplikasi berdasarkan email/NIK; menerbitkan nomor tiket aplikasi untuk pelamar. |
| **`SHORTLISTED`** | Mengirimkan undangan wawancara secara otomatis (menggunakan ulang `SendEmailModal` + template pesan). |
| **`OFFERED`** | Membuat dokumen *offer letter* melalui Document Workspace + *stamp* PDF (fitur commit 12 Des), disertai alur persetujuan via `AuthorizeDocModal`. |
| **`ACCEPTED`** | Membuat *draft* entitas `Employee` dan melakukan *prefill* komponen payroll berdasarkan *salary band* serta jadwal kerja. |
| **`HIRED`** | **Menjalankan transaksi atomik:**<br>1. Membuat baris data pada tabel `employees`<br>2. Membuat akun `users` / PIN (mengadopsi alur `MissingPinWarningModal`)<br>3. Menetapkan `erp_role_id` dari `position_map`<br>4. Menetapkan departemen kerja<br>5. Mengaktifkan komponen payroll<br>6. Menjadwalkan daftar tugas (*task list*) onboarding |
| **`ACTIVE`** | Memperbarui `filled_count` pada lowongan secara otomatis dan menutup lowongan jika kuota telah terpenuhi. |

##### Komponen Repositori yang Dapat Digunakan Ulang (*Reusable*)

| Komponen Existing | Peran dalam Modul Rekrutmen |
| :--- | :--- |
| `OrderLifecycleStepper` | Visualisasi *pipeline* tahapan proses pelamar |
| `AuditTimeline` | Pencatatan jejak setiap perubahan status (*audit trail* rekrutmen) |
| `WorkflowVisualizer` | Antarmuka admin untuk meninjau atau menyesuaikan alur kerja |
| `SendEmailModal` | Pengiriman undangan wawancara dan notifikasi status pelamar |
| `AuthorizeDocModal` + *Document Stamp* | Proses persetujuan dan pembubuhan stempel digital pada *offer letter* |
| `ClosingReminderBanner` *(pola)* | Pengingat SLA (*Service Level Agreement*) pada setiap tahapan seleksi |

##### *Guard Rails* (Aturan Pengaman Transisi)
* **Auditabilitas Wajib:** Setiap transisi status wajib mencatat `actor`, `timestamp`, dan `reason` (wajib diisi khususnya untuk status `REJECTED`).
* **Validasi Urutan:** Sistem melarang pelompatan status secara langsung (misalnya dari `APPLIED` langsung ke `HIRED` tanpa melalui tahap wawancara), kecuali menggunakan mekanisme *override* yang memerlukan otorisasi/approval khusus.
* **Kontrol SLA:** Penerapan batas waktu (*SLA*) di tiap tahapan seleksi disertai sistem pengingat otomatis.

---

### 3.3 Masalah 3: Ketidakpastian Integrasi Gaji, Role, dan Departemen

Meskipun belum terverifikasi secara langsung pada kode modul rekrutmen, prinsip penyelesaiannya adalah **melarang penyalinan nilai gaji secara manual** dari form lowongan ke modul payroll. 

Gunakan acuan ***salary band* per grade** pada master data HRIS. Form lowongan cukup menyimpan referensi `grade_id` (beserta catatan *override* yang teraudit apabila terjadi penyesuaian). Ketika status kandidat mencapai `HIRED`, sistem payroll menarik nominal langsung dari *band* tersebut. Pendekatan ini menghilangkan risiko selisih antara nominal pada *offer letter* dan data *payroll* — salah satu sumber *bug* paling umum pada sistem ERP HR.

---

## 4. Potensi Pengembangan Lanjutan *(Pasca-Analisa Repo)*

1. **Portal Pelamar Berbasis PWA:**  
   Memanfaatkan `manifest.json` dan aset ikon yang sudah ada untuk membangun rute publik `/careers` yang dilengkapi login OTP ala *storefront* (menggunakan ulang *OTP gateway* dari commit 16 Des).
2. **Talent Pool & Re-engagement:**  
   Kandidat dengan status `REJECTED` atau `OFFER_DECLINED` yang potensial disimpan ke dalam *talent pool* dengan penandaan keahlian (*skill tags*), disertai notifikasi otomatis saat lowongan baru yang relevan dibuka.
3. **Program Referral Karyawan:**  
   Memanfaatkan modul forum internal yang sudah tersedia sebagai kanal distribusi lowongan dan pelacakan referral karyawan.
4. **Analitik Rekrutmen (*Recruitment Analytics*):**  
   Struktur data status yang terstandarisasi pada poin 3.2 memungkinkan pembuatan *dashboard* metrik seperti *time-to-hire* per posisi, *source-of-hire*, dan *funnel conversion rate* hanya melalui kueri agregasi sederhana.
5. **Checklist Onboarding Terintegrasi:**  
   Penyediaan daftar tugas onboarding spesifik berdasarkan role (penyiapan perangkat IT, pemberian akses sistem, hingga jadwal induksi) dengan pemantauan status penyelesaian.
6. **Penguatan Keamanan & RBAC:**  
   Memperluas implementasi RBAC fase 0 ke dalam modul rekrutmen (contoh: staf HR berhak memublikasikan lowongan, *hiring manager* hanya dapat melihat kandidat posisinya, dan panelis wawancara hanya memiliki akses terbatas pada jadwal serta form penilaian).
7. **Quality Engineering & Pengujian:**  
   Mengingat belum terlihatnya direktori pengujian (*test/CI*) pada daftar file yang terbaca, disarankan menambahkan minimal *smoke test* untuk alur utama rekrutmen serta validasi migrasi untuk skema `position_map`.
8. **Dokumentasi Arsitektur (ADR):**  
   Menyusun *Architecture Decision Record (ADR)* terkait keputusan penghapusan *work center* dan deduplikasi atribut kontrak/jadwal agar keputusan desain ini terdokumentasi dan tidak berulang di masa mendatang.

---

## 5. Roadmap Prioritas *(4 Sprint — Estimasi 2 Minggu/Sprint)*

| Sprint | Target Deliverable Utama |
| :---: | :--- |
| **Sprint 1** | Pembangunan master data `positions` + tabel jembatan `position_map` (pemetaan role, departemen, grade, *salary band*, tipe kontrak, dan jadwal kerja) serta migrasi data yang sudah ada. |
| **Sprint 2** | Redesain form *Post Vacancy* menjadi ±8 field inti; eliminasi field *Target Work Center*; penghapusan input manual yang redundan untuk skema kontrak dan jadwal kerja. |
| **Sprint 3** | Implementasi *state machine* tunggal, integrasi `AuditTimeline`, sistem notifikasi, penggunaan ulang `OrderLifecycleStepper`, serta penerapan *guard rails* transisi status. |
| **Sprint 4** | Otomasi transaksi penuh (`HIRED → Employee → User/PIN → Payroll → Onboarding`), peluncuran portal pelamar PWA (`/careers`), dan pembuatan *dashboard funnel* rekrutmen. |

---

## 6. Keterbatasan & Saran Tindak Lanjut

* **Keterbatasan Inspeksi Kode:**  
  Isi spesifik dari file-file modul rekrutmen belum sempat dibaca karena daftar *path* repositori terpotong pada direktori `src/components/erp/qc/` akibat batasan sesi pengambilan data. Oleh karena itu, seluruh analisis yang merujuk pada implementasi internal modul rekrutmen berstatus *belum terverifikasi*.
* **Langkah Tindak Lanjut untuk Presisi Tingkat Kode:**  
  Lakukan pemindaian lokal pada repositori dengan memetakan seluruh file yang mengandung kata kunci `vacancy|recruit|applicant|onboard|candidate` beserta definisi *state* atau status di dalamnya — atau lanjutkan pembacaan repositori pada sesi berikutnya untuk memperbarui laporan ini dengan temuan kode aktual (struktur field form, *event handler*, serta kueri Supabase) sekaligus menyusun *patch* implementasi yang konkret.