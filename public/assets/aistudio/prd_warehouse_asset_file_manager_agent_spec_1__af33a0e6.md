# PRD & Agent Execution Spec: Warehouse & Asset File Manager (FHTBS-ERP)

Dokumen ini adalah **spesifikasi eksekusi langsung untuk AI Coding Agent**. Semua narasi konseptual dan komparasi dihilangkan; ikuti seluruh **perintah**, **skema**, **kontrak API**, dan **command verifikasi** di bawah ini secara deterministik.

---

## 1. Aturan Keras Eksekusi (DO & DO NOT)

### WAJIB (DO)
1. **Gunakan skema & service eksisting FHTBS-ERP** (`better-sqlite3` kanonik, Express 5, Zod, `outboxService`, `accountingBridge`, `cacheService`, `logAudit`, `requireRole`/`pbac`).
2. **Terapkan perubahan 100% additive** (hanya `CREATE TABLE`, `ADD COLUMN ... NULL/DEFAULT`, `CREATE INDEX`).
3. **Jalankan setiap mutasi stok/lokasi/aset di dalam `db.transaction()`** dengan urutan wajib:
   `validasi saldo & guardrail` → `update state (warehouse_stock / inventory_labels / item_instances)` → `insert stock_movements` → `outboxService.enqueue(..., "BOTH")` → `cacheService.invalidateNamespace("items")` → `logAudit(...)`.
4. **Pisahkan domain logic dari UI**: seluruh validasi, traversal tree, dan transaksi wajib berada di service layer (`locationService.ts`, `inventoryRepository.ts`), **bukan** di route handler atau komponen React.

### DILARANG (DO NOT)
1. **DILARANG membuat tabel `inventory_items` atau `inventory_movements`**. Master SKU tetap `items`; ledger mutasi tetap `stock_movements`.
2. **DILARANG membuat alur penerimaan/pengeluaran paralel** di luar alur WMS eksisting (`complete-grn` → `qc-inspect` → `intake-grn` → `consume` di `grnInventoryRoutes.ts`).
3. **DILARANG melakukan `DROP TABLE`, `DROP COLUMN`, atau `RENAME COLUMN`** pada tabel eksisting.
4. **DILARANG melakukan hard delete (`DELETE FROM`)** pada `locations`, `items`, `item_instances`, atau `stock_movements`. Gunakan soft-delete (`deleted_at = CURRENT_TIMESTAMP`).
5. **DILARANG menambah dependency npm baru** untuk testing atau tree traversal. Gunakan `node:test` dan `node:assert/strict` bawaan Node.js.
6. **DILARANG mengadopsi visual 3D** atau menyalin kode mentah dari repo eksternal.

---

## 2. Pre-Flight Commands (Jalankan Sebelum Menulis Kode)

Jalankan command berikut di root repo untuk memverifikasi lokasi file baseline dan konvensi aktual sebelum mengubah kode:

```bash
# 1. Verifikasi file baseline backend yang wajib dibaca
ls -la src/repositories/inventoryRepository.ts \
       src/routes/grnInventoryRoutes.ts \
       src/services/outboxService.ts \
       src/services/accountingBridge.ts \
       src/middleware/pbac.ts 2>/dev/null || \
find src -maxdepth 4 -type f \( -name "*inventory*" -o -name "*grn*" -o -name "*outbox*" -o -name "*accounting*" -o -name "*pbac*" \)

# 2. Cek definisi tabel eksisting (items, stock_movements, warehouse_stock, inventory_labels)
grep -rn "CREATE TABLE.*\(items\|stock_movements\|warehouse_stock\|inventory_labels\)" src/

# 3. Cek fungsi transferStock, adjustStock, dan assertGrnEligibleForPutaway
grep -rn "transferStock\|adjustStock\|assertGrnEligibleForPutaway\|assertAccountingPeriodOpen" src/

# 4. Cek script build & typecheck di package.json
cat package.json
```

**Instruksi:** Baca seluruh file yang ditemukan pada langkah 1–3 sebelum menulis migrasi atau service baru. Sesuaikan path impor jika struktur folder repo berbeda dari contoh path di dokumen ini.

---

## 3. Spesifikasi Skema Database (SQLite Kanonik + Firestore)

### 3.1 Migrasi DDL (Additive Only)

Jalankan DDL berikut pada modul inisialisasi/migrasi SQLite eksisting secara idempoten:

```sql
-- 1. Tabel BARU: locations (hierarki direktori gudang/zona/rak/bin)
CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY,                     -- format: LOC-* (via autoCoding atau LOC-MAIN untuk root default)
  parent_id TEXT NULL REFERENCES locations(id),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  location_type TEXT NOT NULL CHECK (
    location_type IN ('warehouse', 'zone', 'rack', 'bin', 'staging', 'quarantine', 'wip', 'incoming')
  ),
  is_active INTEGER NOT NULL DEFAULT 1,
  capacity_notes TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT NULL
);

CREATE INDEX IF NOT EXISTS idx_locations_parent_id ON locations(parent_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_locations_type ON locations(location_type) WHERE deleted_at IS NULL;

-- 2. EXTEND tabel items: tambah tracking_type
ALTER TABLE items ADD COLUMN tracking_type TEXT NOT NULL DEFAULT 'bulk'
  CHECK (tracking_type IN ('bulk', 'lot', 'serialized'));

-- 3. EXTEND tabel stock_movements: tambah lokasi asal/tujuan & reason_code
ALTER TABLE stock_movements ADD COLUMN from_location_id TEXT NULL REFERENCES locations(id);
ALTER TABLE stock_movements ADD COLUMN to_location_id TEXT NULL REFERENCES locations(id);
ALTER TABLE stock_movements ADD COLUMN reason_code TEXT NULL;

CREATE INDEX IF NOT EXISTS idx_stock_movements_from_loc ON stock_movements(from_location_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_to_loc ON stock_movements(to_location_id);

-- 4. EXTEND tabel inventory_labels: tambah location_id untuk mode 'lot'
ALTER TABLE inventory_labels ADD COLUMN location_id TEXT NULL REFERENCES locations(id);
CREATE INDEX IF NOT EXISTS idx_inventory_labels_location_id ON inventory_labels(location_id);

-- 5. Tabel BARU: item_instances (untuk tracking_type = 'serialized', 1 baris = 1 unit)
CREATE TABLE IF NOT EXISTS item_instances (
  id TEXT PRIMARY KEY,                     -- format: AST-*
  item_id TEXT NOT NULL REFERENCES items(id),
  serial_number TEXT NOT NULL,
  asset_code TEXT NULL,
  location_id TEXT NOT NULL REFERENCES locations(id),
  status TEXT NOT NULL DEFAULT 'available' CHECK (
    status IN ('available', 'reserved', 'quarantine', 'in_transit', 'consumed', 'scrapped', 'disposed')
  ),
  reason_code TEXT NULL,
  reference_no TEXT NULL,
  acquired_at TEXT NOT NULL DEFAULT (datetime('now')),
  disposed_at TEXT NULL,
  deleted_at TEXT NULL,
  UNIQUE(item_id, serial_number)
);

CREATE INDEX IF NOT EXISTS idx_item_instances_location ON item_instances(location_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_item_instances_item_status ON item_instances(item_id, status) WHERE deleted_at IS NULL;
```

### 3.2 Aturan Backfill Deterministik (Fase 0)

Jalankan di dalam `db.transaction()`:
1. Ambil seluruh `DISTINCT warehouse_id` dari `warehouse_stock` (pastikan `'MAIN'` selalu ada).
2. Untuk setiap `warehouse_id` (misal `'MAIN'`):
   - Insert ke `locations` jika belum ada:
     `id = warehouse_id`, `parent_id = NULL`, `code = UPPER(warehouse_id)`, `name = warehouse_id`, `location_type = 'warehouse'`.
   - **Catatan kompatibilitas:** Node hasil backfill memakai `id = warehouse_id` agar query lama `warehouse_stock` yang memakai `'MAIN'` tetap 100% kompatibel. Node baru yang dibuat lewat API memakai format `LOC-*`.
3. Jangan ubah baris ledger `stock_movements` historis yang sudah final; biarkan `from_location_id` / `to_location_id` bernilai `NULL` untuk data pra-migrasi.

### 3.3 Sinkronisasi Firestore

- Tambahkan definisi koleksi `/locations/{id}` dan `/item_instances/{id}` ke `firebase-blueprint.json`.
- Tambahkan rule akses ke `firestore.rules` mengikuti pola koleksi inventaris eksisting.
- Setiap mutasi `locations` dan `item_instances` wajib memanggil `outboxService.enqueue(db, TABLE, id, OP, payload, "BOTH")` di dalam `db.transaction()`.

---

## 4. Kontrak Service & Domain Logic

### 4.1 `locationService.ts` (Baru)

Implementasikan fungsi berikut (semua operasi tulis dalam `db.transaction()` + `outboxService` + `logAudit`):

1. `getLocationTree()`:
   - Ambil semua baris `locations` dengan `deleted_at IS NULL`.
   - Hitung agregasi stok per node dari `warehouse_stock` (untuk `bulk`), `inventory_labels` (untuk `lot`), dan `item_instances` (untuk `serialized`, status aktif).
   - Bangun struktur tree di memory berdasarkan `parent_id`.
2. `createLocation({ parent_id, code, name, location_type, capacity_notes, actor })`:
   - Validasi `parent_id` ada dan `deleted_at IS NULL` (jika tidak null).
   - Generate `id` dengan prefix `LOC-` (ikuti pola `autoCoding.ts` atau UUID pendek).
   - Simpan → `outboxService.enqueue` → `logAudit(actor, "CREATE", "locations", id, ...)`.
3. `updateLocation(id, { name, parent_id, is_active, capacity_notes, actor })`:
   - **Cek Circular Reference (WAJIB):** Jika `parent_id` diubah, lakukan traversal ke atas dari `parent_id` menuju root (`WHILE curr IS NOT NULL`). Jika bertemu `curr === id`, tolak dengan error `400 CIRCULAR_LOCATION_REFERENCE`.
   - Simpan → `outboxService.enqueue` → `logAudit`.
4. `softDeleteLocation(id, actor)`:
   - **Guardrail Kosong (WAJIB):** Tolak dengan `409 LOCATION_NOT_EMPTY` jika:
     - Ada child di `locations` dengan `parent_id = id AND deleted_at IS NULL`; ATAU
     - Ada baris `warehouse_stock` dengan `warehouse_id = id AND quantity > 0`; ATAU
     - Ada baris `inventory_labels` dengan `location_id = id AND current_qty > 0`; ATAU
     - Ada baris `item_instances` dengan `location_id = id AND deleted_at IS NULL AND status NOT IN ('consumed', 'scrapped', 'disposed')`.
   - Set `deleted_at = datetime('now')` → `outboxService.enqueue` → `logAudit`.

### 4.2 Perluasan `InventoryService.transferStock()` (`inventoryRepository.ts`)

Perluas signature agar menerima `{ item_id, from_location_id, to_location_id, qty, serial_or_lot_id?, reference_no, reason_code?, actor }`:

1. **Validasi Dasar:**
   - Tolak jika `from_location_id === to_location_id` (`400 SAME_LOCATION`).
   - Tolak jika salah satu lokasi tidak ditemukan atau `deleted_at IS NOT NULL` (`404 LOCATION_NOT_FOUND`).
   - Tolak jika `qty <= 0` (`400 INVALID_QTY`).
2. **Validasi WMS / Karantina (WAJIB):**
   - Jika `from_location.location_type === 'quarantine'`, cek role `actor`: hanya role `QA_QC`, `FC`, atau `ADMIN` yang diizinkan (tolak `403 QUARANTINE_RELEASE_FORBIDDEN` untuk role `WAREHOUSE`).
   - Jika `from_location.location_type === 'incoming'` dan terkait GRN, panggil `assertGrnEligibleForPutaway` (`iqc_verified = 1`).
3. **Eksekusi Berdasarkan `items.tracking_type`:**
   - `'bulk'`: kurangi `warehouse_stock` di `from_location_id` (tolak `409 INSUFFICIENT_STOCK` jika saldo < `qty`), tambah/upsert di `to_location_id`.
   - `'lot'`: validasi `inventory_labels.current_qty >= qty` di `from_location_id`; jika pindah penuh update `location_id = to_location_id`, jika parsial kurangi `current_qty` label asal dan buat label turunan di `to_location_id`.
   - `'serialized'`: paksa `qty = 1`; validasi `item_instances.location_id === from_location_id` dan `status === 'available'`; update `location_id = to_location_id`.
4. **Ledger, Outbox, Cache, Audit:**
   - Insert `stock_movements` (`type = 'TRANSFER'`, `from_location_id`, `to_location_id`, `qty`, `reference_id = reference_no`, `reason_code`, `recorded_by = actor.id`).
   - `outboxService.enqueue(..., "BOTH")`, `cacheService.invalidateNamespace("items")`, `logAudit(...)`.

### 4.3 Alur `SCRAP` / `DISPOSE` (Pengganti Hard Delete)

Tambahkan fungsi `disposeStock({ item_id, location_id, qty, instance_id?, movement_type: 'SCRAP' | 'DISPOSE', reason_code, reference_no, actor })`:
1. Wajib `reason_code` tidak kosong (`400 REASON_REQUIRED`).
2. Panggil `assertAccountingPeriodOpen(db, new Date())`.
3. Validasi & kurangi saldo (`warehouse_stock` / `inventory_labels`) atau ubah `item_instances.status` menjadi `'scrapped'` / `'disposed'` dan isi `disposed_at = datetime('now')`.
4. Insert `stock_movements` dengan `type = movement_type`, `from_location_id = location_id`, `to_location_id = NULL`, `reason_code`, `reference_id = reference_no`.
5. Posting jurnal akuntansi via `postJournalEntry` (`accountingBridge.ts`): kredit akun persediaan (`1103`/`1104`), debit beban scrap (`5101`) mengikuti pola `adjustStock()`.
6. `outboxService.enqueue(..., "BOTH")`, `cacheService.invalidateNamespace("items")`, `logAudit(...)`.
7. **Larangan delete item ber-riwayat:** Pada endpoint delete master `items`, cek `SELECT 1 FROM stock_movements WHERE item_id = ? LIMIT 1`; jika ada, tolak hard delete dan hanya izinkan soft-delete (`items.deleted_at`) saat saldo = 0.

---

## 5. Kontrak API Endpoint (`src/routes/warehouse/locations.ts`)

Pasang router pada prefix `/api/warehouse/locations` dengan validasi Zod dan `requireRole` / `pbac`:

| Method & Path | Role Diizinkan | Deskripsi & Payload Wajib |
| :--- | :--- | :--- |
| `GET /api/warehouse/locations/tree` | `WAREHOUSE`, `QA_QC`, `FC`, `ADMIN` | Mengembalikan hierarki `locations` + ringkasan jumlah item per node. |
| `GET /api/warehouse/locations/:id/contents` | `WAREHOUSE`, `QA_QC`, `FC`, `ADMIN` | Query `?search=&status=&tracking_type=&page=&limit=`. Mengembalikan daftar item/lot/instance pada lokasi `:id` beserta status turunan. |
| `POST /api/warehouse/locations` | `WAREHOUSE`, `FC`, `ADMIN` | Body Zod: `{ parent_id?, code, name, location_type, capacity_notes? }`. Return `201`. |
| `PATCH /api/warehouse/locations/:id` | `WAREHOUSE`, `FC`, `ADMIN` | Body Zod: `{ name?, parent_id?, is_active?, capacity_notes? }`. Return `400` jika circular reference. |
| `DELETE /api/warehouse/locations/:id` | `FC`, `ADMIN` | Soft-delete lokasi. Return `409` jika tidak kosong. |
| `POST /api/warehouse/locations/transfer` | `WAREHOUSE`, `QA_QC`, `FC`, `ADMIN` | Body Zod: `{ item_id, from_location_id, to_location_id, qty, serial_or_lot_id?, reference_no, reason_code? }`. Return `403` jika keluar dari `quarantine` oleh `WAREHOUSE`. |
| `POST /api/warehouse/locations/dispose` | `QA_QC`, `FC`, `ADMIN` | Body Zod: `{ item_id, location_id, qty, instance_id?, movement_type: 'SCRAP' \| 'DISPOSE', reason_code, reference_no }`. |

---

## 6. Spesifikasi UI (`src/components/erp/warehouse/FileManagerPage.tsx`)

1. **Nol Logika Bisnis di Komponen:** Komponen hanya memanggil API §5 dan merender state.
2. **Layout 3-Panel:**
   - **Left Pane:** Folder tree `locations` (expand/collapse, badge jumlah item, badge warna khusus untuk `quarantine` & `wip`).
   - **Top Bar:** Breadcrumb lokasi aktif, input search instan (`name`, `item_code`, `serial_number`, `batch_lot_number`), filter status, tombol `+ Folder`, `Move`, `Scrap/Dispose`.
   - **Main Pane + Detail Drawer:** Daftar/grid item di lokasi aktif (kolom: Kode, Nama, `tracking_type`, Qty/UOM, Status Turunan) + Drawer kanan menampilkan riwayat `stock_movements` item terpilih.
3. **Mapping Status Turunan (Read-Only):**
   - `Quarantine`: dari GRN `PENDING_QC` / lokasi bertipe `quarantine` / `item_instances.status = 'quarantine'`.
   - `Reserved`: dari `inventory_reservations` / `item_instances.status = 'reserved'`.
   - `Available`: dari `free_stock > 0` / `item_instances.status = 'available'`.
   - `Consumed` / `Scrapped` / `Disposed`: dari `item_instances.status` atau ledger akhir.
4. **Aksi Move & Dispose:** Drag-and-drop atau tombol `Move To...` wajib membuka **Drawer Konfirmasi** (tujuan, qty, `reference_no`, `reason_code`) sebelum memanggil API.

---

## 7. Rencana Eksekusi Bertahap & Command Verifikasi

Kerjakan secara berurutan. **Jangan lanjut ke fase berikutnya sebelum command verifikasi fase aktif lulus.**

### Fase 0: Skema & Backfill
- **Tugas:** Tambah DDL (§3.1), script backfill (§3.2), dan update `firebase-blueprint.json` + `firestore.rules` (§3.3).
- **Verifikasi:**
  ```bash
  npx tsc --noEmit
  node -e "import('better-sqlite3').then(({default:DB})=>{ const db=new DB('erp.db'); console.log(db.prepare(\"SELECT id,code,location_type FROM locations\").all()); })"
  ```

### Fase 1: Service `locationService.ts` + Perluasan `transferStock()` + Route API
- **Tugas:** Implementasikan §4.1, §4.2, dan §5 (tanpa UI).
- **Verifikasi:**
  ```bash
  npx tsc --noEmit
  node --test tests/warehouse/locations.test.ts
  ```

### Fase 2: Integrasi Writer `stock_movements` Eksisting
- **Tugas:** Pastikan semua writer `stock_movements` di `grnInventoryRoutes.ts` (`intake-grn`, `consume`) dan `inventoryRepository.ts` (`adjustStock`) mengisi `from_location_id` / `to_location_id`.
- **Verifikasi:**
  ```bash
  npx tsc --noEmit
  node --test tests/warehouse/ledgerLocations.test.ts
  ```

### Fase 3: Serialized Asset (`item_instances`) & Alur `SCRAP`/`DISPOSE`
- **Tugas:** Implementasikan dukungan `tracking_type = 'serialized'` dan `disposeStock()` (§4.3) beserta jurnal akuntansi.
- **Verifikasi:**
  ```bash
  npx tsc --noEmit
  node --test tests/warehouse/disposeAndSerialized.test.ts
  ```

### Fase 4: UI `FileManagerPage.tsx`
- **Tugas:** Bangun `src/components/erp/warehouse/FileManagerPage.tsx` (§6) dan hubungkan ke route/menu ERP.
- **Verifikasi:**
  ```bash
  npx tsc --noEmit
  npm run build
  ```

---

## 8. Daftar Unit & Integration Test Wajib (`node:test`)

Buat test suite di `tests/warehouse/` menggunakan `node:test` dan `node:assert/strict` dengan SQLite in-memory (`:memory:`):

1. `createLocation` berhasil membuat hierarki 4 level (`warehouse > zone > rack > bin`).
2. `updateLocation` **menolak** pemindahan parent yang membentuk siklus (`400 CIRCULAR_LOCATION_REFERENCE`).
3. `softDeleteLocation` **menolak** penghapusan lokasi yang masih memiliki child aktif atau stok > 0 (`409 LOCATION_NOT_EMPTY`), dan **berhasil** jika kosong.
4. `transferStock` memindahkan qty parsial (`bulk`) dan mencatat 1 baris `stock_movements` tipe `TRANSFER` dengan `from_location_id` dan `to_location_id` terisi.
5. `transferStock` **menolak** `qty > saldo` (`409 INSUFFICIENT_STOCK`) dan **menolak** `from_location_id === to_location_id` (`400 SAME_LOCATION`).
6. `transferStock` **menolak** pemindahan keluar dari lokasi `quarantine` jika actor ber-role `WAREHOUSE` (`403`), dan **mengizinkan** jika `QA_QC`.
7. `disposeStock` mewajibkan `reason_code`, mengubah status `item_instances` menjadi `'scrapped'`/`'disposed'`, mencatat `stock_movements`, dan memanggil `postJournalEntry`.
8. Hard delete `items` yang memiliki riwayat `stock_movements` ditolak.

**Command menjalankan seluruh test:**
```bash
node --test tests/warehouse/*.test.ts
```
