# FHTBS-ERP | Audit WOT, Delivery Manifest, Accounts Receivable dan Payroll

**Laporan lanjutan untuk PPIC, Production, QC, Warehouse, Sales, Finance, HRIS dan Engineering**  
16 Desember 2026 · Asia/Jakarta · [Snapshot GitHub f249f9c](https://github.com/eghyal/FHTBS-ERP/tree/f249f9cbbcae470ab20a16791bc48891301d47aa) · Audit kode dan pengujian terisolasi

> **Keputusan rilis yang disarankan — tahan penerbitan otomatis dokumen parsial dari procurement dan pemindahan jadwal lembur langsung ke payroll.** Fondasi WOT sudah berkembang. Pengujian menemukan jalur yang menghasilkan dokumen tanpa bukti fisik serta perhitungan ganda. Batasi sementara proses terkait pada pemeriksaan manual yang terdokumentasi, dengan tetap membayar hak pekerja yang telah terverifikasi.

[Hasil audit](#1-ringkasan-keputusan) · [Delivery dan AR](#4-delivery-manifest-dan-ar-yang-ada-sekarang) · [Perintah lembur](#5-dari-production-plan-menjadi-overtime-work-order) · [Payroll](#6-payroll-hris-yang-dihitung-erp) · [Matriks 58 kasus](#lampiran-a-matriks-penelusuran-58-skenario-laporan-awal)

## 1. Ringkasan keputusan

**Apakah seluruh isi laporan 15 Desember sudah diterapkan sempurna? Belum.** Pembentukan WOT sisa, perhitungan kebutuhan lintas periode, transaksi terminal, gerbang mulai kerja dan orkestrasi V2 sudah tersedia. Namun jalur alternatif masih dapat menghasilkan hasil berbeda. Contoh terpenting keluar dari uji menggunakan database kosong dan data sintetis berikut.

| Prioritas | Temuan yang direproduksi | Dampak dan tindakan pertama |
|---|---|---|
| P0 · Pengiriman | Proyek 25 unit, **0 WOT**, satu wave target 10. Handler procurement membuat FGR 10 unit berstatus `APPROVED` dan DN `DELIVERED`. Jumlah mutasi stok dan tanda terima tetap 0. | Ubah aksi menjadi permintaan pengiriman. Wajib ada WOT selesai, pelepasan QC, penerimaan FG dan serah terima fisik. |
| P0 · Piutang | Pada contoh yang sama, tanpa quotation dan tanpa pelanggan yang terikat, terbentuk invoice **Rp16.095.000** atas pelanggan contoh yang tidak terkait. | Tolak pelanggan atau harga yang tak terpetakan. Hitung dari baris kontrak dan kuantitas yang memenuhi syarat. |
| P0 · Produksi | Satu output 10 unit dengan dua penerus mencatat transfer 10 ke masing-masing penerus. | Untuk cabang yang sama-sama mengonsumsi barang, kurangi satu saldo sumber. Bedakan dependensi kontrol dari perpindahan fisik. |
| P0 · Lembur | `shift-boost` mengembalikan sukses dan mengubah shift 8 menjadi 10 jam. Tidak ada baris jadwal lembur yang tersimpan. | Hentikan perubahan jam dasar proyek melalui aksi ini. Bentuk permintaan bertanggal dan komit secara utuh. |
| P0 · Payroll | Dua jam terjadwal dan dua jam absensi `PENDING` untuk sesi yang sama menjadi empat jam senilai Rp225.000. Pada tarif contoh, dua jam setelah tervalidasi bernilai **Rp105.000**. | Pisahkan proyeksi biaya, perintah, persetujuan pekerja dan realisasi yang dibayarkan. |
| P0 · Pelunasan | Invoice Rp10 juta setelah alokasi DP Rp2 juta memiliki tagihan Rp8 juta. Potongan logika pembayaran masih menghasilkan `PARTIAL` dengan sisa Rp2 juta setelah pembayaran Rp8 juta. | Pakai saldo dokumen yang dibukukan pada penerbitan, pembayaran, aging dan reminder. |
| P1 · Stabilitas | Menambah jadwal lembur yang disetujui tidak mengubah hash input planning pada fixture. Commit jadwal baru dapat membatalkan reservasi `FROZEN`. | Tambah versi kalender dan komitmen tenaga kerja. Blok perubahan pada interval terkunci sebelum menulis versi baru. |

P0 berarti risiko langsung pada kuantitas, hak pekerja, pembukuan atau bukti transaksi. P1 berarti risiko jadwal dan keputusan operasional. Semua nilai di atas berasal dari pengujian terisolasi. Tidak ada estimasi kerugian perusahaan maupun klaim bahwa transaksi tersebut terjadi di produksi.

Dari **58 skenario laporan lama**, 14 sesuai pada lingkup uji, 21 terbukti sebagian, 9 menunjukkan celah dan 14 masih terbuka. Hasil ini mengukur cakupan bukti per skenario. Persentase implementasi sistem tidak dapat disimpulkan dari angka tersebut.

### Rekomendasi untuk tiga permintaan

1. **WOT** menjadi satuan penelusuran dari operasi terakhir sampai pelanggan. Tetapkan satu gerbang perintah yang digunakan seluruh antarmuka. Audit lama diuraikan dalam `T00–T10` pada bab 3 dan 58 kasus per ID pada Lampiran A.
2. **Delivery Manifest dan AR** dapat berjalan segera setelah satu WOT utuh siap kirim dan kontrak mengizinkan pengiriman bertahap. Pemicu tagihan bawaan yang diusulkan ialah penerimaan pelanggan yang dapat dibuktikan. Klausul kontrak menentukan pengecualian. Proyek tetap terbuka selama kewajiban lain belum selesai.
3. **Overtime Work Order (OWO)** merupakan nama Inggris surat perintah lembur. PPIC membuat usulan untuk Senin–Minggu berikutnya atau 1–3 hari untuk kebutuhan mendesak. HRIS mengelola persetujuan, kalender, aktual, gaji dan koreksi. ERP mengunci komitmen yang telah dikonfirmasi.

## 2. Metode dan kekuatan bukti

Laporan pembanding ialah [FHTBS-ERP_Deep_Dive_PPIC_Production_Warehouse.md](https://chatgpt.com/library?file_id=libfile_14fa10102dcc8191b4f042c98220b1ec&account_id=da56d5ef-a84b-4938-b234-988fd2bf0e27), dibaca seluruhnya hingga baris 1.107. Audit baru memakai arsip branch `main` dengan SHA commit `f249f9cbbcae470ab20a16791bc48891301d47aa` yang tercantum pada arsip GitHub. SHA-256 arsip `0e96748eb02407f2d6e835bbc1b7ea7d2fcc0600dbd544356671c94f1702d192`. Tautan kode di laporan mengarah ke commit tersebut. Versi yang terpasang pada server perusahaan belum diketahui.

| Kelas bukti | Yang dikerjakan | Arti hasil |
|---|---|---|
| Baca kode | Menelusuri UI, registrasi route, handler, service, migrasi dan pengujian di snapshot. | Menunjukkan jalur yang tersedia, belum membuktikan frekuensi pemakaian. |
| Uji fungsi asli | Node.js 24.24.0 menjalankan enam kasus domain pertama secara terpisah dan fungsi hitung HRIS. | Enam kasus lulus. Pemanggilan tambahan menemukan masalah yang belum tercakup. |
| Uji dengan adaptor | Paket `better-sqlite3` tidak tersedia. Pada salinan kerja terpisah dipakai `node:sqlite` di memori, adaptor transaksi termasuk savepoint, migrasi repo, penanda impor tipe, dan pengganti integrasi audit serta outbox. | Awalnya 11 dari 12 lulus. Sesudah inisialisasi skema procurement, **12 dari 12 lulus dengan adaptor**. Hasil ini belum menyatakan suite asli pada dependensi produksi lulus. |
| Reproduksi khusus | Menjalankan potongan handler asli pada fixture lokal, kueri payroll, kalkulator, dan variasi tes percabangan. Respons HTTP dan efek integrasi disimulasikan. | Membuktikan perilaku logika inti pada input tersebut. Tidak menguji otorisasi HTTP, konkurensi riil, replikasi, pengiriman notifikasi atau bank. |
| Desain | Kebijakan bisnis, model data, jadwal, template, kontrak API dan uji penerimaan yang diberi label usulan. | Belum diterapkan pada repo atau database perusahaan. |

**Catatan dependensi skema.** Tes 11 berhenti di [productionSchedulerV2.ts L345–356](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/production/productionSchedulerV2.ts#L345-L356) dengan pesan `no such column: i.moq` setelah `runAllMigrations` saja. Kolom tersebut dan beberapa parameter pemasok ditambahkan oleh [procurementPlanEngineService.ts L297–305](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/procurementPlanEngineService.ts#L297-L305). Registrasi route memang memanggil inisialisasi ini di [procurementPlanRoutes.ts L26–29](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/purchasing/procurementPlanRoutes.ts#L26-L29). Menjalankan `ensureProcurementPlanSchema()` lebih dulu membuat pengujian lolos. Pindahkan DDL ke migrasi supaya scheduler bisa dipanggil dari worker, CLI dan tes tanpa urutan registrasi HTTP tertentu. Ini temuan ketergantungan inisialisasi, bukan bukti bahwa semua server gagal berjalan.

Tidak dilakukan build frontend penuh, UAT perangkat gudang, verifikasi saldo buku besar, simulasi serentak dua penulis asli, ataupun evaluasi perjanjian kerja dan kontrak pelanggan perusahaan. Tidak ada pengubahan source utama, posting transaksi, pengiriman surat atau pembayaran.

## 3. Verifikasi laporan sebelumnya

### 3.1 Cakupan sebelas paket pekerjaan

“Sebagian” berarti ada implementasi sekaligus syarat yang masih terbuka. “Belum terbukti” dipakai untuk kegiatan yang memerlukan bukti operasi di luar snapshot. Setiap baris mencantumkan syarat penutupan.

| ID | Putusan | Bukti yang ditemukan | Syarat untuk menutup temuan |
|---|---|---|---|
| T00 · Baseline | Sebagian | SHA arsip, jalur utama dan [manufacturingDeepDive.test.ts L97–289](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/tests/manufacturingDeepDive.test.ts#L97-L289) teridentifikasi. | Cocokkan SHA deploy, versi skema, penulis DB utama dan bukti CI. Jalankan suite dengan driver asli. |
| T01 · Identitas, kuantitas dan DAG | Sebagian | [wot.ts L28–68](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/domain/manufacturing/wot.ts#L28-L68) membentuk sisa 5 untuk Q=25, L=10. Uji pengelompokan memberikan 2/1/1/1. | Fungsi menerima lot 2,5 PCS dan menghasilkan dua lot pecahan. Tolak pecahan pada UOM diskret sebelum konversi di setiap pintu masuk. |
| T02 · Ledger material | Sebagian | Migrasi [13_manufacturing_integrity_v2.ts L1–100](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/db/migrations/13_manufacturing_integrity_v2.ts#L1-L100) dan [materialIssueService.ts L326–371](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/warehouse/materialIssueService.ts#L326-L371) memasangkan perpindahan stok dengan event fisik. | Uji rekonstruksi saldo per proyek, lot, lokasi, retur sebagian, suplai manual dan rekonsiliasi GL. |
| T03 · Terminal proyek | Sebagian | [WarehousePage.tsx L660–703](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/pages/erp/inventory/WarehousePage.tsx#L660-L703) memakai perintah proyek. [grnInventoryRoutes.ts L783–809](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/purchasing/grnInventoryRoutes.ts#L783-L809) dan [cuttingRoutes.ts L1719–1778](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/cuttingRoutes.ts#L1719-L1778) mengarah ke service yang sama. | ID terminal bawaan pada jalur alternatif perlu bukti operator dan lokasi yang sah. Uji client lama, pemindaian ulang dan dua terminal bersamaan. |
| T04 · Readiness dan NDP | Sebagian | [materialReadinessService.ts L159–240](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/production/materialReadinessService.ts#L159-L240) menyaring kategori kekurangan material dan item. | Saldo fisik positif sudah dapat menyelesaikan NDP. Gunakan saldo bebas terhadap kekurangan WOT yang tepat. Jika item tak terpetakan, tahan untuk verifikasi. |
| T05 · WIP, QC, transfer | Sebagian, P0 | [wipTransferService.ts L1187–1264](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/production/wipTransferService.ts#L1187-L1264) memeriksa QC serta transfer per tujuan. Tes 9 dan 12 lulus dengan adaptor. | Uji tambahan menunjukkan dua transfer 10 dari satu sumber 10. Kunci saldo sumber lintas tujuan dan simpan jenis penggunaan per cabang. |
| T06 · Gerbang mulai | Sebagian, P0 | [executionService.ts L430–577](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/production/executionService.ts#L430-L577) melakukan pemeriksaan dan klaim. Jalur scan memanggilnya di [assemblyRoutes.ts L1686–1738](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/assemblyRoutes.ts#L1686-L1738). | Jalur otomatis [assemblyRoutes.ts L1954–2018](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/assemblyRoutes.ts#L1954-L2018) masih memakai total tanpa WOT, juga ada fallback dari progres. Jalur status [bopRoutes.ts L934–1045](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/bopRoutes.ts#L934-L1045) memiliki pengecualian kesiapan gudang. Wajib konsisten per eksekusi. |
| T07 · Scheduler V2 | Sebagian | [productionSchedulerV2.ts L588–725](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/production/productionSchedulerV2.ts#L588-L725) menjadwalkan mesin, WOT, bahan dan pendahulu. Ada iterasi serta penyimpanan kebutuhan. | Hilangkan asumsi waktu untuk publikasi tanpa data, verifikasi antrean QC, waktu perpindahan dan slot kru konkret. Uji benturan dua proyek. |
| T08 · Procurement V2 | Sebagian | [procurementCalculator.ts L938–1058](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/utils/procurementCalculator.ts#L938-L1058) memasukkan lead time, biaya dan MOQ. [procurementPlanEngineService.ts L3113–3174](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/procurementPlanEngineService.ts#L3113-L3174) membagi grup. [procurementPlanEngineService.ts L3440–3479](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/procurementPlanEngineService.ts#L3440-L3479) membaca tanggal operasi. | Masih ada tambahan sehari untuk supporting, fallback cadence dan tanggal tanpa jam. Pastikan setiap komponen tiba sebelum pemakaian, termasuk kebutuhan dalam shift yang sama. |
| T09 · Versi dan penguncian | Sebagian, P0 | [procurementPlanMutationRoutes.ts L139–158](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/purchasing/procurementPlanMutationRoutes.ts#L139-L158) dan [planningRoutes.ts L1116–1145](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/planningRoutes.ts#L1116-L1145) memeriksa hash jika diberikan. [productionSchedulerV2.ts L973–985](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/production/productionSchedulerV2.ts#L973-L985) membatalkan reservasi lama termasuk `FROZEN`. | Wajibkan versi saat commit. Cakup kapasitas, kalender, NDP dan OWO. Lindungi interval yang tidak boleh digeser, PO mengikat serta WOT berjalan. |
| T10 · Pilot dan rekonsiliasi | Belum terbukti | [legacyReconciliationService.ts L17–58](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/production/legacyReconciliationService.ts#L17-L58) dan [manufacturingDeepDive.test.ts L650–707](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/tests/manufacturingDeepDive.test.ts#L650-L707) memuat klasifikasi bukti lama. | Diperlukan hasil rekonsiliasi, log pilot, penerimaan pengguna per peran, simulasi pemulihan dan bukti tidak ada selisih. |

### 3.2 Perbaikan yang harus mendahului perluasan

**Status WOT.** [qcRoutes.ts L1090–1123](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/qcRoutes.ts#L1090-L1123) memperlihatkan handler perubahan status yang menuliskan status permintaan ke tiket setelah pemeriksaan peran dan keberadaan WOT. Jangan menjadikan label selesai pada tiket sebagai satu-satunya syarat pengiriman. Turunkan kelayakan dari transaksi eksekusi terakhir, kuantitas lolos QC, rilis FG dan alokasi fisik yang masih tersedia.

**WOT dan aliran cabang.** [quantity.ts L62–93](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/domain/manufacturing/quantity.ts#L62-L93) mengenali satuan diskret, sementara konversi kuantitas tetap memungkinkan pecahan. Validasi `isDiscreteUom(uom) → isInteger(qty)` di API, importer dan domain. Pada percabangan, pisahkan sifat fisik `CONSUMPTIVE` atau `CONTROL_ONLY` dari lokasi `INTRA_STATION` atau `INTER_STATION`. Dua operasi boleh merujuk bukti inspeksi yang sama. Dua penerima komponen fisik harus berbagi batas kuantitas. Jika proses menghasilkan produk ikutan, gunakan keluaran terpisah per SKU dan rasio yang disetujui.

```text
free_output(source, item, lot) =
  approved_good − Σ net_physical_transfers_to_all_destinations − other_dispositions

free_input(destination, batch) =
  valid_arrivals − outstanding_claims − consumed − net_returns
```

Kunci saldo sumber sebelum menulis semua transfer. Periksa seluruh cabang dalam satu transaksi. Contoh output 10 dengan permintaan 10 dan 10 harus ditolak atau menunggu alokasi eksplisit. Bila resep mengizinkan pembagian 6 dan 4, totalnya tepat 10. Pada mode satu WOT penuh per cabang, permintaan 6/4 tidak boleh mengakali batas proses.

**NDP dan input material.** Contoh kebutuhan 20, fisik 18 dan 12 telah diklaim. Saldo bebas hanya 6. Jika semua klaim milik eksekusi lain, kekurangan WOT ini 14. NDP tetap aktif. Setelah pasokan lengkap, hitung ulang kondisi tanpa memulai proses yang sedang ditahan QC atau operator. Pastikan satu item yang muncul di dua baris BOM tidak dipenuhi dua kali dari kuantitas yang sama.

**Perencanaan.** Scheduler dapat membuat operasi sintetis ketika data tidak tersedia di [productionSchedulerV2.ts L306–327](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/production/productionSchedulerV2.ts#L306-L327). Nilai setup dan teardown nol dapat diganti default melalui operator `||`, pendahulu yang tidak ditemukan di peta waktu dilewati, dan waktu tunggu material dibaca menurut item di [productionSchedulerV2.ts L644–679](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/production/productionSchedulerV2.ts#L644-L679). Izinkan asumsi seperti ini hanya untuk simulasi kasar yang diberi label. Untuk commit, minta DAG valid, waktu engineering yang jelas termasuk nol sah, proyeksi pasokan per kebutuhan, dan status konvergen. Di [productionSchedulerV2.ts L944–957](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/production/productionSchedulerV2.ts#L944-L957) persist dipicu oleh mode. Tambahkan pengaman eksplisit terhadap hasil yang tidak konvergen.

**Versi.** Hash [productionSchedulerV2.ts L128–188](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/production/productionSchedulerV2.ts#L128-L188) mencakup proyek, BOM, BOP, edge dan PO terpilih. Masukkan versi ketersediaan stok, supplier lead time, kalender aktif, reservasi lintas proyek, downtime, OWO dan kebijakan. Simpan versi usulan terpisah dari versi aktif. Jangan menyamakan pembaruan ramalan dengan izin mengganti komitmen.

## 4. Delivery Manifest dan AR yang ada sekarang

ERP sudah mempunyai pengiriman parsial, penerbitan per DO dan konsolidasi beberapa DO. Masalah utamanya adalah dua jalur yang memberi arti berbeda pada status diterima, harga dan sumber kuantitas. FGR adalah catatan penerimaan barang jadi, DN atau DO adalah surat jalan atau perintah kirim sesuai menu, POD adalah bukti penerimaan pelanggan, CI adalah invoice komersial, dan AR adalah piutang pelanggan.

| Tahap | Bukti implementasi saat ini | Konsekuensi yang perlu ditangani |
|---|---|---|
| Final QC dan FGR | [qcRoutes.ts L426–472](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/qcRoutes.ts#L426-L472) memeriksa kepemilikan WOT dan referensi FGR lama. Kuantitas masukan dapat mengalahkan jumlah WOT. [qcRoutes.ts L835–851](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/qcRoutes.ts#L835-L851) mengubah WOT terpilih menjadi selesai dan dapat mengisi `good_units` dari target. Ada pemeriksaan FAI, NCR dan SCM di [qcRoutes.ts L490–612](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/qcRoutes.ts#L490-L612). | Sebelum FGR, buktikan keluaran operasi terakhir dan hasil QC per WOT. FGR tidak boleh mengisi kekurangan unit baik. |
| Panel PPIC | [PartialDeliveryValueChainPanel.tsx L145–248](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/components/erp/procurement/PartialDeliveryValueChainPanel.tsx#L145-L248) memanggil tiga aksi. [procurementPlanMutationRoutes.ts L1516–1598](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/purchasing/procurementPlanMutationRoutes.ts#L1516-L1598) dapat menerbitkan FGR dari jumlah masukan atau target wave. | Ubah menjadi tampilan kemajuan dan permintaan lintas fungsi. QC serta Warehouse menerbitkan bukti masing-masing. |
| DO dari procurement | [procurementPlanMutationRoutes.ts L1664–1779](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/purchasing/procurementPlanMutationRoutes.ts#L1664-L1779) dapat memilih pelanggan pertama, membuat item, membuat FGR bila kosong dan menulis DN sebagai `DELIVERED`. | Ini menjelaskan hasil fixture tanpa WOT. Wajibkan pemetaan pelanggan, baris kontrak, reservasi dan konfirmasi Warehouse. |
| Manifest Sales | [deliveriesRoutes.ts L73–128](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/sales/deliveriesRoutes.ts#L73-L128) mengizinkan parsial ketika proyek belum selesai. [deliveriesRoutes.ts L146–199](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/sales/deliveriesRoutes.ts#L146-L199) melihat FGR terakhir dan total proyek. Pembatas FGR berlaku bila jumlahnya positif. | Sisa proyek tidak menunjukkan barang mana sudah siap. Tampilkan dan pilih WOT, SKU serta lot FGR tertentu. Hitung ulang saat revisi dan pengiriman. |
| Dispatch dan POD | [deliveriesRoutes.ts L679–795](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/sales/deliveriesRoutes.ts#L679-L795) menuntut otorisasi dan memutasi stok. [deliveriesRoutes.ts L852–882](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/sales/deliveriesRoutes.ts#L852-L882) menerima status `IN_DELIVERY` atau `PENDING_DELIVERY` dan mencatat tanda tangan pada tingkat dokumen. | Cek bukti stok keluar juga pada jalur lama. Simpan penerimaan, penolakan, kekurangan dan identitas penerima per baris. |
| Invoice Sales | [invoicesAtpRoutes.ts L497–554](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/sales/invoicesAtpRoutes.ts#L497-L554) memerlukan DN terkirim dan membatasi satu invoice per DN. [helpers.ts L221–247](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/sales/helpers.ts#L221-L247) dapat memakai harga master, urutan baris atau nilai quotation dibagi jumlah DN. | Jika 10 dari 25 unit dikirim tanpa harga cocok, nilai seluruh kontrak berpotensi terbebankan ke kiriman pertama. Tahan jika baris kontrak tidak jelas. |
| Invoice procurement | [procurementPlanMutationRoutes.ts L1825–1960](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/purchasing/procurementPlanMutationRoutes.ts#L1825-L1960) mengambil nominal kontrak atau 145% anggaran, membagi berdasarkan rasio wave, lalu menambahkan pajak. DN utama dan JSON menyimpan konsolidasi. | Anggaran pembelian tidak menentukan harga jual. `grand_total` yang sudah memuat pajak berisiko dipajaki lagi. Dua wave pemasok dapat menunjuk WOT yang sama. |
| DP dan AR | [invoicesAtpRoutes.ts L592–646](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/sales/invoicesAtpRoutes.ts#L592-L646) mengagregasi dokumen DP dan pemakaian sebelumnya. [invoicesAtpRoutes.ts L657–688](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/sales/invoicesAtpRoutes.ts#L657-L688) menyimpan total efektif setelah DP. [financePayrollsPayablesRoutes.ts L687–732](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/finance/financePayrollsPayablesRoutes.ts#L687-L732) menghitung kembali dari DPP dan menulis ulang total. | Verifikasi DP yang benar-benar tersedia menurut kontrak dan bukti pembayaran, cegah pemakaian ulang, simpan bruto serta neto secara terpisah. |
| Aging dan koreksi | [financeLedgerPeriodsRoutes.ts L438–472](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/finance/financeLedgerPeriodsRoutes.ts#L438-L472) membaca total dikurangi pembayaran dan menghitung jatuh tempo dari tanggal pembuatan. [financePayrollsPayablesRoutes.ts L815–844](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/finance/financePayrollsPayablesRoutes.ts#L815-L844) mengembalikan pembayaran ke nol untuk void. [ReceivablesPage.tsx L98–104](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/pages/erp/finance/ReceivablesPage.tsx#L98-L104) memakai saldo dalam pesan penagihan. | Untuk beberapa cicilan, balik transaksi yang dipilih. Semua tampilan memakai satu saldo, satu tanggal jatuh tempo dan status sengketa. |

### 4.1 Aturan kelayakan minimum satu WOT

**Usulan untuk make-to-order (MTO).** Satu manifest parsial berisi minimal satu WOT produk jadi yang lengkap. Parsial berlaku terhadap kontrak atau proyek. Untuk Q=25 dengan WOT 10, 10 dan 5, kiriman 10 diperbolehkan saat WOT pertama siap. Lima unit WOT ketiga sah apabila target akhirnya memang 5. Lima unit dari WOT pertama yang bertarget 10 belum sah. Menggabungkan dua WOT yang masing-masing baru selesai 5 juga tidak memenuhi syarat. Urutan kirim boleh mengikuti tanggal janji atau serial yang dipersyaratkan kontrak.

Satu WOT dapat dipilih jika seluruh pemeriksaan di bawah bernilai benar pada saat transaksi.

1. WOT terikat ke proyek, revisi, SKU, satuan, baris kontrak dan pelanggan yang sama. Produk antara tidak masuk kandidat.
2. Semua operasi wajib dan semua keluaran akhir yang diperlukan untuk SKU tersebut selesai. Jumlah good output bersih yang dilepas QC sama dengan target sah. Scrap, rework, NCR aktif dan kekurangan pemasangan untuk unit tersebut ditangani.
3. Warehouse sudah menerima barang jadi melalui FGR yang valid. Lot fisik dan serial sesuai, di lokasi FG yang dapat dikirim. Stok bahan baku hasil terminal tidak boleh dipakai sebagai bukti FG.
4. Seluruh kuantitas WOT bebas dari alokasi aktif lain atau sudah dialokasikan tepat pada DN ini. Tidak ada pembatalan, karantina atau pengiriman sebelumnya atas unit yang sama.
5. Kontrak mengizinkan parsial, kuantitas terbuka cukup, alamat dan syarat kredit valid. Jika kontrak mengharuskan satu set lengkap lintas SKU atau pengujian di lokasi, jaga syarat itu terpisah dari WOT.

Untuk make-to-stock (MTS) murni gunakan stok lot yang dapat dilacak dan aturan ATP yang ada. Untuk hybrid, klasifikasi per baris. Jangan membuat WOT fiktif bagi barang stok. Layanan, milestone dan uang muka menggunakan dasar kontrak masing-masing.

### 4.2 Satu alur fisik dan satu alur uang

```mermaid
flowchart TD
  A["Operasi akhir per WOT"] --> B{"Target dan QC terpenuhi?"}
  B -->|Belum| C["Tahan atau rework"]
  B -->|Ya| D["Warehouse menerima FG"]
  D --> E{"Parsial diizinkan dan stok bebas?"}
  E -->|Belum| F["Tahan dan tampilkan sebab"]
  E -->|Ya| G["Reservasi WOT dan otorisasi DN"]
  G --> H["Pindai dan keluarkan FG"]
  H --> I{"Penerimaan pelanggan"}
  I -->|Diterima| J["Kuantitas yang memenuhi kontrak"]
  I -->|Selisih| K["Sengketa atau retur"]
  K --> L["Pemeriksaan dan keputusan"]
  L -->|Penerimaan tambahan| J
  J --> M["Invoice per DN atau gabungan"]
  M --> N["Alokasi DP dan pembayaran"]
  N --> O{"Saldo terbuka?"}
  O -->|Ya| P["Aging dan penagihan"]
  O -->|Tidak| Q["Lunas"]
```

**Jangan satukan status.** Proyek dapat berstatus `IN_PROGRESS` ketika WOT pertama sudah dikirim, invoice pertama lunas dan WOT kedua masih berjalan. Simpan kemajuan produksi, pengiriman, penerimaan, tagihan dan pelunasan pada dimensi terpisah. Penutupan produksi memeriksa output, penutupan logistik memeriksa kewajiban kirim, penutupan finansial memeriksa saldo dan sengketa.

| Perintah usulan | Perubahan atomik dan pelaksana | Hasil bila ditolak |
|---|---|---|
| `releaseFinishedWot` | QC memeriksa bukti final dan mencatat kuantitas rilis. Warehouse memindai penerimaan dan menambah stok FG sekali. | `WOT_INCOMPLETE`, `QC_HOLD`, `FG_RECEIPT_MISSING` |
| `reserveManifest` | Sales memilih kandidat. Kunci semua WOT dengan urutan ID tetap, cek kembali saldo kontrak dan lokasi, buat reservasi dengan kedaluwarsa yang terlihat. | `WOT_ALREADY_ALLOCATED`, `PARTIAL_NOT_ALLOWED` |
| `authorizeManifest` | Atasan memeriksa pelanggan, alamat, kendaraan, dokumen, kuantitas dan versi. Revisi pembawa perubahan membatalkan otorisasi lama. | `STALE_MANIFEST` |
| `dispatchManifest` | Warehouse mencocokkan scan serial dan lot, mengurangi FG satu kali, menutup reservasi dan merekam barang dalam perjalanan beserta referensi mutasi. | `SERIAL_MISMATCH`, `FG_ON_HOLD` |
| `recordDeliveryOutcome` | Logistics mencatat POD bernomor, nama penerima, waktu, bukti dan jumlah per baris. Catat selisih tanpa memalsukan penerimaan penuh. | `POD_QTY_EXCEEDED` |
| `postInvoice` | Finance memeriksa hak tagih per baris, harga versi kontrak, pajak, DP dan periode terbuka. Reservasi hak tagih, invoice dan jurnal atau outbox disimpan bersama. | `NO_BILLABLE_QTY`, `MISSING_CONTRACT_PRICE` |
| `applyReceipt` | Finance mencatat pembayaran bank dan alokasi lintas invoice. Kunci saldo saat menerapkan, cegah duplikasi referensi dan pisahkan kas belum teralokasi. | `DUPLICATE_RECEIPT`, `ALLOCATION_EXCEEDS_OPEN_AR` |

Dokumen draf yang dibatalkan melepaskan reservasi. Setelah dispatch hanya koreksi fisik, retur atau penggantian terotorisasi yang dapat mengubah posisi barang. Pisahkan barang ditolak dari barang hilang. Pengembalian ke gudang masuk karantina sampai inspeksi selesai. Dokumen pengganti memiliki relasi ke baris asal, sehingga barang pengganti tanpa biaya tidak otomatis menambah penjualan.

**Penerimaan sebagian atas WOT utuh.** Bila 10 berangkat dan pelanggan menerima 8, catat 8 diterima dan 2 ditolak atau tertunda. Batas satu WOT diuji saat berangkat. Untuk kontrak per unit yang mengizinkan penerimaan parsial, 8 dapat ditagih. Untuk kontrak per lot utuh, tahan seluruh tagihan sampai kekurangan selesai atau ada amendemen. Simpan kedua kebijakan secara eksplisit.

### 4.3 Hak tagih dan saldo yang konsisten

Gunakan aturan `BILL_ON_ACCEPTANCE` sebagai bawaan usulan. `BILL_ON_DISPATCH` hanya berlaku bila perjanjian membolehkan dan ada peristiwa pengiriman fisik. Bila kontrak memerlukan BAST atau milestone, tunggu dokumen itu. Pembuatan invoice, pengakuan pendapatan, pelepasan HPP dan saat pajak ditentukan terpisah oleh kebijakan Finance dan kontrak. Rujuk [panduan IAI mengenai PSAK 115](https://web.iaiglobal.or.id/assets/files/file_berita/Buletin_Implementasi_Volume_2.pdf#page=22) untuk penilaian kewajiban pelaksanaan. Satu tanggal POD tidak selalu menjawab semua keputusan akuntansi.

```text
kuantitas_bisa_ditagih = hak_aktif_berdasarkan_kontrak
                       − alokasi_invoice_aktif − reservasi_draf_aktif
nilai_barang = Σ (qty_yang_ditagih × harga_baris_versi_kontrak) − diskon_teralokasi
bruto_dokumen = nilai_barang + pajak_invoice + biaya_sah + pembulatan
piutang_awal = bruto_dokumen − dp_terpakai
saldo_AR = piutang_awal + nota_debit − nota_kredit
         − pembayaran_teralokasi_bersih − pemotongan_dengan_bukti_yang_diakui
```

Pembalikan pembayaran mengurangi pembayaran bersih. Jangan mengurangi potongan dua kali jika sudah menjadi komponen neto. Nilai negatif harus muncul sebagai kredit yang harus diselesaikan. Retensi yang belum jatuh tempo mempunyai jadwal tersendiri. Potongan yang menunggu bukti memiliki antrean tindak lanjut. Nota kredit nilai tidak membuka lagi kuantitas yang sudah ditagih. Koreksi kuantitas harus mengubah hak tagih dan alokasi secara berpasangan, melalui referensi asal.

**Satu DN satu invoice** cocok sebagai tahap awal. Konsolidasi boleh menggabungkan DN dengan entitas penjual, pelanggan, mata uang, aturan pajak, termin dan dasar penerimaan yang kompatibel. Simpan tabel relasi per baris alih-alih mengandalkan `primaryDnId` atau daftar JSON. Pembuatan invoice individual setelah konsolidasi harus menemukan kuantitas tersedia nol di jalur yang sama. Gunakan penomoran terkontrol dengan batas unik dan pengulangan aman.

**DP dan pembulatan.** Gunakan saldo DP yang sah, sudah diterima dan dapat dialokasikan pada kontrak. DP belum dibayar, dibatalkan atau direfund tidak boleh otomatis dipakai. Untuk pro rata, hitung hak kumulatif dari nilai kontrak yang kompatibel, kurangi alokasi aktif sebelumnya, dan batasi dengan sisa DP serta nilai tagihan. Jika kebijakan berubah di tengah kontrak, buat versi baru. Serap sisa pembulatan pada tagihan final yang sah. Untuk angka uang gunakan integer rupiah atau desimal mata uang dengan aturan pembulatan tunggal.

### 4.4 Contoh keuangan satu proyek

Asumsi contoh sederhana tanpa pajak atau diskon, harga Rp1 juta per unit, DP telah diterima Rp5 juta atas nilai kontrak Rp25 juta. Kontrak menerima penagihan per unit yang telah diterima. Seluruh angka uang pada tabel dalam **juta rupiah**.

| Kiriman | WOT | Dikirim | Diterima | Bruto | DP | Piutang awal | Kas setelah DP | Sisa |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| DN-01 | 01 | 10 | 10 | 10 | 2 | 8 | 5 | 3 |
| DN-02 | 02 | 10 | 10 | 10 | 2 | 8 | 8 | 0 |
| DN-03 | 03, tail | 5 | 5 | 5 | 1 | 4 | 0 | 4 |
| **Total** | **3** | **25** | **25** | **25** | **5** | **20** | **13** | **7** |

Kontrol silang memberi 25 = 5 DP + 13 kas berikutnya + 7 piutang. Jika pelanggan membayar lagi 3 untuk DN-01, hanya DN-03 masih terbuka sebesar 4. Apabila pembayaran terakhir 3 dibalik, DN-01 kembali bersaldo 3 dan pembayaran semula 5 tetap tercatat. Jangan mengatur seluruh pembayaran menjadi nol.

**Aging dan penagihan.** Simpan `due_date` berdasar titik awal kontrak, misalnya tanggal invoice diterima atau tanggal BAST. Satu invoice dapat memiliki beberapa jatuh tempo. Gunakan kelompok belum jatuh tempo, 1–30, 31–60, 61–90 dan >90 hari per angsuran. Pisahkan saldo yang disengketakan dari jumlah yang boleh ditagih lewat reminder. Hentikan reminder otomatis untuk transaksi dalam pemeriksaan. Draf pesan memperlihatkan DN, invoice, sisa, tanggal jatuh tempo dan bukti POD. Petugas meninjau sebelum mengirim.

### 4.5 Perubahan antarmuka yang langsung berguna

- **Delivery Manifest** pada [DeliveriesPage.tsx L273–341](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/pages/erp/sales/DeliveriesPage.tsx#L273-L341) memperoleh pilihan `Ready WOTs` per pelanggan dan proyek. Kolom menampilkan nomor WOT, target, good, QC, lokasi FG, qty bebas, janji kirim dan alasan blokir. Tombol `Create Partial Manifest` hanya aktif bila setidaknya satu WOT sah dipilih. Qty berasal dari server.
- **PPIC** menampilkan hubungan banyak wave ke banyak WOT dan tanggal FG yang diproyeksikan. Ganti tombol rilis langsung dengan `Request QC Review`, `Request Shipment` dan `View Billing Status`. Produksi selesai lebih awal dapat memicu pemberitahuan internal ke Sales tanpa otomatis mengirim.
- **AR** menampilkan `Delivered, not billed`, `Waiting for acceptance`, `Partially paid`, `Disputed` dan `Unapplied cash`. Buka jejak dari saldo sampai baris kontrak, POD, manifest dan hasil QC.
- **Saran konsolidasi** membandingkan biaya angkut tambahan dengan tanggal penerimaan dan jatuh tempo yang lebih awal. Misalnya, menunggu satu hari untuk menggabungkan dua WOT dapat disarankan bila tidak melewati janji kirim. Keputusan tetap pada Sales dan Logistics.

## 5. Dari Production Plan menjadi Overtime Work Order

### 5.1 Apa yang sudah tersedia

| Jalur | Temuan | Konsekuensi untuk desain |
|---|---|---|
| Simulasi PPIC | [ProductionSetupPage.tsx L2008–2023](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/pages/erp/production/hub/ProductionSetupPage.tsx#L2008-L2023) dan [ProductionSetupPage.tsx L2548–2562](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/pages/erp/production/hub/ProductionSetupPage.tsx#L2548-L2562) menawarkan tambahan jam. [scheduleCalculator.ts L435–447](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/utils/scheduleCalculator.ts#L435-L447) menyarankan mitigasi keterlambatan. | Jadikan keluaran sebuah permintaan kapasitas yang bisa dihitung manfaatnya. |
| Jadwal per orang | [oeeRoutes.ts L895–937](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/oeeRoutes.ts#L895-L937) membuat baris terikat manpower dan tanggal, default `APPROVED` serta tarif cadangan Rp45.000. [oeeRoutes.ts L949–970](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/oeeRoutes.ts#L949-L970) memuat penghapusan. | Gunakan status permintaan yang memerlukan persetujuan eksplisit. Catat pembatalan dan riwayat. |
| Shift boost | [oeeRoutes.ts L1834–1879](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/oeeRoutes.ts#L1834-L1879) menambah jam BOP atau proyek, mencoba menulis jadwal dan mengabaikan error insert. [04_production.ts L1172–1192](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/db/migrations/04_production.ts#L1172-L1192) mewajibkan `manpower_id` yang tidak diisi oleh jalur boost. | Uji menghasilkan sukses 8→10 tanpa baris OT. Arahkan tombol ke usulan mendesak. Semua penulisan penting gagal bersama bila satu gagal. |
| Kapasitas | [planningRoutes.ts L171–194](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/planningRoutes.ts#L171-L194) menghitung total jam per proyek dan tanggal, lalu maksimum hingga 6 jam dan indikator Sabtu. [planningRoutes.ts L237–248](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/planningRoutes.ts#L237-L248) memakainya di konfigurasi shift. | Tiga orang bersamaan selama dua jam = enam jam-orang, tetapi durasi mesin bersama hanya dua jam. Jangan menyebarkan tambahan tersebut ke seluruh hari. |
| HRIS dan HPP | [payrollRoutes.ts L84–115](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/payrollRoutes.ts#L84-L115) membaca jadwal dan absensi. [projectHppService.ts L184–203](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/projectHppService.ts#L184-L203) membandingkan nama, hari dan jumlah jam untuk menebak duplikasi. | Hubungkan perintah dan aktual lewat ID detail penugasan. Estimasi membantu anggaran. Biaya aktual berasal dari hasil payroll terverifikasi. |

**Kesimpulan audit.** Beberapa aksi sudah tersedia. Bagian yang belum lengkap ialah hubungan yang dapat ditelusuri dari kekurangan kapasitas ke perintah resmi, persetujuan per orang, jadwal terkunci, realisasi dan pembayaran tunggal.

### 5.2 Kapan sistem boleh merekomendasikan lembur

Hitung dahulu jadwal tanpa lembur dengan kapasitas reguler, WOT, material, waktu QC, perpindahan dan komitmen yang ada. Bandingkan dengan tanggal siap kirim paling lambat, termasuk cutoff angkutan, bukan hanya tanggal selesai proyek.

1. Cari operasi yang menunda WOT yang dapat dikirim berikutnya. Tampilkan penyebab dominan berupa mesin, tenaga ahli, bahan, QA atau kendaraan.
2. Simulasikan alternatif pada slot reguler yang belum terkunci, misalnya urutan pekerjaan, mesin alternatif yang memenuhi spesifikasi atau pemindahan kru yang memenuhi syarat.
3. Jika penyebab masih berupa keterbatasan kapasitas, uji tambahan 30, 60, 90 atau 120 menit sesuai kebijakan. Cari irisan ketersediaan mesin, jumlah dan kompetensi pekerja, petugas QC, material handling serta jam buka area. Ulangi perhitungan jadwal sampai titik kirim.
4. Tolak kandidat dengan benturan, pelanggaran batas jam, material belum tersedia sampai akhir slot, maintenance, atau tidak ada dampak yang bisa dijelaskan. Bila keterlambatan tetap ada, tampilkan sisa risiko dan pilihan menjadwal ulang.
5. Urutkan kandidat feasible berdasarkan pemenuhan janji kirim, jumlah WOT yang benar-benar dapat diserahkan, biaya tambahan, pemerataan beban dan minimnya perubahan jadwal. Simpan perbandingan sebelum dan sesudah.

**Usulan indikator PPIC** mencakup WOT yang terselamatkan, pengurangan menit terlambat, tambahan jam mesin, tambahan jam-orang, biaya lembur, biaya penunjang dan biaya per WOT yang menjadi siap. Penerbitan invoice lebih awal adalah manfaat arus kas yang mungkin terjadi, bukan laba tambahan.

**Contoh keputusan.** WOT-02 tinggal enam unit pada proses akhir, CT 15 menit per unit, satu mesin dan dua operator yang harus hadir bersama. Pekerjaan memerlukan 90 menit, lalu QC 20 menit dan pemindahan FG 10 menit. Bila kapasitas reguler proses utama malam itu sudah habis, slot operator 17.00–18.30, QC 18.30–18.50 dan Warehouse 18.50–19.00 dapat membuat WOT siap untuk cutoff 19.15. Mesin memerlukan 90 menit, kru utama tiga jam-orang. Dengan basis Rp5.190.000 per operator dan tanpa lembur lain pada hari tersebut, biaya kru utama 2 × Rp75.000 = Rp150.000. Tambahkan biaya QC, Warehouse dan fasilitas bila di luar jadwal reguler. Jika material baru tersedia 18.00, usulan lama tidak mencapai cutoff. Jangan menjanjikan pengiriman hari itu.

### 5.3 Kebijakan anti-perubahan mendadak

Berikut default usulan operasional dalam WIB. Batas 48 jam, horizon dan tenggat respons adalah pilihan tata kelola internal. HR perlu menyelaraskannya dengan peraturan perusahaan dan PKB.

| Waktu dan horizon | Tindakan | Yang boleh berubah |
|---|---|---|
| Rabu, 12.00 | PPIC menghasilkan `Weekly Overtime Proposal` untuk Senin–Minggu berikutnya dan menampilkan risiko 14 hari. | Usulan bebas disimulasikan. Belum menambah kapasitas pasti. |
| Kamis, 12.00 | Production memeriksa penyebab, material dan kru. HR memeriksa kalender, batas waktu, cuti dan eligibility. Pemilik anggaran memeriksa biaya. | Usulan dapat direvisi dengan penjelasan. |
| Kamis sore hingga Jumat, 12.00 | Terbitkan perintah kepada pekerja untuk dimintai persetujuan digital per interval. Kirim satu pengingat sebelum tenggat. | Persetujuan parsial diperbolehkan per hari. Tidak merespons berarti belum tersedia. |
| Jumat, 15.00 | Simulasikan ulang hanya dengan kru yang menyetujui. Terbitkan jadwal konfirmasi dan kunci interval beserta WOT, mesin dan dukungan terkait. | Komitmen yang dikonfirmasi tetap terkunci meski lebih dari 48 jam lagi. |
| Setiap hari, 1–3 hari mendatang | Jika mendesak, buat `Urgent Overtime Work Order` terpisah. Jelaskan kejadian, biaya, dampak tanpa lembur dan alternatif yang ditolak. | Tambah slot yang benar-benar bebas melalui jalur persetujuan dipercepat. Jangan menggantikan surat sebelumnya secara otomatis. |
| Dalam 48 jam atau pekerjaan berjalan | Lindungi seluruh interval rencana aktif. Perubahan karena gangguan atau kondisi keselamatan masuk jalur pengecualian. | Hentikan operasi yang tidak aman segera. Perubahan penugasan material memerlukan versi, persetujuan dan pemberitahuan baru sebelum dijalankan. |

**Contoh kalender.** Rabu 16 Desember 2026 sistem menyusun kebutuhan untuk 21–27 Desember. Kamis 17 dilakukan review, Jumat 18 jadwal dikonfirmasi. Penambahan mendesak yang dibuka tanggal 16 untuk 17–19 Desember harus menjelaskan dampak perubahan dalam jendela terkunci. Sistem memuat kalender hari kerja, libur resmi dan aturan pabrik menurut tanggal efektif sebelum menyarankan jam. Tanggal contoh tidak menganggap seluruh hari dalam minggu tersebut sebagai hari kerja biasa.

**Aturan mesin penjadwalan.** Buat tiga lapis waktu. `BASE` berisi kalender normal. `PROPOSED_OT` hanya ada dalam simulasi. `COMMITTED_OT` berisi interval yang sudah diotorisasi dan disetujui lengkap. Pada jadwal baru, masukkan WOT berjalan, slot beku, perintah aktif, pengiriman terkonfirmasi dan PO mengikat sebagai batasan tetap. Simpan delta yang menyebut orang, jam, WOT, mesin, biaya dan dampak ke DN. Bila ada konflik, hentikan commit dan tampilkan `FROZEN_COMMITMENT_CONFLICT`. Tetap izinkan penyimpanan simulasi untuk evaluasi.

Jika CT atau ETA berubah, perbarui ramalan. Jangan mengubah tanggal surat yang sudah diterima pekerja. Jika material gagal tiba, tandai `AT_RISK` dan minta keputusan supervisor. Revisi formal menautkan nomor surat lama, alasan, pembuat, pembanding jadwal dan respons pekerja. Pergantian pekerja harus menghasilkan persetujuan pengganti. Surat lama tetap berlaku sampai cutover yang disetujui atau pembatalan resmi. Rekam pekerjaan yang sudah dilaksanakan termasuk saat pembatalan terlambat. Jangan menghapus hak yang perlu diperiksa.

### 5.4 Alur persetujuan dan pencatatan realisasi

```mermaid
flowchart TD
  A["PPIC menemukan risiko"] --> B{"Ada manfaat lembur?"}
  B -->|Tidak| C["Tangani hambatan lain"]
  B -->|Ada| D["Review Production, HR dan biaya"]
  D --> E["Kirim Overtime Work Order"]
  E --> F{"Pekerja menyetujui interval?"}
  F -->|Tidak atau kedaluwarsa| G["Cari pengganti atau ubah usulan"]
  G --> D
  F -->|Ya| H{"Kru lengkap dan slot masih valid?"}
  H -->|Belum| G
  H -->|Ya| I["Kunci jadwal dan kirim konfirmasi"]
  I --> J["Catat kehadiran dan aktivitas"]
  J --> K{"Ada selisih?"}
  K -->|Ada| L["Klarifikasi bersama supervisor dan HR"]
  K -->|Tidak| M["Verifikasi realisasi harian"]
  L --> M
  M --> N["Payroll, slip dan pembebanan biaya"]
```

Simpan status header terpisah dari respons per orang. Contohnya, surat berisi enam orang dapat memiliki empat `ACCEPTED`, satu `DECLINED` dan satu `PENDING`. Slot yang membutuhkan enam orang belum menjadi kapasitas efektif. Sistem dapat mengonfirmasi interval independen dengan kru lengkap. Gunakan `DELIVERED` dan `READ` hanya untuk jejak notifikasi. Persetujuan harus berupa aksi tersendiri yang mengikat versi jadwal dan waktu. Persetujuan supervisor tidak menggantikan persetujuan pekerja.

### 5.5 Contoh surat dan notifikasi dalam bahasa Inggris

Contoh berikut adalah draf. Tidak ada pesan yang dikirim. Gunakan satu salinan pribadi per pekerja serta daftar terpisah untuk atasan yang berwenang.

> **OVERTIME WORK ORDER**  
> **Reference** OWO-2026-0052-001 · Revision 01  
> **Issued** 17 December 2026 · **Workweek** 21–27 December 2026  
> **To** [Employee name and ID] · **Department** Production  
> **Work location** Assembly Station 02 · **Supervisor** [Name]  
> **Production reference** [Project / WOT-02 / approved plan version]  
> **Purpose** Complete the remaining assembly work before the confirmed dispatch window.
>
> You are requested to work the intervals listed below, subject to your written or digital consent. Please review each date and select **Accept** or **Decline** in the HRIS portal by 12:00 WIB on Friday, 18 December 2026. You may request clarification from your supervisor or HR. Opening this notice does not record consent.
>
> | Date | Local time | Planned work | Assignment |
> |---|---|---:|---|
> | Monday, 21 December | 17:00–18:30 WIB | 90 minutes | Complete WOT-02 assembly |
> | Tuesday, 22 December | 17:00–19:00 WIB | 120 minutes | Assemble WOT-03 per the approved routing |
>
> **Total planned overtime** 3 hours 30 minutes. Please wait for schedule confirmation before starting overtime. Follow the applicable break and safety arrangements. Record your actual start, end and break times. Report any discrepancy, including work outside the scheduled interval, to your supervisor and HR for review. Payroll will calculate overtime from verified work records and the applicable pay rules.
>
> **Authorized by** [Name / role / signature / timestamp]  
> **Employee response** [Date and interval / Accept or Decline / signature / timestamp]  
> **Schedule confirmation** [Reference / status / timestamp]

| Tipe | Subjek dan isi singkat untuk HRIS |
|---|---|
| Mingguan | **Weekly Overtime Work Order — Response Required** · Please review your proposed overtime for 21–27 December and respond to each interval by Friday at 12:00 WIB. |
| Mendesak | **Urgent Overtime Work Order — Response Required** · An additional shift is requested for [date and time] because [reason]. Please review and respond by [deadline]. Your existing confirmed assignments remain unchanged. |
| Konfirmasi | **Overtime Schedule Confirmed** · Your assignment for [date, time, station] is confirmed under [reference and revision]. View the work order in HRIS. |
| Perubahan | **Revised Overtime Work Order — New Consent Required** · The proposed change moves [old interval] to [new interval]. Please review the reason and respond. The revised interval is pending confirmation. |
| Pembatalan | **Overtime Cancellation Notice** · The assignment for [interval] under [reference] has been cancelled. Please report any time already worked so HR can review it. |
| Selisih | **Overtime Record Review Required** · Your recorded work time differs from the confirmed schedule. Please review your time record by [deadline] or contact HR. |

Kirim dari outbox setelah transaksi. Kunci unik `order_id + revision + assignment_id + notification_type + channel` mencegah pesan berulang. Rekam kegagalan kirim dan lakukan eskalasi internal. Push notification cukup memuat nomor referensi, waktu dan tautan portal. Gaji, alasan pribadi dan daftar pekerja lain tidak muncul di layar terkunci. Untuk pelaksanaan di Indonesia, sediakan penjelasan bahasa Indonesia yang dapat dipahami pekerja sesuai kebijakan HR.

## 6. Payroll HRIS yang dihitung ERP

### 6.1 Hasil penelusuran ujung ke ujung

| Area | Implementasi dan risiko | Perubahan yang disarankan |
|---|---|---|
| Clock-out | [attendanceRoutes.ts L361–396](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/attendanceRoutes.ts#L361-L396) membandingkan selisih waktu dengan delapan jam, membulatkan ke sepersepuluh jam dan bisa mengganti data waktu tidak wajar dengan delapan jam. | Simpan timestamp asli, jadwal kerja efektif, istirahat, hari libur serta shift lintas tengah malam. Data tidak valid masuk koreksi. |
| Pencatatan manual | [attendanceRoutes.ts L598–607](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/attendanceRoutes.ts#L598-L607) dapat memberi status lembur `APPROVED` secara bawaan untuk jam positif. | Koreksi memiliki alasan, bukti, pembuat dan pemeriksa berbeda. Cegah persetujuan otomatis untuk perubahan nilai bayar. |
| Jam payroll | [payrollRoutes.ts L84–115](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/payrollRoutes.ts#L84-L115) menyertakan absensi yang tidak ditolak, termasuk `PENDING`. [payrollRoutes.ts L202–225](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/payrollRoutes.ts#L202-L225) menambahkan jam terjadwal, lalu memasok total bulanan tunggal ke kalkulator. | Komponen upah lembur berasal dari daftar kerja aktual yang telah diverifikasi per pekerja dan hari. Anggaran dan kehadiran adalah dua sumber untuk dicocokkan. |
| Upah lembur | [hrisCalculationService.ts L111–145](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/hrisCalculationService.ts#L111-L145) mengenal tarif bertingkat, tetapi satu parameter hari libur memakai tujuh jam pertama dan syarat kesamaan tepat delapan. [hrisCalculationService.ts L219–222](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/hrisCalculationService.ts#L219-L222) memanggilnya sekali untuk total input. | Hitung jenjang per hari kerja terklasifikasi dengan menit integer. Bedakan lima hari, enam hari dan hari kerja terpendek. |
| Kehadiran dan cuti | [payrollRoutes.ts L117–154](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/payrollRoutes.ts#L117-L154) memakai awal cuti untuk menentukan periode. [payrollRoutes.ts L192–200](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/payrollRoutes.ts#L192-L200) memakai 22 hari dan bisa menganggap hadir ketika data absensi kosong. | Ambil irisan cuti dengan roster tiap periode. Bedakan data kosong, absen, cuti berbayar, cuti tanpa upah, dinas dan hari bebas. Jangan kurangi lagi penggunaan cuti periode terdahulu. |
| Master upah | [payrollRoutes.ts L181–227](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/payrollRoutes.ts#L181-L227) mengirim tunjangan sebagai `positionAllowance` sementara [hrisCalculationService.ts L199–223](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/hrisCalculationService.ts#L199-L223) membedakannya dari tunjangan tetap. | Petakan komponen berdasarkan sifat tetap atau variabel, periode berlaku dan kelayakan terhadap basis lembur. Gaji kosong memicu pengecualian. |
| Simpan payroll | [payrollRoutes.ts L331–347](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/payrollRoutes.ts#L331-L347) dan [payrollRoutes.ts L445–463](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/payrollRoutes.ts#L445-L463) memakai nilai cadangan Rp50.000 per jam, BPJS 3% dan PPh 2% ketika nilai masukan bernilai falsy. | Hitung ulang di server dengan aturan aktif. Angka nol sah tetap nol, data kosong dibedakan dari nol. Jangan menerima besaran final dari browser sebagai otoritas. |
| PPh dan BPJS | [hrisCalculationService.ts L12–103](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/hrisCalculationService.ts#L12-L103) menyimpan batas dan tarif tetap, dengan tabel TER yang tidak lengkap. [hrisCalculationService.ts L230–255](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/hrisCalculationService.ts#L230-L255) menghitung potongan dari komponen yang digabung. | Versikan aturan per tanggal efektif dan klasifikasikan komponen penghasilan secara eksplisit. Verifikasi parameter untuk masa pembayaran yang dipilih. |
| Slip dan pembayaran | [payrollRoutes.ts L685–751](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/payrollRoutes.ts#L685-L751) mengonversi requisition dan menerbitkan slip. [financePayrollsPayablesRoutes.ts L310–375](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/finance/financePayrollsPayablesRoutes.ts#L310-L375) memutakhirkan status pembayaran dan slip menurut periode. | Tautkan slip ke ID payroll run, pekerja dan pembayaran bank tertentu. Bedakan disetujui, diinstruksikan, berhasil, gagal dan direkonsiliasi. |
| Biaya produksi | [projectHppService.ts L128–157](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/projectHppService.ts#L128-L157) dan [projectHppService.ts L184–203](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/projectHppService.ts#L184-L203) memperhitungkan realisasi dan jadwal. Absensi 90 menit dari jadwal 120 menit dapat gagal dikenali sebagai sesi sama. | Satu sumber biaya aktual, dialokasikan ke proyek atau WOT menurut menit yang disahkan. Pisahkan forecast, komitmen dan biaya dibukukan. |

**Batas data waktu.** Ringkasan FGR di [qcRoutes.ts L646–673](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/routes/production/qcRoutes.ts#L646-L673) dapat memperkirakan waktu aktual dari waktu rencana dan membatasi selisih terhadap perkiraan. Beri label estimasi bila tidak ada data aktual. Jangan gunakan nilai tersebut untuk membayar lembur atau mengganti absensi.

### 6.2 Dasar aturan Indonesia dan batas penerapan

Rancangan untuk pabrik di Indonesia dengan pola umum lima atau enam hari kerja. Dasar utama ialah [PP 35 Tahun 2021, status di JDIH Kemnaker](https://jdih.kemnaker.go.id/peraturan/detail/1723/peraturan-pemerintah-nomor-35-tahun-2021) dan [naskah PP 35, Pasal 21–34](https://jdih.djsn.go.id/assets/file/pp%2035%20tahun%202021.pdf#page=17). HR perlu memeriksa sektor atau pekerjaan khusus, kategori jabatan, PK/PP/PKB, aturan yang lebih menguntungkan serta perubahan hukum yang berlaku pada tanggal kerja. Jangan menetapkan pengecualian hanya dari nama jabatan di aplikasi.

- Pola umum menggunakan 40 jam per minggu dengan 7 jam sehari untuk enam hari atau 8 jam sehari untuk lima hari sesuai pengaturan hari kerja. Gunakan roster untuk menentukan hari terpendek serta hari istirahat mingguan.
- Batas umum lembur pada hari kerja adalah 4 jam sehari dan 18 jam seminggu. Perhitungan batas ini mengecualikan lembur pada istirahat mingguan atau hari libur resmi. Tetap terapkan kelompok tarif yang sesuai, aturan keselamatan dan pemeriksaan jam kerja per orang lintas proyek.
- Pasal 28 mengharuskan perintah pengusaha dan persetujuan pekerja secara tertulis atau digital, serta daftar realisasi berisi pekerja dan durasi. Jangan menyamakan centang terbaca dengan persetujuan.
- Pasal 29 mengatur pembayaran, kesempatan istirahat dan penyediaan makanan serta minuman sedikitnya 1.400 kkal apabila lembur mencapai empat jam atau lebih. Kewajiban konsumsi tersebut tidak diganti uang. Buat permintaan fasilitas saat dijadwalkan dan peringatan saat aktual mendekati ambang.
- Pasal 32 memakai dasar bulanan dibagi 173. Untuk upah pokok dan tunjangan tetap saja, gunakan keseluruhan keduanya. Bila terdapat komponen tidak tetap dan jumlah pokok serta tunjangan tetap kurang dari 75% keseluruhan upah, gunakan 75% sesuai ketentuan. Kelompokkan komponen upah terlebih dahulu. Jangan memasukkan setiap penggantian biaya sebagai upah.
- Untuk upah harian, padanan bulanan adalah 25 kali upah sehari pada pola enam hari dan 21 kali pada pola lima hari. Pekerja satuan hasil menggunakan rata-rata 12 bulan dengan ketentuan upah minimum yang relevan menurut Pasal 33. Bila riwayat belum lengkap, ajukan ke HR untuk kebijakan yang disahkan.

| Klasifikasi hari | Jam dengan pengali awal | Jenjang berikutnya | Jenjang terakhir menurut Pasal 31 |
|---|---|---|---|
| Hari kerja biasa | Jam pertama 1,5× | Sesudah jam pertama 2× | Periksa batas jam reguler |
| Istirahat mingguan atau libur resmi, pola 6 hari | Jam 1–7 sebesar 2× | Jam ke-8 sebesar 3× | Jam 9–11 sebesar 4× |
| Libur resmi bertepatan hari kerja terpendek pada pola 6 hari | Jam 1–5 sebesar 2× | Jam ke-6 sebesar 3× | Jam 7–9 sebesar 4× |
| Istirahat mingguan atau libur resmi, pola 5 hari | Jam 1–8 sebesar 2× | Jam ke-9 sebesar 3× | Jam 10–12 sebesar 4× |

Jangan memakai Sabtu atau Minggu sebagai satu-satunya penentu kalender. Pada jam yang melampaui rentang terdefinisi, tahan penjadwalan baru dan eskalasi realisasi kepada HR. Simpan seluruh fakta waktu. Persoalan persetujuan, keterlambatan administrasi atau pelanggaran jadwal tidak boleh otomatis menghapus pekerjaan aktual dari penilaian hak pekerja.

### 6.3 Mesin rekonsiliasi waktu dan penghitungan gaji

**Model yang direkomendasikan.** ERP menyimpan empat besaran yang dapat dibaca berdampingan per orang, tanggal dan revisi OWO.

| Kolom | Contoh | Sumber | Tujuan |
|---|---:|---|---|
| Planned | 120 menit | Simulasi PPIC | Estimasi kebutuhan dan biaya |
| Confirmed | 120 menit | OWO dan persetujuan interval | Reservasi kapasitas |
| Observed | 105 menit | Absensi, waktu istirahat, kegiatan dan koreksi | Dasar klarifikasi |
| Verified payable | 90 menit | Verifikasi kerja dan 15 menit istirahat yang belum dikurangi pada contoh | Sumber satu kali komponen upah |

1. **Identitas dan periode.** Gunakan ID pekerja yang stabil, riwayat kontrak, lokasi, tanggal efektif gaji dan jadwal lokal. Kode login dapat berubah. Pisahkan tanggal kerja, periode manfaat dan periode pembayaran.
2. **Normalisasi.** Satukan interval kehadiran yang tumpang tindih, netralkan scan ganda, potong hanya istirahat yang sah satu kali dan cocokkan dengan jam kerja normal. Untuk shift lintas hari atau periode, simpan tanggal kalender serta identitas shift. Pecah segmen saat klasifikasi hari atau tarif berubah. Terapkan aturan hari kerja yang disetujui HR agar jam pertama tidak diulang tanpa dasar.
3. **Pencocokan.** Cocokkan realisasi ke detail OWO secara prioritas berdasarkan ID dan irisan waktu. Selisih di luar perintah, waktu yang hilang, kerja tanpa surat, jadwal batal tetapi ada kerja, atau absensi tanpa aktivitas masuk antrean dengan pemilik dan tenggat. Jangan mengambil nilai minimum atau maksimum kedua sumber sebagai rumus upah. Jalankan verifikasi atas waktu yang melebihi perintah tanpa memotong otomatis.
4. **Perhitungan.** Satukan segmen terverifikasi per pekerja dan hari menurut urutan waktu lintas SPK. Terapkan jenjang sekali, kemudian alokasikan nilai kembali ke SPK/WOT sesuai segmen. Simpan menit, basis, pengali, nilai presisi dan hasil pembulatan. Untuk pecahan jam, usulan prorata per menit perlu pengesahan kebijakan HR dan tetap mempertahankan ketentuan yang lebih menguntungkan.
5. **Komponen lain.** Hitung pokok efektif, tunjangan, insentif tervalidasi, prorata karyawan masuk atau keluar, cuti yang memengaruhi upah, rapel, THR atau bonus ketika berlaku. Pisahkan komponen bruto pajak, dasar BPJS, penggantian biaya dan kewajiban perusahaan. Potongan tidak sah atau gaji bersih negatif masuk penanganan khusus, jangan disembunyikan lewat pembatas nol.
6. **Finalisasi.** HR memeriksa selisih, pekerja dapat melihat rincian, Finance menyetujui kontrol total. Kunci input dan hasil run per versi, kemudian terbitkan slip serta file pembayaran sesuai otorisasi. Rekonsiliasi tiap pembayaran dengan laporan bank. Bila pembayaran seorang pekerja gagal, hanya baris tersebut masuk antrean pengulangan.
7. **Koreksi.** Perubahan sebelum persetujuan menghasilkan versi baru dengan selisih. Setelah pembayaran, buat penyesuaian terhubung ke run dan item asal. Gunakan proses di luar siklus atau periode sah berikutnya menurut ketentuan pembayaran. Riwayat slip yang telah diterbitkan tetap dapat ditelusuri.

```text
menit_dalam_jenjang = maksimum(0, minimum(menit_aktual, akhir_jenjang) − awal_jenjang)
upah_lembur_harian = (basis_bulanan / 173) × Σ(menit_dalam_jenjang × pengali / 60)
upah_lembur_periode = Σ upah_lembur_harian_terverifikasi
bruto_upah = pokok_efektif + tunjangan + insentif + lembur + koreksi_penghasilan
neto_dibayarkan = bruto_upah + penggantian_biaya_yang_dibayar_bersama
                  − iuran_pekerja − PPh21_dipotong − potongan_sah_lain
biaya_perusahaan = biaya_penghasilan + iuran_pemberi_kerja + biaya_penunjang_yang_relevan
```

Jangan mengurangkan biaya perusahaan dari neto pekerja. Jangan membebankan lembur ke HPP dua kali saat estimasi sudah pernah dialokasikan. Bila memakai akrual, lakukan pembalikan atau penyesuaian sebesar selisih saat nilai aktual dibukukan.

### 6.4 Kasus hitung yang harus menjadi uji regresi

Basis Rp5.190.000 per bulan memberi Rp30.000 per jam. Angka berikut adalah pengujian komponen lembur, bukan slip gaji seseorang.

| Situasi | Hasil kode atau skenario pembanding | Nilai acuan setelah verifikasi |
|---|---:|---:|
| Satu hari kerja, 2 jam | Rp105.000 | Rp105.000 |
| Sesi yang sama 2 jam terjadwal + 2 jam tercatat | Rp225.000 dari 4 jam | Rp105.000 bila 2 jam sah. Selisih Rp120.000. |
| Dua hari kerja masing-masing 1 jam | Rp105.000 jika digabung bulanan | 2 × Rp45.000 = Rp90.000 |
| Dua sesi masing-masing 1 jam pada hari kerja yang sama | Rp90.000 bila masing-masing memulai jenjang pertama | Rp105.000 untuk 2 jam hari itu |
| Hari libur pola 5 hari, 8 jam | Rp510.000 dengan flag libur | 16 × Rp30.000 = Rp480.000 |
| Hari libur pola 6 hari, 7 jam 30 menit | Rp450.000 karena percabangan tepat 8 jam | Rp465.000 dengan prorata 14 + 1,5 jam berbobot |
| Libur resmi pada hari terpendek pola 6 hari, 6 jam | Rp360.000 pada rumus umum libur | 13 × Rp30.000 = Rp390.000 |
| Surat 2 jam, aktual terverifikasi 90 menit | Jadwal berpotensi ditambahkan lagi | 2,5 × Rp30.000 = Rp75.000 |
| Surat 2 jam, tidak ada kerja dan tidak ada sengketa | Jadwal dapat ikut dihitung | 0 jam aktual. Periksa kompensasi pembatalan jika diatur terpisah. |

**Contoh alokasi lintas proyek.** Orang yang sama bekerja 17.00–18.00 untuk P-A dan 18.00–19.00 untuk P-B pada satu hari kerja. Alokasi P-A Rp45.000 dan P-B Rp60.000. Nilai di slip Rp105.000. Jika dua proyek mengklaim pukul 17.30–18.00, bayar waktu sekali dan tinjau pembagian biaya. Jika pekerja tidak menghasilkan output karena mesin berhenti, jangan menghapus realisasi kerja yang sah.

**Contoh gaji bulanan sintetis.** Pokok Rp4.500.000 ditambah tunjangan tetap Rp690.000. Lembur dua jam pada Senin dan 90 menit pada Selasa menghasilkan Rp105.000 + Rp75.000. Bruto upah menjadi Rp5.370.000. Misalkan hasil run iuran pekerja yang telah divalidasi Rp200.000, PPh 21 Rp0, tidak ada potongan lain dan reimbursement yang dibayarkan Rp100.000. Neto transfer menjadi **Rp5.270.000**. Angka iuran serta pajak di sini hanya input contoh rekonsiliasi, bukan penetapan tarif atau nominal kewajiban aktual.

### 6.5 PPh 21, BPJS dan akhir periode

Untuk pegawai tetap pada skema umum, [penjelasan DJP](https://pajak.go.id/id/siaran-pers/perhitungan-pph-21-lebih-mudah-berikut-ketentuannya) membedakan tarif efektif bulanan selain masa pajak terakhir dari penghitungan masa terakhir menggunakan tarif Pasal 17. Terapkan [PMK 168/2023](https://jdih.kemenkeu.go.id/dok/pmk-168-tahun-2023/overview) dan versi aturan efektifnya. HRIS harus mengenali bulan berhenti bekerja sebagai kemungkinan masa terakhir, memperhitungkan hasil kumulatif dan pajak yang sudah dipotong, serta menangani kurang atau lebih potong sesuai kasus.

**Selisih yang direproduksi.** `calculatePPh21TER(20000000, "TK/0")` menghasilkan Rp1.600.000 pada snapshot. Untuk kategori A dengan bruto pajak bulanan Rp20 juta, [Lampiran PP 58/2023, halaman 3](https://www.pajak.go.id/sites/default/files/lampiran/Lampiran%20PP58TAHUN2023.pdf#page=3) menempatkan bruto di atas Rp19.750.000 sampai Rp24.150.000 pada 9%. Hasil acuannya Rp1.800.000, selisih **Rp200.000** pada masa biasa, dengan asumsi tanpa fasilitas khusus. Uji seluruh batas kategori A, B dan C pada satu rupiah di bawah, tepat pada dan satu rupiah di atas setiap batas. Larang fallback ke kategori A bila status pajak belum jelas.

Simpan tabel parameter bertanggal efektif untuk iuran kesehatan, JHT, JP, JKK, JKM dan program terkait. Simpan porsi pekerja dan pemberi kerja terpisah, batas bawah atau atas yang berlaku, kelas risiko dan sumber aturan. [BPJS Ketenagakerjaan](https://www.bpjsketenagakerjaan.go.id/artikel/18913/artikel-berapa-besaran-iuran-jht%2C-jkk%2C-jkm%2C-jp-dan-jkp) menjelaskan komponen serta plafon program. Jangan menggunakan nominal pada artikel lama untuk semua periode. Nilai plafon terbaru yang berlaku per pekerja, kelas risiko, kewajiban daerah dan fasilitas pajak perusahaan belum diverifikasi. Tetapkan status `RULESET_INCOMPLETE` bila dasar hitung tidak lengkap. HR dan Finance memvalidasi versi sebelum penggajian riil.

**Kontrol tutup buku.** [bookClosingCalculator.ts L491–512](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/utils/bookClosingCalculator.ts#L491-L512) memeriksa OT tertunda namun saat pembacaan absensi gagal, daftar tertunda bisa menjadi kosong. Bedakan sumber tidak tersedia dari hasil kosong yang sah. Tahan finalisasi yang terdampak dan eskalasi agar gaji yang telah sah tidak tertunda akibat antrean pengecualian. Sebelum ditutup, saldo payroll yang belum dibayar harus sama dengan kewajiban yang tercatat, dan slip serta jurnal harus menunjuk run yang sama.

## 7. Perubahan teknis yang direkomendasikan

### 7.1 Dua temuan tambahan dari pengujian

**Ketersediaan sisa MOQ.** Pada [materialRequirements.ts L136–199](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/domain/manufacturing/materialRequirements.ts#L136-L199) sisa kuantitas dibawa ke kebutuhan berikutnya tanpa menyimpan tanggal siap per sumber dalam saldo yang sama. Uji pada 15 Desember memakai permintaan 12 unit tanggal 21 dan 8 unit tanggal 22, MOQ 20, kelipatan 10, lead time empat hari kerja, QC dan handling dua hari, buffer satu hari. Pesanan pertama baru siap tanggal 23. Baris kedua memakai sisa delapan, memerlukan pesanan baru nol, tetapi menghasilkan tanggal siap 15 dan keterlambatan nol. Hasil seharusnya tetap nol pesanan tambahan, tersedia tanggal 23 dan terlambat satu hari kerja untuk baris kedua. Ini hasil fungsi MRP, bukan klaim tanggal akhir pada semua layar.

Simpan setiap sisa menjadi `supply_slice(source_id, item_id, remaining_qty, available_at, scope)`. Alokasikan kebutuhan ke sumber eligible dan rekam jam siap terlama dari seluruh alokasinya. Jika terlambat, bedakan kebutuhan yang telah dicakup pesanan terlambat dari kebutuhan tanpa pesanan. Cegah pembelian darurat kedua tanpa keputusan terhadap PO lama.

**Kegagalan jurnal material.** Pada tes 7 yang diperluas, penolakan insert ke `journal_entries` dengan error uji nonperiode menghasilkan stok 100→85, satu movement dan satu event lantai produksi, tetapi nol jurnal. [materialIssueService.ts L415–428](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/warehouse/materialIssueService.ts#L415-L428) meneruskan kembali error yang mengandung `PERIOD` saja. Dalam transaksi lokal, teruskan semua error posting yang tidak ditangani agar transaksi dibatalkan seluruhnya. Bila Finance terpisah, simpan perintah jurnal dalam antrean persisten dengan referensi unik sebelum commit dan munculkan antrean kegagalan. Uji ini tidak membuktikan perilaku pemulihan integrasi produksi.

### 7.2 Model data usulan

Pertahankan `work_order_tickets`, `operation_executions`, `operation_output_events`, `finish_good_records`, `delivery_notes`, `delivery_items`, `commercial_invoices`, `project_overtime_schedules`, `hr_attendances`, `hr_payslips` dan `finance_payroll`. Tambahkan hubungan di bawah bila belum ada padanan yang memenuhi syarat. Daftar JSON di [13_manufacturing_integrity_v2.ts L367–384](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/db/migrations/13_manufacturing_integrity_v2.ts#L367-L384) tetap bermanfaat untuk tampilan historis, tetapi tidak cukup untuk menjaga keunikan lintas dokumen.

| Struktur usulan | Identitas dan data utama | Kontrol integritas |
|---|---|---|
| `fg_wot_releases` dan `fg_release_sources` | WOT, baris kontrak, SKU, FGR, lot, ID output, kuantitas, persetujuan QC, penerimaan gudang | Batas saldo per output. Satu rilis aktif untuk satu WOT utuh per baris produk. |
| `manifest_wot_allocations` | DN, delivery item, ID rilis, kuantitas, status, versi, kedaluwarsa | Satu alokasi yang memegang hak eksklusif atas lot sampai dibatalkan atau dipenuhi. Pengiriman lama tidak menjadi bebas saat status berubah. |
| `delivery_outcomes` | Alokasi DN, ID bukti POD, penerima, diterima, ditolak, selisih dan waktu | Kuantitas kumulatif tidak melampaui dispatch. Event koreksi mengacu event semula. |
| `billing_entitlements` dan `invoice_line_allocations` | Pemicu kontrak, sumber fisik, baris CI, jumlah, harga, mata uang, aturan pajak | Klaim dan debit hak tagih melalui transaksi yang sama. Tidak ada penggandaan pada konsolidasi. |
| `advance_applications`, `receipt_allocations`, `ar_adjustments` | DP, transaksi bank, CI, angsuran, nilai, jenis dan ID reversal | DP serta kas tidak dipakai melampaui saldo. Referensi transaksi bank wajib unik menurut rekening dan penyedia. |
| `overtime_orders` dan `overtime_assignments` | Nomor, revisi, status, versi jadwal, WOT, mesin, pekerja, shift, awal, akhir, istirahat, alasan, biaya | Jadwal per orang dan resource tidak tumpang tindih. Link ke versi sebelumnya. |
| `overtime_consents` dan `overtime_executions` | Assignment, versi yang disetujui, respons, bukti, interval aktual, verifikator, alasan selisih | Persetujuan mengikat isi spesifik. Realisasi di luar surat tetap dapat dicatat untuk investigasi. |
| `pay_policy_versions` dan `employee_pay_components` | Klasifikasi komponen, tanggal berlaku, sumber aturan, nilai atau jenjang, otorisasi | Tidak ada overlap periode efektif untuk kunci yang sama. Perubahan retrospektif menghasilkan koreksi. |
| `payroll_runs`, `payroll_earning_lines` dan `labor_cost_allocations` | Entitas, periode, run, pekerja, segmen, menit, pengali, nilai, proyek, kode biaya | Satu pembayaran aktif per sumber penghasilan. Jumlah alokasi biaya harus sama dengan nilai sumber yang dialokasikan. |

### 7.3 Kontrak layanan dan transaksi

Gunakan layanan bersama di aplikasi TypeScript yang sudah ada. Nama API berikut adalah usulan. Pertahankan endpoint lama sebagai adapter yang memanggil perintah tersebut. Jangan membiarkan perubahan status langsung lewat jalur alternatif, impor, mobile atau pekerjaan latar.

| Endpoint usulan | Masukan utama | Respons dan perilaku |
|---|---|---|
| `GET /api/sales/projects/:id/shippable-wots` | Baris kontrak, tujuan, versi | WOT siap dan tertahan beserta alasan, saldo dan bukti. |
| `POST /api/sales/manifests/reserve` | `contract_line_id, wot_release_ids, expected_version, command_id` | DN draf dan alokasi. Abaikan nominal komersial yang tidak berotoritas dari klien. |
| `POST /api/warehouse/manifests/:id/dispatch` | Scan, kendaraan, versi dan perintah | ID mutasi stok dan waktu dispatch. |
| `POST /api/logistics/manifests/:id/outcomes` | ID alokasi, kuantitas per hasil, POD dan waktu | Posisi penerimaan, sengketa dan hak tagih. |
| `POST /api/finance/invoices/from-entitlements` | ID hak tagih, mode, versi harga, instruksi DP | Invoice per DN atau konsolidasi, saldo dan jurnal. |
| `POST /api/finance/receipts/:id/allocate` | ID pembayaran, angsuran, nominal dan versi | Saldo masing-masing invoice dan sisa kas belum teralokasi. |
| `POST /api/planning/overtime/proposals` | Versi rencana, horizon, prioritas, batas biaya | Perbandingan skenario dan WOT terdampak. Tidak mengubah shift. |
| `POST /api/hr/overtime-orders/:id/issue` | Versi, interval, kru, persetujuan internal | Surat dan antrean notifikasi per pekerja. |
| `POST /api/hr/overtime-assignments/:id/respond` | Revisi, respons, bukti identitas | Respons individual. Tolak respons terhadap versi kedaluwarsa. |
| `POST /api/planning/overtime-orders/:id/commit` | Hash input, versi rencana dan daftar persetujuan | Kalender tambahan dan kunci interval. Konflik mengembalikan daftar perubahan. |
| `POST /api/hr/overtime-executions/:id/verify` | Waktu aktual, istirahat, koreksi, bukti | Segmen yang dapat dibayar dan rincian selisih. |
| `POST /api/hr/payroll-runs/:id/calculate` | Cutoff, versi aturan, himpunan sumber | Rincian per orang dan total kontrol, tanpa transfer bank. |

**Prinsip transaksi.** Periksa identitas dan peran di server. Mulai transaksi pada penulis utama, baca tanda terima perintah, verifikasi hash payload, kunci saldo dan versi yang relevan, periksa ulang seluruh syarat, tulis data utama, event, bukti akuntansi dan hasil perintah. Commit sebelum mengirim notifikasi. Kunci sama dengan payload sama mengembalikan hasil yang telah tercatat. Kunci sama dengan isi berbeda harus ditolak. Dua kunci berbeda yang menunjuk hak fisik atau nominal sama tetap tunduk pada batas saldo.

```text
reserveManifest(command)
  begin authoritative transaction
  replay completed command if key and payload match
  lock contract lines and FG releases in stable order
  require count(distinct selected WOT) ≥ 1
  require correct project, item, location, customer and release evidence
  require every selected WOT is complete, free and not on hold
  require sum of quantities per order line fits its unallocated balance
  insert draft, allocations, audit, outbox and receipt
  commit

commitOvertime(revision)
  verify active plan version and lock affected intervals
  verify current authorizations and consent for each assignment
  verify calendars, weekly totals, staffing, resources and material forecast
  simulate without moving frozen work
  reject if conflict, stale inputs or nonconvergent result
  atomically save committed slots, schedule revision, notices and receipt
```

Penguncian pada SQLite dengan penulis tunggal dapat memakai transaksi tulis segera dan pembaruan bersyarat. Bila otoritas data berada pada database lain, gunakan penguncian dan isolasi setara. Pastikan satu saldo hanya memiliki satu penulis berotoritas. Replikasi tertunda tidak boleh mengizinkan dispatch, alokasi uang atau pembayaran ganda.

### 7.4 Kewenangan dan kerahasiaan

PPIC melihat kebutuhan dan biaya agregat. Production mengonfirmasi pekerjaan serta kru. QC merilis output. Warehouse memegang bukti barang masuk dan keluar. Sales memilih pelanggan dan dokumen, Logistics mencatat POD. Finance menguasai penerbitan invoice, penerimaan kas, periode dan jurnal. HR menguasai aturan gaji, pengecualian, validasi dan persetujuan payroll. Pekerja mengakses surat dan slip sendiri. Pemilik anggaran menilai biaya tanpa perlu melihat rincian gaji setiap orang.

Pisahkan pembuat dari pemeriksa untuk perubahan harga, pelepasan kredit, edit absensi, tarif gaji, approval payroll serta pembalikan pembayaran. Simpan ID aktor dari sesi terautentikasi, alasan dan jejak versi. Jangan menyalin NIK, nomor rekening, slip atau data pribadi ke log umum, notifikasi, ekspor PPIC atau contoh pengujian.

## 8. Urutan implementasi dan migrasi

| Urutan | Pekerjaan | Bukti selesai yang harus diserahkan |
|---|---|---|
| 0 · Pembatasan segera | Nonaktifkan penerbitan langsung FGR, DN delivered dan CI dari wave pada server. Alihkan shift boost menjadi permintaan. Tinjau payroll sebelum persetujuan. | Semua jalur lama menolak kondisi yang tidak sah. Tidak menghentikan pembayaran tervalidasi atau pengiriman yang sudah sah. |
| 1 · Integritas WOT | Perbaiki saldo lintas cabang, nilai PCS, NDP, kegagalan jurnal, kesiapan MOQ, identitas WOT dan satu gerbang mulai. | Hasil uji negatif dan konkurensi pada driver asli, migrasi mandiri dan rekonsiliasi stok. |
| 2 · Pengiriman | Rilis WOT–FGR, reservasi, scan, POD dan retur. Mulai dari satu WOT per manifest lalu beberapa WOT. | QC dan Warehouse menelusuri setiap unit dari output sampai POD. |
| 3 · AR | Hak tagih, satu sumber harga, DP, invoice per DN, konsolidasi, cicilan, nota kredit, aging dan reversal. | Saldo per invoice, laporan AR dan akun kontrol GL cocok. |
| 4 · OWO | Kalender bertanggal dan terkunci, simulasi dampak, review, consent, revisi dan pengingat. Dapat dikembangkan paralel dengan tahap 2 setelah kontrak WOT stabil. | Tidak ada perubahan diam-diam, kapasitas fiktif atau perintah ganda. |
| 5 · Payroll | Rekonsiliasi aktual, rule engine, kalkulasi server, pelacakan HPP, slip dan pembayaran. | Dua siklus perbandingan yang disarankan, termasuk simulasi masa pajak terakhir. Setiap selisih dijelaskan. |
| 6 · Produksi terbatas | Pilot satu proyek dengan tiga WOT, satu pelanggan yang mengizinkan parsial dan satu kelompok shift. | Tanda terima UAT dari pemilik proses, pemulihan teruji, pengecualian kritis ditutup. |

### Migrasi transaksi yang sudah berjalan

- Bekukan titik potong per proyek dan periode, buat cadangan dan simpan jumlah serta nilai awal. Audit DN `DELIVERED` yang berasal dari wave tanpa mutasi FG, POD atau WOT yang dapat dipetakan. Status tersebut masuk antrean tinjauan, tidak otomatis diberi bukti baru atau dibatalkan.
- Petakan `wot_ids_json`, rentang teks dan daftar DN konsolidasi ke ID baris riil. Klasifikasikan bukti sebagai lengkap, ambigu atau tidak ada. Hanya pemetaan unik dengan jumlah cocok yang boleh diproses otomatis. Untuk dokumen ambigu, blokir pembuatan tagihan lanjutan dan reminder yang bergantung pada saldo itu.
- Rekonsiliasi DP yang diterima, alokasi DP, sisa tagihan, bukti potong, nota kredit dan pembayaran pelanggan terhadap rekening serta GL. Gunakan koreksi yang menaut ke dokumen asal. Jangan menulis ulang periode tertutup.
- Cocokkan jadwal OT lama dan absensi menggunakan ID pekerja, waktu, lokasi serta proyek. Satu hari dan nama yang sama hanya kandidat pencocokan. Jangan menciptakan persetujuan pekerja secara retrospektif. Telaah selisih lama dengan HR. Tidak ada pemotongan gaji otomatis untuk dugaan kelebihan bayar.
- Jalankan perhitungan baru berdampingan tanpa mengirim dokumen atau pembayaran kedua. Jika ada cacat, hentikan perintah terdampak, pertahankan jejak event, lalu pulihkan dari saldo dan dokumen yang telah direkonsiliasi. Jangan mengaktifkan kembali jalur yang mengarang status.

### Indikator untuk pilot

| Indikator | Definisi dan target awal |
|---|---|
| Integritas barang | Pengiriman MTO tanpa WOT sah, kelebihan alokasi WIP/FG dan duplikasi mutasi masing-masing 0. |
| Integritas AR | Invoice tanpa hak, DP dipakai berlebih, baris ditagih dua kali, saldo buku pembantu berbeda dari GL tanpa rekonsiliasi masing-masing 0. |
| Kecepatan penagihan | Median waktu dari hak tagih efektif sampai invoice, jumlah dan nilai yang belum ditagih, dipisahkan dari sengketa. Ukur baseline sebelum menetapkan SLA. |
| Stabilitas PPIC | Perubahan tanpa otorisasi di interval terkunci 0. Pantau rasio OWO darurat, pembatalan terlambat dan WOT selesai tepat untuk cutoff pengiriman. |
| Efektivitas lembur | Jam-orang aktual, jam mesin tambahan, WOT yang jadi siap, biaya per WOT dan selisih estimasi terhadap realisasi. |
| Integritas gaji | Menit dibayar ganda, pembayaran kedua untuk sumber yang sama dan perubahan nilai slip terkunci tanpa koreksi masing-masing 0. Seluruh pengecualian memiliki pemilik dan batas penyelesaian. |

## Lampiran A. Matriks penelusuran 58 skenario laporan awal

Setiap ID di bawah merujuk ke bab 11.1 laporan 15 Desember. Awalan T di lampiran berarti kasus transfer. Di bab 3 awalan yang sama berarti paket pekerjaan. **Sesuai** menyatakan perilaku pada skenario sempit yang dijalankan. **Sebagian** berarti sebagian kondisi diuji atau ditemukan di kode. **Celah** menunjukkan kontradiksi di kode atau pada pengujian. **Terbuka** memerlukan pengujian tambahan. Tidak satu pun status menggantikan hasil UAT produksi.

| ID | Skenario dan harapan | Status | Bukti atau keputusan |
|---|---|---|---|
| W01 | Q25, L10 menghasilkan 10/10/5 | Sesuai | Uji langsung. Tambahan 2.000 kombinasi Q=1–100 dan L=1–20 mempertahankan jumlah target. |
| W02 | Tolak angka tidak valid dan pecahan PCS | Celah | Nol, negatif dan NaN ditolak. Lot 2,5 untuk 5 PCS diterima. |
| W03 | Lima lot, empat grup | Sesuai | Keluaran 2/1/1/1 tanpa duplikasi. |
| W04 | Override tidak sah harus jelas | Sebagian | Fungsi partisi memberi 5 untuk K=6 dengan N=5 dan 2 untuk K=2,5. Pastikan UI dan API menjelaskan normalisasi atau menolak. |
| W05 | Bagi 0,03 menjadi lima dengan quantum 0,01 | Celah | Pada KG dengan skala 1.000 didapat 5 × 0,006. Jumlah benar untuk skala itu. Belum mendukung batas 0,01 untuk fixture yang diminta. |
| W06 | Dua kg per unit, target 25 | Sesuai | Fungsi pembagian memberi 20, 20 dan 10 kg. |
| W07 | Banyak pemasok, satu WOT | Sebagian | Jumlah grup dilaporkan terpisah di [procurementPlanEngineService.ts L3968–4019](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/procurementPlanEngineService.ts#L3968-L4019). Uji konsolidasi lintas supplier masih dibutuhkan. |
| P01 | Lead time 2 dan 45 hari | Sesuai | Dengan acuan 1 Desember dan need 21 Desember, fungsi MRP memberi siap 18 Desember 2026 dan 8 Februari 2027 memakai kalender bawaan terbatas. |
| P02 | Need 21 Desember, as-of 15 Desember | Sesuai | Order ideal 10, siap 23, telat dua hari kerja saat QC dan handling dimodelkan sebagai dua hari. |
| P03 | Libur pemasok berbeda dengan pabrik | Sebagian | [calendar.ts L6–45](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/domain/manufacturing/calendar.ts#L6-L45) mendukung input libur. Fungsi MRP memakai satu kalender per panggilan. Uji rantai pemasok, gudang dan pabrik terpisah. |
| P04 | Pergantian tanggal WIB | Sesuai | 15 Desember 16.59.59 dan 17.00 UTC dipetakan ke 15 dan 16 Desember. |
| P05 | Nol, kosong dan lead time tidak valid | Celah | Beberapa fallback mempertukarkan nol dan nilai hilang. Validasi eksplisit diperlukan sebelum publikasi. |
| P06 | Kebutuhan 12 dan 8, MOQ 20 | Sesuai | Bila datang tepat waktu terjadi pembelian 20 lalu 0. Bila terlambat ada cacat tanggal surplus, dibahas pada bab 7.1. |
| P07 | PO datang sesudah kebutuhan pertama | Sesuai | PO 20 tanggal 22 tidak menutup tepat waktu permintaan 12 tanggal 21 dalam uji MRP. Tinjau pula risiko order tambahan. |
| P08 | Dua proyek masing-masing 8 berbagi stok 10 | Terbuka | Uji alokasi lintas proyek dengan angka total maksimal 10 dan kekurangan 6. |
| P09 | Rencana usang setelah perubahan BOP atau PO | Sebagian | Pengecekan 409 ada saat hash dikirim. Perlu uji versi wajib, diff dan perlindungan PR/PO. |
| G01 | Siklus, self-loop dan predecessor hilang | Sebagian | Ketiganya ditolak validator domain. Perlu bukti bahwa setiap jalur publish juga menolak. |
| G02 | Masukan BOP diacak | Sebagian | Urutan A→B tetap sama pada dua urutan masukan. Belum diuji seluruh jadwal dan prioritas lintas mesin. |
| G03 | OP-1 dan OP-10 tidak boleh tertukar | Celah | [productionSchedulerV2.ts L434–482](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/production/productionSchedulerV2.ts#L434-L482) masih bisa menempatkan kebutuhan tak terpetakan ke proses akar. Wajibkan relasi POU unik. |
| G04 | Tanpa bahan sah versus data BOM hilang | Terbuka | Uji deklarasi nol yang disetujui dan blokir pemetaan yang belum selesai. |
| O01 | Dua operasi, CT 2/3, transfer 5, material terlambat | Terbuka | Jalankan acuan 10/10/5 dengan B menunggu menit 65 untuk WOT-02. Harapan 110 menit dengan delay dan 100 tanpa delay. |
| O02 | Dua operasi satu mesin | Sebagian | Pembacaan reservasi dan kalender mesin ada. Bandingkan seluruh interval hasil dengan kapasitas fisik. |
| O03 | Operator atau mesin nol | Celah | Asumsi kapasitas dan operasi sintetis masih tersedia. Pastikan jadwal yang dapat diterbitkan menolak slot tanpa kru sah. |
| O04 | Lintas shift dan hari libur | Sebagian | Tes 4 menguji kalender. Proses yang tidak dapat dihentikan masih perlu uji tersendiri. |
| O05 | CT per batch dengan tail 5 | Sebagian | Perhitungan unit ada. Buktikan batch tetap berdurasi penuh pada mesin yang mensyaratkannya. |
| O06 | Mesin bersama antarproyek | Sebagian | Reservasi dibaca di [productionSchedulerV2.ts L515–535](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/production/productionSchedulerV2.ts#L515-L535). Uji dua commit bersamaan dan konflik jadwal beku. |
| T01 | Selesai 10 tetapi transfer 0 | Sesuai | Service aktual menolak dengan `PREDECESSOR_NOT_TRANSFERRED`. Jalur otomatis tetap perlu disatukan. |
| T02 | Target 10 dan tersedia 9 | Sebagian | Transfer 9 ditolak dengan `FULL_WOT_HANDOFF_REQUIRED`. Transfer utuh 10 kemudian berhasil. Sistem ini tidak menampung transfer 9+1 sebagai dua kiriman untuk mode penuh. |
| T03 | WOT pertama dikirim, kedua belum | Sesuai | Readiness pada tujuan memberi benar untuk WOT pertama dan salah untuk kedua. |
| T04 | WOT sisa 5, kebijakan tail | Sebagian | Tes 12 melepas 5 setelah QC. Uji mode batch penuh yang mengharuskan penahanan terpisah. |
| T05 | Intra-station satu unit tidak meloloskan WOT penuh | Sebagian | Tes 12 menolak 4/10. Uji juga 1/10 dan mode aliran per unit eksplisit. |
| T06 | QC selesai, good 8/10 | Sebagian | Tes 12 menahan QC tertunda. Uji 8 lolos dan 2 reject sampai FGR, termasuk penanganan override. |
| T07 | Assembly perlu 10 frame dan 20 bracket | Terbuka | Uji 10/18 tertahan dan tambahan dua yang kompatibel membuka syarat. |
| T08 | Percabangan konsumtif | Celah | Variasi tes 9 dengan dua penerus `INTRA_STATION` mencatat 10+10 untuk output 10. Bedakan kontrol dan konsumsi secara eksplisit. |
| T09 | Barang masih dalam perjalanan | Terbuka | Jika perpindahan memerlukan transit, uji bahwa waktu tiba menentukan pemakaian. |
| T10 | Pembalikan setelah konsumsi | Terbuka | Uji koreksi terkontrol yang tetap melestarikan riwayat downstream. |
| M01 | PR, PO, GRN dan reservasi tanpa pengiriman | Sebagian | Pembacaan aktual memakai saldo floor. Uji setiap proxy tanpa dispatch termasuk pada scanner dan jalur lama. |
| M02 | Isolasi proyek | Sebagian | Tes 7 menunjukkan saldo A naik. Periksa pula B pada item dan lot yang sama. |
| M03 | Proyek kosong, tutup, role atau versi salah | Sebagian | Validasi project dan terminal ada di [materialIssueService.ts L50–119](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/src/services/warehouse/materialIssueService.ts#L50-L119). Belum ada pengujian HTTP untuk setiap kombinasi. |
| M04 | Kit satu baris kurang | Sebagian | Tes 6 menolak material kosong. Uji banyak baris ketika satu item kurang satu unit. |
| M05 | Dua baris butuh 15 dari item sama, stok 10 | Terbuka | Pastikan pengalokasi mengurangi satu saldo dan menampilkan kekurangan 5. |
| M06 | Pengulangan issue yang sama | Sesuai | Ulangan dengan ID sama mengembalikan replay. Satu event, satu movement dan satu jurnal pada jalur normal. |
| M07 | Kunci sama, jumlah berubah | Sesuai | Ubah 15 ke 14, diperoleh `IDEMPOTENCY_PAYLOAD_CONFLICT` dan stok tetap 85 dari 100. |
| M08 | Klaim WOT pertama menghabiskan kit | Sesuai | Contoh setara dengan 10 unit untuk satu WOT. Gerbang kedua tertahan setelah WOT pertama mulai. |
| M09 | Retur, hold dan evaluasi ulang | Sebagian | Tes 7 menunjukkan retur 5 mengurangi saldo 15 menjadi 10. Perlu uji hold serta tabel WOT terdampak. |
| M10 | Retur melebihi saldo bebas | Sesuai | Retur 16 dari saldo 15 ditolak dengan `FLOOR_BALANCE_CLAIMED_OR_INSUFFICIENT`. |
| M11 | Substitusi disetujui tanpa dispatch | Terbuka | Uji kuantitas ekuivalen, tanggal persetujuan dan bukti kirim yang sah. |
| M12 | Konsumsi umum, dispatch pelanggan, transfer bin | Terbuka | Uji semua jalur nonproduksi agar tidak memunculkan inbound ke shop floor. |
| M13 | NDP mesin saat material datang | Sebagian | Filter kategori sudah khusus material. Verifikasi lintas proses dan perbaiki penutupan NDP material hanya dengan saldo positif. |
| M14 | Dua terminal memperebutkan stok | Terbuka | Jalankan dua koneksi asli dan periksa total terbit tidak melebihi persediaan. |
| X01 | Auto dan manual start bersamaan | Terbuka | Uji dua permintaan independen. Hanya satu klaim aktif. |
| X02 | Resource gagal sesudah klaim | Terbuka | Paksa kegagalan dan pastikan semua klaim dibatalkan dengan driver asli. |
| X03 | Kegagalan jurnal, movement atau ledger | Celah | Penolakan jurnal nonperiode masih menyisakan stok berkurang tanpa jurnal pada fixture. |
| X04 | Event duplikat atau tidak urut | Terbuka | Jalankan integrasi outbox nyata, termasuk kegagalan konsumen. |
| X05 | Override tanpa input fisik | Celah | Jalur pengecualian status lama dan FGR masih terlihat. Uji role dan pin di staging agar tidak dapat menciptakan kuantitas. |
| X06 | Penjadwalan ulang WOT berjalan dengan PO mengikat | Celah | Reservasi `FROZEN` dapat dibatalkan pada commit. Bukti perlindungan PO dan WOT berjalan lintas route belum lengkap. |
| X07 | Dispatch lama tanpa bukti | Sebagian | Tes 10 membedakan kelas bukti. Cocokkan sampel data pilot dengan bukti fisik dan stok. |
| X08 | Proses berhenti setelah commit | Terbuka | Uji restart penulis dan replay tanpa efek ganda di database persisten. |

Kesimpulan matriks ini perlu dibaca per risiko. Satu kegagalan pada alokasi barang atau jurnal tetap kritis meskipun banyak fungsi lain bekerja sesuai harapan.

## Lampiran B. Skenario penerimaan tambahan

Daftar ini adalah spesifikasi uji setelah perbaikan. Hasil yang diharapkan tidak menyatakan fitur sudah tersedia.

| ID | Uji | Hasil wajib |
|---|---|---|
| D01 | Proyek 25, wave 10, WOT belum ada | Tidak boleh membuat FGR, DN pengiriman atau CI dari wave. Data pelanggan dan item tetap utuh. |
| D02 | Satu WOT 10/10 siap dan satu 8/10 | Hanya 10 pertama dapat dialokasikan. Proyek aktif. |
| D03 | Dua WOT masing-masing 5/10 | Tidak ada lot siap kirim. |
| D04 | WOT akhir 5/5, tail disetujui | Dapat dikirim dan ditagih 5 sesuai kontrak. |
| D05 | Dua supplier wave menunjuk WOT yang sama | Release, stok, penjualan dan hak tagih hanya satu kali. |
| D06 | Dua petugas memesan WOT yang sama | Satu berhasil. Petugas lain melihat nomor alokasi yang berkonflik. |
| D07 | QC menahan lot setelah otorisasi | Dispatch ditolak dan status diperbarui. Tidak ada stok keluar. |
| D08 | Kirim 10, terima 8, tolak 2 | Hak tagih 8 untuk kontrak per unit atau 0 untuk kewajiban lot penuh. Dua unit ditelusuri sampai keputusan. |
| D09 | Satu manifest MTS dan MTO | Baris MTS melewati aturan stok. Baris MTO tetap memerlukan WOT. |
| D10 | Revisi alamat atau WOT setelah otorisasi | Otorisasi lama tidak berlaku. Bukti revisi tetap tersedia. |
| A01 | Kontrak tidak ada, harga ambigu atau pelanggan berbeda | Tagihan ditahan, tanpa pemilihan pelanggan pertama ataupun markup anggaran. |
| A02 | Gabungkan tiga DN lalu tagih ulang DN kedua | Tidak ada hak tersisa untuk baris yang telah dialokasikan penuh. |
| A03 | DP 5, invoice berturut-turut 10, 10 dan 5 | DP terpakai 2, 2 dan 1. Tagihan sebelum kas menjadi 8, 8 dan 4. |
| A04 | Invoice 10, DP 2, bayar 8 | Saldo nol dan status lunas di detail, aging, pengingat dan GL. |
| A05 | Dua pembayaran 5 dan 3, balik hanya 3 | Pembayaran 5 tetap ada. Saldo bertambah 3 sekali. |
| A06 | Satu transfer bank membayar beberapa invoice dan menyisakan kelebihan | Total alokasi tidak melampaui kas. Sisanya teridentifikasi sebagai kas belum teralokasi. |
| A07 | Sengketa, retur, nota kredit dan pengiriman pengganti | Jumlah kredit sesuai otorisasi. Tidak otomatis membuka hak menjual ulang atau menagih pengganti. |
| A08 | Kontrak sudah termasuk pajak, pembayaran memakai bukti potong | Tidak ada pajak atau pengurangan ganda. Saldo mengikuti dokumen yang dibukukan. |
| A09 | Periode tertutup atau retry setelah respons gagal | Tidak ada posting diam-diam pada periode tertutup. Retry mengembalikan dokumen yang sama. |
| L01 | Roster minggu depan serta permintaan mendesak baru | Usulan tidak mengubah kalender dasar. Interval terkonfirmasi lama tetap utuh. |
| L02 | Tiga pekerja pada satu mesin selama dua jam | Enam jam-orang dan maksimal dua jam mesin. Hari lain tidak bertambah jam. |
| L03 | Satu dari dua operator wajib menolak atau belum merespons | Slot belum menjadi kapasitas terkonfirmasi. Eskalasi ke supervisor untuk pengganti. |
| L04 | OWO versi lama diterima setelah revisi | Tolak respons versi lama, tampilkan perbedaan dan minta respons baru. |
| L05 | Material terlambat atau mesin berhenti dalam jendela terkunci | Ramalan berubah dan peringatan muncul. Tidak ada pergeseran surat secara diam-diam. |
| L06 | Tambahan jam melampaui batas karena SPK lain | Cek agregat pekerja sebelum komitmen. Bedakan hari kerja dan hari istirahat. |
| L07 | Lembur aktual mencapai empat jam | Catat kewajiban fasilitas dan tindak lanjut. Waktu aktual tetap tersimpan lengkap. |
| L08 | Penyimpanan satu penugasan gagal | Tidak ada shift berubah, notifikasi palsu atau jadwal setengah jadi. |
| H01 | Dua jam jadwal dan dua jam absensi pada interval sama | Satu sesi dua jam setelah verifikasi. `PENDING` belum menjadi komponen bayar final. |
| H02 | Hari, proyek dan klasifikasi kalender berbeda | Seluruh contoh pada bab 6.4 cocok. Jam pertama tidak diulang per proyek. |
| H03 | Shift lintas tengah malam, cuti lintas bulan dan koreksi absensi | Menit tidak hilang atau berulang dan hari berbayar tidak dipotong sebagai mangkir. |
| H04 | Profil gaji atau pajak kosong, PPh sah nol | Kosong menjadi pengecualian. Nol sah tidak diganti persentase. |
| H05 | Bruto kategori A Rp20 juta, masa biasa | Rp1.800.000 pada asumsi bab 6.5. Uji terpisah untuk masa terakhir dan pegawai keluar. |
| H06 | Aturan BPJS berubah di periode berikutnya | Run lama dapat direproduksi dengan aturan lama. Run baru memakai versi efektif. |
| H07 | Absensi belum tersedia, scan hilang atau kerja di luar surat | Antrean klarifikasi aktif dan seluruh fakta dipertahankan. Tidak otomatis dianggap hadir penuh atau kehilangan upah. |
| H08 | Pembayaran satu pekerja ditolak bank | Hanya pembayaran terkait yang diulang. Pekerja lain tidak menerima dua kali. |
| H09 | Lembur dua proyek per pekerja, estimasi dan realisasi berbeda | Alokasi biaya cocok dengan komponen aktual dan estimasi tidak lagi menambah HPP aktual. |
| H10 | Revisi payroll setelah bayar | Ada penyesuaian terotorisasi dan jejak ke slip asal. Dokumen lama tidak ditimpa. |

## Lampiran C. Reproduksi dan keputusan sebelum peluncuran

### Paket bukti untuk Engineering

1. Ambil commit yang dicantumkan pada awal laporan. Jalankan pada database disposable dengan dependensi sesuai lockfile dan konfigurasi integrasi uji. Tes 11 menggunakan koneksi default, sehingga pastikan koneksi tersebut mengarah ke basis data uji. [manufacturingDeepDive.test.ts L708–750](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/tests/manufacturingDeepDive.test.ts#L708-L750) memeriksa hash, konvergensi dan makespan positif. Pemeriksaan tersebut belum menguji seluruh pergeseran downtime.
2. Jalankan `tests/manufacturingDeepDive.test.ts` dengan TypeScript runner yang sesuai. Bandingkan inisialisasi migrasi saja dengan migrasi dan skema procurement. Jalankan typecheck serta build terpisah. Catat versi Node, driver, SQLite dan skema.
3. Untuk kasus percabangan, kembangkan [manufacturingDeepDive.test.ts L531–628](https://github.com/eghyal/FHTBS-ERP/blob/f249f9cbbcae470ab20a16791bc48891301d47aa/tests/manufacturingDeepDive.test.ts#L531-L628) dengan operasi ketiga yang juga bergantung pada BOP-1. Gunakan satu SKU fisik, dua penerus konsumtif dan output 10. Periksa jumlah transfer keluar lintas tujuan. Simpan juga kasus kontrol yang tidak menghabiskan material.
4. Untuk kasus pengiriman, buat proyek uji 25 unit tanpa quotation, satu pelanggan contoh yang tidak terkait, anggaran Rp10 juta, satu wave target 10, nol WOT. Jalankan aksi pembuatan DO parsial dan invoice pada database lokal terpisah. Hasil sebelum perbaikan mengikuti 10 juta × 1,45 = 14,5 juta lalu tambahan 1,595 juta dari fallback 11% di jalur itu. Angka tersebut menjelaskan perilaku kode dan tidak disarankan sebagai aturan harga atau pajak. Setelah perbaikan, kedua perintah wajib berhenti tanpa efek samping.
5. Untuk kasus lembur, siapkan proyek dengan shift 8 jam dan minta tambahan 2 jam. Periksa perubahan proyek dan jumlah penugasan dalam transaksi yang sama. Pada skenario terpisah, masukkan pekerja terpetakan, jadwal approved dua jam dan absensi pending dua jam pada hari sama. Bandingkan keluaran sebelum dan sesudah verifikasi terhadap bab 6.
6. Untuk kasus GL, paksa database uji menolak satu jurnal material nonperiode. Bandingkan stok, movement, event, jurnal, status posting dan antrean pemulihan sebelum dan sesudahnya. Untuk kasus AR, jalankan skenario tanpa pajak dari A04 sampai UI, ledger dan reminder menampilkan saldo yang sama.

### Keputusan yang memerlukan pemilik bisnis

| Pemilik | Bawaan yang direkomendasikan | Keputusan yang perlu dipastikan |
|---|---|---|
| Engineering dan QC | WOT produk akhir utuh, tail sesuai target, tidak ada pemenuhan dari angka status | Daftar keluaran akhir, aturan set multi-SKU, resep split dan batas rework |
| Sales dan Logistics | Satu WOT per pengiriman minimum, POD per baris | Kontrak yang mengizinkan parsial, bukti penerimaan, toleransi, milestone dan cutoff |
| Finance | Tagih setelah penerimaan, DP pro rata tersedia, saldo tunggal | Ketentuan pajak, waktu pengakuan, retensi, bukti potong dan alokasi DP kontraktual |
| PPIC dan Production | Mingguan, mendesak 1–3 hari, jendela kunci 48 jam serta semua OWO yang sudah dikonfirmasi | Tenggat respons, urutan persetujuan, kapasitas kru minimum dan kondisi darurat |
| HRIS | Persetujuan digital per interval, verifikasi aktual, kalkulasi harian dan aturan berversi | Pola kerja, PKB, struktur upah, pembulatan menit, cutoff, aturan pengecualian dan hak koreksi |
| IT dan pemilik proses | Satu penulis transaksi per saldo, perubahan bertahap, lingkungan uji terisolasi | SHA deployment, hasil CI asli, rekonsiliasi, penanggung jawab pemulihan dan persetujuan pilot |

**Rekomendasi akhir.** Gunakan proyek 25 unit sebagai pilot terpadu. Buktikan 10 unit pertama dapat berangkat dan ditagih saat dua WOT lain masih berjalan. Kunci lembur untuk WOT kedua, geser ETA bahan dalam simulasi, dan pastikan surat tidak berubah tanpa keputusan. Kirim WOT sisa lima, rekonsiliasi piutang serta DP, lalu cocokkan menit aktual dengan slip dan biaya proyek. Peluncuran dapat dilanjutkan setelah kegagalan kritis ditutup dan jejak fisik serta nilai uang cocok pada sistem yang benar-benar akan dipakai.

