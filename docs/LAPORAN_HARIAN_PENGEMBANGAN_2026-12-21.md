# LAPORAN HARIAN PENGEMBANGAN SISTEM (DAILY DEVELOPMENT REPORT)

**Sistem**: ERP, HRIS & Shopfront Paving Joss  
**Tanggal**: 21 Desember 2026  
**Domain Produksi**: `https://pavingjoss.ai.studio`  
**Proyek Supabase**: `wxyfgfqaiqrfeofxemgu`

---

## Ringkasan Eksekutif

Hari ini dilakukan serangkaian pengembangan dan perbaikan menyeluruh pada tiga fokus utama:

1. **Integrasi Quick Sign-In Google** pada halaman Shopfront (`/shop`) dalam satu arsitektur database dan server terpadu (Supabase Auth + Express/SQLite + replikasi PostgreSQL).
2. **Perbaikan stabilitas build/deploy & blank page** pada URL dev maupun domain produksi `pavingjoss.ai.studio`.
3. **Penyelesaian kendala `ERR_ADDRESS_UNREACHABLE` ke `supabase.co`** saat pelanggan melakukan login Google, dengan memindahkan alur autentikasi browser ke **Google Identity Services (GIS)** dan memverifikasi kredensial di sisi server.

Seluruh perubahan telah lulus kompilasi, pemeriksaan tipe TypeScript (`0 error`), pemeriksaan integritas bundel aset, dan seluruh rangkaian pengujian otomatis.

---

## Rincian Perubahan

### 1. Quick Sign-In Google pada Shopfront (Satu Database & Server Terpadu)

#### Fitur & Alur Pelanggan
* **Berdampingan dengan OTP**: Tombol **Lanjutkan dengan Google** ditampilkan di atas opsi verifikasi **OTP WhatsApp / Email** pada modal autentikasi pelanggan.
* **Langsung Masuk Tanpa Hambatan**: Pelanggan yang masuk via Google tidak diwajibkan mengisi nomor WhatsApp atau nama perusahaan saat login pertama; keduanya bersifat opsional dan dapat dilengkapi kapan saja melalui modal **Profil Pelanggan** (`CustomerProfileModal`) atau terisi otomatis saat proses **Checkout** (`POST /api/shop/checkout`, bila nomor belum digunakan akun lain).
* **Penggabungan Akun Otomatis (*Auto-Merge*)**: Jika email Google terverifikasi sama dengan akun pelanggan OTP yang sudah terdaftar (`email_normalized`), sistem otomatis menggabungkan akun tersebut dengan tetap mempertahankan nomor WhatsApp, perusahaan, `erp_customer_id`, dan riwayat pesanan.
* **Popup Tanpa Muat Ulang**: Menambahkan rute callback `/shop/auth-callback` (`ShopOAuthCallbackPage`) untuk komunikasi popup menggunakan `window.opener.postMessage`, `BroadcastChannel`, dan fallback `localStorage`, lalu membersihkan sesi lokal browser Supabase (`scope: "local"`) agar tidak bercampur dengan sesi ERP.
* **Penghapusan Opsi Apple Sign-In**: Seluruh UI, enum provider, badge profil, dan logika backend untuk login Apple dihapus sesuai keputusan pengguna. Backend hanya menerima provider `GOOGLE` (selain OTP WhatsApp/Email) dan menolak provider lain dengan `400 UNSUPPORTED_OAUTH_PROVIDER`.

#### Backend, Database & Keamanan
* **Migrasi Skema (`src/db/migrations/14_shop_customer_auth_otp.ts`)**: Menambahkan kolom `supabase_user_id`, `auth_provider` (default `'OTP'`), dan indeks unik parsial `idx_shop_cust_supabase_uid_unique` pada `shop_customers`.
* **Endpoint Baru (`src/routes/shop/customerAuthOrdersRoutes.ts`)**:
  * `POST /api/shop/auth/oauth/exchange` — menukar token OAuth/ID Token menjadi sesi `HttpOnly` cookie terpadu dan mereplikasi data pelanggan ke Supabase (`erp_sync_records`).
  * `PATCH /api/shop/customer-profile` — memperbarui nama lengkap, nomor WhatsApp (tervalidasi unik, konflik mengembalikan `409 PHONE_ALREADY_IN_USE`), dan perusahaan.
* **CORS & CSRF Domain Produksi (`src/middleware/securityHardening.ts`)**: Mengizinkan origin HTTPS `https://pavingjoss.ai.studio` dan `https://www.pavingjoss.ai.studio`.
* **Pembersihan Kredensial**: File JSON `client_secret_418733254791-...json` yang sempat terunggah ke folder statis publik `public/assets/aistudio/` telah dihapus dari workspace agar tidak ikut ter-deploy.

---

### 2. Perbaikan `ERR_ADDRESS_UNREACHABLE` pada `supabase.co` Saat Login Google

#### Masalah
Saat tombol login Google dibuka di browser pada `pavingjoss.ai.studio`, jaringan/ISP pengguna gagal menjangkau URL `https://wxyfgfqaiqrfeofxemgu.supabase.co/auth/v1/authorize?...` sehingga muncul error `ERR_ADDRESS_UNREACHABLE`.

#### Solusi
* **Login Langsung ke Google Identity Services (`CustomerAuthModal.tsx`)**: Pada domain `pavingjoss.ai.studio` dan `www.pavingjoss.ai.studio`, tombol Google dimuat langsung dari `https://accounts.google.com/gsi/client` menggunakan Client ID publik (`googleOAuthClientId` di `src/utils/supabase.ts`).
* **Verifikasi Server-Side ke Supabase (`src/services/shopCustomerAuthService.ts`)**: Browser mengirim **Google ID Token** + `nonce` (pasangan SHA-256) ke server Express (`POST /api/shop/auth/oauth/exchange`), kemudian server memverifikasinya langsung ke Supabase melalui `verifySupabaseGoogleIdToken()` (`supabaseServerClient.auth.signInWithIdToken`). Dengan demikian browser tidak perlu menghubungi domain `*.supabase.co` secara langsung saat autentikasi.
* **Fallback Terjaga**: Pada host selain `pavingjoss.ai.studio` (atau bila skrip GIS gagal dimuat), tombol otomatis kembali ke alur popup Supabase OAuth.
* **Pembaruan CSP (`src/middleware/securityHardening.ts`)**: Menambahkan `https://accounts.google.com` ke direktif `scriptSrc`, `styleSrc`, dan `frameSrc`.
* **Perbaikan Tipe TypeScript**: Menyelaraskan nilai literal `provider: "GOOGLE"` pada pemanggilan `completeBackendOAuthExchange` agar sesuai tipe `OAuthProviderType`.

---

### 3. Stabilisasi Build & Deploy ke `pavingjoss.ai.studio`

#### Masalah
1. Build mengalami timeout (`HTTP 0`) akibat transformasi JSX mode dev (`jsxDEV`) dan ribuan lookup sourcemap Rollup saat lingkungan kontainer menjalankan `NODE_ENV=development`.
2. Skrip `build` sebelumnya membatasi heap Node ke `--max-old-space-size=1536`.
3. Terdapat dua dependensi langsung yang belum dideklarasikan di `package.json` (*phantom dependencies*): `pngjs` (digunakan oleh `src/services/modernQrPngService.ts`) dan `esbuild` (digunakan oleh `vite.config.ts`).
4. Cache disk `node_modules/.cache/vendor-esbuild-v2` bergantung pada `mtimeMs` lockfile dan berisiko error izin akses (`EACCES`) di runner deploy.
5. Direktori hasil build (`dist/` dan `build/`) belum diabaikan di `.gitignore`.

#### Solusi
* **`package.json`**:
  * Menambahkan `"pngjs": "^5.0.0"` pada `dependencies` dan `"esbuild": "^0.25.12"` pada `devDependencies`.
  * Menyederhanakan skrip `build` menjadi `NODE_ENV=production vite build` agar menggunakan batas memori penuh kontainer.
* **`vite.config.ts`**:
  * Memaksa `process.env.NODE_ENV = "production"` dan `jsx: "automatic"`, `jsxDev: false` saat `command === "build"`.
  * Menekan warning Rollup tidak kritis (`THIS_IS_UNDEFINED`, `SOURCEMAP_ERROR`, `MODULE_LEVEL_DIRECTIVE`).
  * Mengubah *vendor prebundling* esbuild menjadi murni di memori (`write: false`, `outdir` virtual di `os.tmpdir()`) tanpa menulis cache ke `node_modules/.cache`.
  * Menambahkan fallback aman (`try/catch` & pengecekan file) untuk pemindaian ekspor `lucide-react`.
  * Mengaktifkan `build.emptyOutDir: true`.
* **`.gitignore`**: Menambahkan `dist/` dan `build/`.

---

### 4. Perbaikan Blank Page pada URL Dev & `pavingjoss.ai.studio`

#### Akar Masalah
Plugin prebundle vendor esbuild sebelumnya memaketkan modul CommonJS React (`react`, `react/jsx-runtime`, `react/jsx-dev-runtime`, `react-dom`, `react-dom/client`) tanpa *named export* ESM (`useState`, `StrictMode`, `jsx`, `jsxs`, `createRoot`, `createPortal`, dll.). Akibatnya, browser langsung mengalami `SyntaxError` saat memuat modul eksternal `/assets/v/react-*.js` sebelum `main.tsx` sempat dijalankan, menghasilkan layar putih kosong.

#### Solusi (`vite.config.ts`)
* Membungkus kelima paket CommonJS React dengan *wrapper* ESM virtual eksplisit (`buildCjsEsmWrapper`) sehingga mengekspor `default` sekaligus seluruh *named export* produksi, dengan tetap mempertahankan **1 instance React bersama** (`19.2.5`).
* Membiarkan `qrcode` dan `papaparse` tetap memakai *browser entry point* masing-masing agar tidak menarik modul Node (`stream`, `zlib`, `util`).
* Menaikkan versi cache Service Worker dari `pavingjoss-v1` ke `pavingjoss-v2` agar browser otomatis membersihkan aset JS lama yang rusak.

---

## Ringkasan File yang Diubah / Ditambahkan

| Area | File | Perubahan Utama |
| :--- | :--- | :--- |
| Database | `src/db/migrations/14_shop_customer_auth_otp.ts` | Kolom `supabase_user_id`, `auth_provider`, dan indeks unik parsial |
| Auth Service | `src/services/shopCustomerAuthService.ts` | OAuth Google terpadu, auto-merge email, update profil, `verifySupabaseGoogleIdToken` (`signInWithIdToken`) |
| Routes | `src/routes/shop/customerAuthOrdersRoutes.ts` | `POST /api/shop/auth/oauth/exchange`, `PATCH /api/shop/customer-profile`, replikasi Supabase |
| Checkout | `src/routes/shop/publicStorefrontRoutes.ts` | Backfill otomatis nomor WhatsApp pelanggan Google saat checkout |
| Keamanan | `src/middleware/securityHardening.ts` | Allowlist domain `pavingjoss.ai.studio` & CSP `https://accounts.google.com` |
| Konfigurasi Klien | `src/utils/supabase.ts` | Konfigurasi PKCE dan ekspor `googleOAuthClientId` |
| Sinkronisasi | `src/services/shopCustomerSyncService.ts` | Menyertakan `supabase_user_id` pada sinkronisasi profil cloud |
| Routing | `src/App.tsx` | Rute publik `/shop/auth-callback` |
| UI Shopfront | `src/features/public/pages/ShopOAuthCallbackPage.tsx` | Halaman callback popup OAuth |
| UI Shopfront | `src/features/public/components/shop/CustomerAuthModal.tsx` | Tombol Google GIS langsung + fallback popup Supabase + hapus opsi Apple |
| UI Shopfront | `src/features/public/components/shop/CustomerProfileModal.tsx` | Modal lengkapi/ubah profil pelanggan |
| UI Shopfront | `src/features/public/components/shop/ShopHeader.tsx` | Badge pelanggan interaktif & petunjuk "Lengkapi WA" |
| UI Shopfront | `src/features/public/pages/StorefrontPage.tsx` | Hidrasi sesi untuk `OTP` & `GOOGLE`, integrasi modal profil |
| Build & Deploy | `vite.config.ts` | Wrapper ESM React, prebundle in-memory, mode produksi ketat, SW `pavingjoss-v2`, `emptyOutDir` |
| Dependensi | `package.json` | Tambah `pngjs` & `esbuild`, bersihkan batas heap skrip `build` |
| Hygiene | `.gitignore` | Abaikan `dist/` dan `build/` |
| Pengujian | `tests/shopCustomerAuthOtp.test.ts` | Penambahan skenario Google OAuth, auto-merge, penolakan provider selain Google, dan GIS `id_token` + `nonce` |
| Keamanan File | `public/assets/aistudio/client_secret_*.json` | Dihapus dari workspace publik |

---

## Hasil Verifikasi & Pengujian

* **`compile_applet`**: Berhasil (`Build succeeded - the applet is compiled`).
* **`lint_applet` (`tsc --noEmit`)**: Lulus dengan `0 error`.
* **`npx tsx --test tests/shopCustomerAuthOtp.test.ts`**: **8/8 lulus** (termasuk skenario baru Google GIS `id_token` + `nonce`).
* **`npm run test:vitest`**: **9/9 file, 36/36 test lulus**.
* **Audit Bundel Produksi**: Build selesai dalam ~12 detik, `0` *missing named import*, `0` *missing default export* pada `/assets/v/`, satu instance React `19.2.5` terverifikasi, dan Service Worker `pavingjoss-v2` aktif.
* **Runtime & Dependensi Native**: `better-sqlite3`, `bcrypt`, dan `pngjs` berhasil dimuat tanpa error; `/api/health` merespons `200 OK`.

---

## Tindak Lanjut yang Disarankan

1. **Rotasi Client Secret Google OAuth**: Karena secret lama sempat terlampir pada file JSON, disarankan membuat secret baru di **Google Auth Platform → Clients**, memperbaruinya di **Supabase Dashboard → Authentication → Providers → Google**, lalu menghapus secret lama.
2. **Status Audience Google OAuth**: Pastikan status aplikasi pada **Google Auth Platform → Audience** sudah diubah ke **In production** (atau daftarkan email penguji pada **Test users** selama tahap uji coba) agar pelanggan umum tidak terkena error `403 access_denied`.
3. **Publish Ulang & Hard Refresh**: Lakukan publish ulang ke `pavingjoss.ai.studio`, lalu tekan `Ctrl+Shift+R` / `Cmd+Shift+R` di browser agar Service Worker memperbarui cache ke `pavingjoss-v2`.
