/**
 * KBBI-V Indonesian Dictionary, Morphological Affix, SymSpell & Bigram Prediction Engine
 * Grounded on: https://github.com/aryakdaniswara/kbbi-dataset-kbbi-v (112,651+ entries)
 * Architecture:
 * 1. Persistent SQLite storage (`kbbi_entries`, `kbbi_nonstandard_map`, `kbbi_fts` FTS5)
 * 2. Memory-resident SymSpell (edit-distance <= 2) + exact lexicon + colloquial/ASR phonetic map
 * 3. Indonesian morphological affix boundary repair (`di-`, `ke-`, `meN-`, `ber-`, `-nya`, `-kan`, `-i`, `-lah`)
 * 4. Bigram context scorer + ERP industrial vocabulary shield (<5ms utterance normalization)
 */

import fs from "fs";
import path from "path";
import Papa from "papaparse";
import db from "../db/database.ts";
import {
  INDOCOLLEX_SLANG_AND_REGIONAL_MAP,
  CODE_SWITCHING_ENGLISH_SHIELD,
  cleanSpokenFillersAndStutters,
  applyCodeSwitchingHybridAffixes,
  restoreIndonesianPunctuationAndCasing,
} from "./corpusEnhancerService.ts";

const KBBI_REPO = "aryakdaniswara/kbbi-dataset-kbbi-v";
const KBBI_CSV_URL = `https://raw.githubusercontent.com/${KBBI_REPO}/main/csv/kbbi_v.csv`;
const KBBI_DATA_DIR = path.resolve(process.cwd(), "data", "kbbi-v");
const KBBI_CSV_PATH = path.resolve(KBBI_DATA_DIR, "kbbi_v.csv");

export interface KbbiEngineStatus {
  ready: boolean;
  syncing: boolean;
  entryCount: number;
  nonStandardCount: number;
  inMemoryVocabSize: number;
  symSpellKeys: number;
  sourceRepo: string;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface KbbiRepairResult {
  rawText: string;
  repairedText: string;
  language: "id" | "en";
  changedCount: number;
  changedTokens: Array<{ from: string; to: string; reason: string }>;
  candidateHints: Array<{ token: string; suggestions: string[] }>;
  confidence: number;
}

// High-frequency everyday Indonesian words + connectors + verbs + nouns for commonness weighting
const CORE_INDONESIAN_FREQ_WORDS: Array<[string, number]> = [
  ["yang", 1000], ["dan", 990], ["di", 985], ["ke", 980], ["dari", 975], ["untuk", 970],
  ["dengan", 965], ["ini", 960], ["itu", 955], ["pada", 950], ["adalah", 945], ["akan", 940],
  ["sudah", 935], ["belum", 930], ["bisa", 925], ["dapat", 920], ["harus", 915], ["perlu", 910],
  ["tolong", 905], ["mohon", 900], ["kami", 895], ["kita", 890], ["saya", 885], ["anda", 880],
  ["mereka", 875], ["juga", 870], ["atau", 865], ["karena", 860], ["kalau", 855], ["jika", 850],
  ["agar", 845], ["supaya", 840], ["sedang", 835], ["telah", 830], ["oleh", 825], ["dalam", 820],
  ["atas", 815], ["tentang", 810], ["masih", 805], ["lagi", 800], ["hanya", 795], ["saja", 790],
  ["biar", 788], ["sama", 787], ["agar", 845], ["supaya", 840], ["sebelum", 786],
  ["tidak", 785], ["bukan", 780], ["jangan", 775], ["segera", 770], ["hari", 765], ["besok", 760],
  ["lusa", 755], ["minggu", 750], ["depan", 745], ["kemarin", 740], ["sekarang", 735], ["nanti", 730],
  ["semua", 725], ["setiap", 720], ["beberapa", 715], ["banyak", 710], ["kurang", 705], ["lebih", 700],
  ["baik", 695], ["benar", 690], ["tepat", 685], ["sesuai", 680], ["sama", 675], ["baru", 670],
  ["lama", 665], ["cepat", 660], ["lambat", 655], ["terlambat", 650], ["selesai", 645], ["lanjut", 640],
  ["mulai", 635], ["henti", 630], ["berhenti", 625], ["batal", 620], ["tunda", 615], ["tertunda", 610],
  ["terhambat", 605], ["kendala", 600], ["masalah", 595], ["risiko", 590], ["hambatan", 585],
  ["keputusan", 580], ["diputuskan", 575], ["disepakati", 570], ["disetujui", 565], ["setuju", 560],
  ["sepakat", 555], ["konfirmasi", 550], ["koordinasi", 545], ["periksa", 540], ["diperiksa", 535],
  ["cek", 530], ["dicek", 525], ["kirim", 520], ["dikirim", 515], ["kirimkan", 510], ["pengiriman", 505],
  ["terima", 500], ["diterima", 495], ["siapkan", 490], ["disiapkan", 485], ["buat", 480], ["dibuat", 475],
  ["buatkan", 470], ["perbarui", 465], ["diperbarui", 460], ["perbaiki", 455], ["diperbaiki", 450],
  ["selesaikan", 445], ["diselesaikan", 440], ["pastikan", 435], ["dipastikan", 430], ["tinjau", 425],
  ["ditinjau", 420], ["laporkan", 415], ["dilaporkan", 410], ["laporan", 405], ["jadwalkan", 400],
  ["dijadwalkan", 395], ["jadwal", 390], ["rencana", 385], ["target", 380], ["proyek", 375],
  ["produksi", 370], ["gudang", 365], ["stok", 360], ["persediaan", 355], ["bahan", 350],
  ["bahannya", 348], ["material", 345], ["barang", 340], ["mesin", 335], ["kualitas", 330],
  ["cacat", 325], ["rusak", 320], ["inspeksi", 315], ["pembelian", 310], ["pengadaan", 305],
  ["pemasok", 300], ["pelanggan", 295], ["penjualan", 290], ["penawaran", 285], ["pesanan", 280],
  ["faktur", 275], ["tagihan", 270], ["pembayaran", 265], ["keuangan", 260], ["anggaran", 255],
  ["biaya", 250], ["harga", 245], ["jumlah", 240], ["total", 235], ["bagian", 230], ["tim", 225],
  ["rapat", 220], ["catatan", 215], ["tindak", 210], ["prioritas", 205], ["penting", 200],
  ["mendesak", 195], ["darurat", 190], ["kritis", 185], ["aman", 180], ["lancar", 175],
  ["bagaimana", 170], ["mengapa", 165], ["kapan", 160], ["dimana", 155], ["siapa", 150],
  ["terima kasih", 145], ["selamat", 140], ["pagi", 135], ["siang", 130], ["sore", 125],
  ["malam", 120], ["senin", 118], ["selasa", 116], ["rabu", 114], ["kamis", 112],
  ["jumat", 110], ["sabtu", 108], ["akhir", 106], ["pekan", 104], ["bulan", 102], ["tahun", 100],
  ["sistem", 98], ["data", 96], ["dokumen", 94], ["lampiran", 92], ["persetujuan", 90],
  ["kebijakan", 88], ["prosedur", 86], ["standar", 84], ["izin", 82], ["analisis", 80],
  ["praktik", 78], ["metode", 76], ["nasihat", 74], ["aktivitas", 72], ["efektif", 70],
  ["efisien", 68], ["operasional", 66], ["kapasitas", 64], ["perubahan", 62], ["ubah", 60],
  ["ketersediaan", 58], ["tersedia", 56], ["kosong", 54], ["habis", 52], ["kurangnya", 50],
  ["keterlambatan", 48], ["perhatian", 46], ["tanggung", 44], ["jawab", 42], ["hasil", 40],
  ["hasilnya", 39], ["proses", 38], ["diproses", 37], ["tahap", 36], ["tahapan", 35],
  ["sebelum", 34], ["sesudah", 33], ["setelah", 32], ["selama", 31], ["antara", 30],
];

// Curated colloquial / chat / ASR misheard -> canonical KBBI-V mappings
const CURATED_NONSTANDARD_MAP: Record<string, string> = {
  // Common spoken colloquialisms & abbreviations
  gak: "tidak",
  ga: "tidak",
  nggak: "tidak",
  ngga: "tidak",
  enggak: "tidak",
  ndak: "tidak",
  tak: "tidak",
  udah: "sudah",
  sdh: "sudah",
  blm: "belum",
  blum: "belum",
  yg: "yang",
  dgn: "dengan",
  dg: "dengan",
  utk: "untuk",
  u: "untuk",
  krn: "karena",
  karna: "karena",
  kalo: "kalau",
  klo: "kalau",
  kl: "kalau",
  gimana: "bagaimana",
  gmn: "bagaimana",
  knp: "mengapa",
  kenapa: "mengapa",
  skrg: "sekarang",
  skg: "sekarang",
  bsk: "besok",
  bgt: "sangat",
  banget: "sangat",
  bkn: "bukan",
  jgn: "jangan",
  hrus: "harus",
  hrs: "harus",
  mhn: "mohon",
  tlg: "tolong",
  krm: "kirim",
  sblm: "sebelum",
  stlh: "sesudah",
  tsb: "tersebut",
  spt: "seperti",
  kyk: "seperti",
  kayak: "seperti",
  bbrp: "beberapa",
  brg: "barang",
  org: "orang",
  dlm: "dalam",
  dr: "dari",
  pd: "pada",
  tp: "tetapi",
  tapi: "tetapi",
  cm: "cuma",
  cuman: "hanya",
  aja: "saja",
  doang: "saja",
  emg: "memang",
  emang: "memang",
  bikin: "buat",
  bikinin: "buatkan",
  nyampe: "sampai",
  sampe: "sampai",
  liat: "lihat",
  ngeliat: "melihat",
  tau: "tahu",
  taunya: "tahunya",
  bilang: "katakan",
  pake: "pakai",
  dipake: "dipakai",
  make: "memakai",
  ngerti: "mengerti",
  paham: "paham",
  makasih: "terima kasih",
  trims: "terima kasih",
  makasi: "terima kasih",
  bpk: "bapak",
  pak: "bapak",
  bu: "ibu",
  mgg: "minggu",
  bln: "bulan",
  thn: "tahun",
  tgl: "tanggal",
  jam: "pukul",
  cepet: "cepat",
  cepetan: "lebih cepat",
  lambat: "lambat",
  telat: "terlambat",
  kasi: "beri",
  kasih: "beri",
  kasihin: "berikan",
  ngasih: "memberi",
  ngecek: "memeriksa",
  ngecekin: "memeriksakan",
  ngirim: "mengirim",
  ngirimin: "mengirimkan",
  nyiapin: "menyiapkan",
  nyelesain: "menyelesaikan",
  ngebantu: "membantu",
  bantuin: "bantu",
  nunggu: "menunggu",
  nanya: "bertanya",
  nanyain: "menanyakan",
  jawabannya: "jawabannya",
  kerjaan: "pekerjaan",
  kerjain: "kerjakan",
  dikerjain: "dikerjakan",
  dibenerin: "diperbaiki",
  benerin: "perbaiki",
  bener: "benar",
  betul: "benar",
  beres: "selesai",
  kelar: "selesai",
  beresin: "selesaikan",
  diberesin: "diselesaikan",
  // Official KBBI tidak baku -> baku pairs
  apotik: "apotek",
  analisa: "analisis",
  aktifitas: "aktivitas",
  atlit: "atlet",
  bis: "bus",
  cidera: "cedera",
  daftar: "daftar",
  detil: "detail",
  diagnosa: "diagnosis",
  efektip: "efektif",
  ekstrim: "ekstrem",
  faham: "paham",
  fikir: "pikir",
  frekwensi: "frekuensi",
  gizi: "gizi",
  hakekat: "hakikat",
  handal: "andal",
  hirarki: "hierarki",
  hutang: "utang",
  ijin: "izin",
  ijasah: "ijazah",
  ikhlas: "ikhlas",
  jadual: "jadwal",
  jendral: "jenderal",
  kwalitas: "kualitas",
  kwantitas: "kuantitas",
  karier: "karier",
  karir: "karier",
  kategori: "kategori",
  komplit: "komplet",
  konkrit: "konkret",
  kreatifitas: "kreativitas",
  legalisir: "legalisasi",
  lembab: "lembap",
  manajer: "manajer",
  menejer: "manajer",
  mengkonsumsi: "mengonsumsi",
  mengklarifikasi: "mengklasifikasi",
  merubah: "mengubah",
  rubah: "ubah",
  metoda: "metode",
  nasehat: "nasihat",
  obyek: "objek",
  obyektif: "objektif",
  omset: "omzet",
  otomatis: "otomatis",
  pasca: "pasca",
  peduli: "peduli",
  perduli: "peduli",
  praktek: "praktik",
  prosentase: "persentase",
  persen: "persen",
  resiko: "risiko",
  sistim: "sistem",
  standart: "standar",
  standardisasi: "standardisasi",
  standarisasi: "standardisasi",
  subyek: "subjek",
  subyektif: "subjektif",
  tehnik: "teknik",
  tekhnik: "teknik",
  tehnologi: "teknologi",
  terimakasih: "terima kasih",
  terlanjur: "telanjur",
  terpercaya: "tepercaya",
  verifikasi: "verifikasi",
  zaman: "zaman",
  jaman: "zaman",
  // Common ASR / Whisper phonetic typos in Indonesian
  bahanya: "bahannya",
  barangya: "barangnya",
  stokya: "stoknya",
  laporanya: "laporannya",
  hasilnyaa: "hasilnya",
  produksinyaa: "produksinya",
  proyekya: "proyeknya",
  rencananya: "rencananya",
  jadwalkn: "jadwalkan",
  selesaikn: "selesaikan",
  kirimkn: "kirimkan",
  pastikn: "pastikan",
  perbaikin: "perbaiki",
  diperbaikin: "diperbaiki",
  diselesain: "diselesaikan",
  disiapin: "disiapkan",
  dipastiin: "dipastikan",
  // Extended IndoCollex colloquial & NusaX regional expressions
  ...INDOCOLLEX_SLANG_AND_REGIONAL_MAP,
};

// Space-separated ASR split pairs -> unified Indonesian word
const SPLIT_COMPOUND_FIXES: Array<[RegExp, string]> = [
  [/\bdi\s+(kirim|kirimkan|periksa|cek|setujui|sepakati|putuskan|buat|buatkan|proses|tunda|batalkan|jadwalkan|selesaikan|pastikan|perbarui|perbaiki|laporkan|tinjau|konfirmasi|terima|siapkan|tutup|buka|ubah|hitung|beli|pesan|ambil|antar|simpan|catat|revisi|evaluasi|lanjutkan)\b/gi, "di$1"],
  [/\bke\s+(bijakan|putusan|butuhan|kurangan|lebihan|terlambatan|tersediaan|salahan|giatan|adaan|majuan|sepakatan)\b/gi, "ke$1"],
  [/\bse\s+(gera|belum|sudah|telah|suai|mua|tiap|cara|lanjutnya|mentara|karang|baiknya|penuhnya)\b/gi, "se$1"],
  [/\bter\s+(lambat|tunda|hambat|sedia|capai|jadi|kait|masuk|utama|baru|akhir|buka|tutup|ima|penuhi|lihat|catat)\b/gi, "ter$1"],
  [/\b([a-z]{3,16})\s+nya\b/gi, "$1nya"],
  [/\b(tolong|mohon|segera|harus|akan|bisa|dapat)\s+([a-z]{3,14})\s+kan\b/gi, "$1 $2kan"],
  [/\bterima\s*kasih\b/gi, "terima kasih"],
  [/\btindak\s*lanjut\b/gi, "tindak lanjut"],
];

// High-probability Indonesian bigrams for context scoring & next-word disambiguation
const INDONESIAN_BIGRAMS: Record<string, Set<string>> = {
  stok: new Set(["bahan", "bahannya", "barang", "gudang", "material", "habis", "kurang", "aman", "tersedia"]),
  bahan: new Set(["baku", "material", "habis", "kurang", "tambahan", "utama"]),
  tolong: new Set(["periksa", "dicek", "kirim", "kirimkan", "siapkan", "pastikan", "perbaiki", "selesaikan", "jadwalkan", "konfirmasi", "perbarui", "buatkan"]),
  mohon: new Set(["segera", "konfirmasi", "periksa", "bantu", "disiapkan", "diperiksa", "ditindaklanjuti", "persetujuan"]),
  segera: new Set(["kirim", "dikirim", "periksa", "diperiksa", "selesaikan", "diselesaikan", "diproses", "ditindaklanjuti", "konfirmasi"]),
  perlu: new Set(["diperiksa", "disiapkan", "dipastikan", "diperbarui", "segera", "koordinasi", "persetujuan", "tindak"]),
  harus: new Set(["segera", "selesai", "diselesaikan", "dikirim", "diperiksa", "sesuai", "tepat"]),
  terima: new Set(["kasih", "barang", "pesanan", "laporan"]),
  tindak: new Set(["lanjut", "lanjutnya", "lanjuti"]),
  minggu: new Set(["depan", "ini", "lalu"]),
  hari: new Set(["ini", "besok", "senin", "selasa", "rabu", "kamis", "jumat", "sabtu"]),
  akhir: new Set(["pekan", "minggu", "bulan", "tahun"]),
  tepat: new Set(["waktu", "sasaran", "jumlah"]),
  keputusan: new Set(["akhir", "bersama", "rapat", "resmi", "disepakati"]),
  kendala: new Set(["produksi", "pengiriman", "bahan", "mesin", "kualitas", "utama", "teknis"]),
  jadwal: new Set(["produksi", "pengiriman", "rapat", "pemeliharaan", "inspeksi"]),
  pesanan: new Set(["pembelian", "pelanggan", "masuk", "tertunda", "selesai"]),
  laporan: new Set(["keuangan", "produksi", "inspeksi", "stok", "harian", "mingguan"]),
};

// Protected uppercase acronyms, ERP identifiers, and code-switched English business vocabulary
const PROTECTED_ERP_TOKENS = new Set([
  "erp", "bom", "bop", "ppic", "mrp", "wot", "qc", "qa", "grn", "ncr", "sop", "sku",
  "hpp", "ar", "ap", "po", "pr", "so", "do", "sj", "ntp", "hr", "hris", "kpi", "sla", "ui",
  "api", "pdf", "csv", "ok", "oke", "acc", "pic", "update", "meeting", "deadline",
  "eod", "asap", "ipqc", "oee", "cad", "isa", "mes", "fifo", "fefo", "gl", "vat", "ppn",
  "pph", "npwp", "skb", "spv", "ceo", "cfo", "cto", "bod", "ops", "wib", "wita", "wit",
  ...CODE_SWITCHING_ENGLISH_SHIELD,
]);

const ID_STOPWORDS = new Set([
  "yang", "dan", "di", "ke", "dari", "untuk", "dengan", "pada", "adalah", "akan",
  "sudah", "belum", "bisa", "dapat", "harus", "perlu", "tolong", "mohon", "kami",
  "kita", "saya", "anda", "mereka", "ini", "itu", "juga", "atau", "karena", "kalau",
  "jika", "agar", "supaya", "sedang", "telah", "oleh", "dalam", "atas", "tentang",
  "masih", "lagi", "hanya", "saja", "bahwa", "tidak", "bukan", "jangan", "segera",
  "besok", "lusa", "minggu", "hari", "depan", "gudang", "stok", "bahan", "kirim",
]);

const EN_STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "have", "will", "would",
  "could", "should", "about", "there", "their", "they", "them", "been", "were",
  "what", "when", "where", "which", "your", "into", "just", "like", "also", "then",
  "than", "some", "more", "very", "please", "need", "want", "today", "tomorrow",
]);

// In-memory fast indices
const canonicalWords = new Set<string>();
const wordFreq = new Map<string, number>();
const nonStandardMap = new Map<string, string>();
const symSpellDeletes = new Map<string, string[]>();

let engineInitialized = false;
let engineSyncing = false;
let initPromise: Promise<void> | null = null;
let lastSyncError: string | null = null;
let lastSyncedAt: string | null = null;

function generateDeletes(word: string, maxDist: number, out: Set<string>, depth = 0): void {
  if (depth >= maxDist || word.length <= 2) return;
  for (let i = 0; i < word.length; i++) {
    const del = word.slice(0, i) + word.slice(i + 1);
    if (del.length >= 2 && !out.has(del)) {
      out.add(del);
      if (depth + 1 < maxDist && word.length <= 12) {
        generateDeletes(del, maxDist, out, depth + 1);
      }
    }
  }
}

function addWordToMemoryIndex(word: string, freq: number): void {
  const clean = word.trim().toLowerCase();
  if (!clean || clean.length < 2 || clean.length > 26 || !/^[a-z-]+$/.test(clean)) return;

  canonicalWords.add(clean);
  const prevFreq = wordFreq.get(clean) || 0;
  const effectiveFreq = Math.max(freq, prevFreq);
  if (freq > prevFreq) wordFreq.set(clean, freq);

  // Only generate SymSpell deletes for common/core single words (prevents multi-hundred-MB heap bloat on 112k+ entries)
  if (
    effectiveFreq >= 25 &&
    !clean.includes("-") &&
    clean.length >= 3 &&
    clean.length <= 15 &&
    symSpellDeletes.size < 180_000
  ) {
    const maxDist = clean.length <= 9 && effectiveFreq >= 35 ? 2 : 1;
    const deletes = new Set<string>();
    generateDeletes(clean, maxDist, deletes);
    for (const del of deletes) {
      let bucket = symSpellDeletes.get(del);
      if (!bucket) {
        bucket = [clean];
        symSpellDeletes.set(del, bucket);
      } else if (bucket.length < 12 && !bucket.includes(clean)) {
        bucket.push(clean);
      }
    }
  }
}

function damerauLevenshtein(a: string, b: string): number {
  const alen = a.length;
  const blen = b.length;
  if (alen === 0) return blen;
  if (blen === 0) return alen;
  if (Math.abs(alen - blen) > 3) return 4;

  const d: number[][] = Array.from({ length: alen + 1 }, () => new Array(blen + 1).fill(0));
  for (let i = 0; i <= alen; i++) d[i][0] = i;
  for (let j = 0; j <= blen; j++) d[0][j] = j;

  for (let i = 1; i <= alen; i++) {
    for (let j = 1; j <= blen; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, d[i - 2][j - 2] + cost);
      }
      d[i][j] = val;
    }
  }
  return d[alen][blen];
}

function phoneticKeyId(word: string): string {
  return word
    .toLowerCase()
    .replace(/([a-z])\1+/g, "$1")
    .replace(/sy/g, "s")
    .replace(/kh/g, "k")
    .replace(/ph/g, "f")
    .replace(/[fv]/g, "p")
    .replace(/z/g, "j")
    .replace(/q/g, "k")
    .replace(/c(?=[ei])/g, "s")
    .replace(/c/g, "k")
    .replace(/y/g, "i");
}

function isValidIndonesianAffixedForm(word: string): boolean {
  const w = word.toLowerCase();
  if (canonicalWords.has(w)) return true;

  // Strip enclitics (-nya, -lah, -kah, -pun, -ku, -mu)
  const bases: string[] = [w];
  const cliticMatch = w.match(/^(.{3,})(nya|lah|kah|pun|ku|mu)$/);
  if (cliticMatch) bases.push(cliticMatch[1]);

  for (const b of bases) {
    if (canonicalWords.has(b)) return true;
    // Strip common prefixes & suffixes
    const stripped = [
      b.replace(/^(di|ke|se|ter|ber|be|per|pe|me|mem|men|meng|meny)/, ""),
      b.replace(/(kan|an|i)$/, ""),
      b
        .replace(/^(di|ke|se|ter|ber|be|per|pe|me|mem|men|meng|meny)/, "")
        .replace(/(kan|an|i)$/, ""),
    ];
    for (const s of stripped) {
      if (s.length >= 3 && canonicalWords.has(s)) return true;
    }
    // Reduplication (e.g. barang-barang, masing-masing, secepat-cepatnya)
    if (b.includes("-")) {
      const parts = b.split("-");
      if (parts.length === 2 && (parts[0] === parts[1] || canonicalWords.has(parts[0]) || canonicalWords.has(parts[1]))) {
        return true;
      }
    }
  }
  return false;
}

function seedCoreLexiconToMemoryAndDb(): void {
  for (const [w, score] of CORE_INDONESIAN_FREQ_WORDS) {
    addWordToMemoryIndex(w, score);
  }
  for (const term of PROTECTED_ERP_TOKENS) {
    canonicalWords.add(term);
  }
  for (const [bad, good] of Object.entries(CURATED_NONSTANDARD_MAP)) {
    nonStandardMap.set(bad, good);
    for (const part of good.split(/\s+/)) {
      addWordToMemoryIndex(part, 120);
    }
  }

  try {
    const upsertEntry = db.prepare(
      `INSERT OR IGNORE INTO kbbi_entries (lemma, root_word, pos_tags, non_standard_forms, definition_short, freq_score)
       VALUES (?, ?, 'core', '', 'Core Indonesian lexicon', ?)`,
    );
    const upsertMap = db.prepare(
      `INSERT OR IGNORE INTO kbbi_nonstandard_map (nonstandard, canonical, source)
       VALUES (?, ?, 'CURATED_CORE')`,
    );
    const tx = db.transaction(() => {
      for (const [w, score] of CORE_INDONESIAN_FREQ_WORDS) {
        upsertEntry.run(w, w, score);
      }
      for (const [bad, good] of Object.entries(CURATED_NONSTANDARD_MAP)) {
        upsertMap.run(bad, good);
      }
    });
    tx();
  } catch (err) {
    console.warn("[KBBI] Core seed notice:", (err as Error)?.message);
  }
}

async function loadSqliteLexiconIntoMemoryAsync(): Promise<number> {
  let loaded = 0;
  const BATCH_SIZE = 4000;
  try {
    const entryBatchStmt = db.prepare(
      "SELECT rowid AS _rid, lemma, freq_score FROM kbbi_entries WHERE rowid > ? ORDER BY rowid ASC LIMIT ?",
    );
    let lastEntryRowId = 0;
    while (true) {
      const rows = entryBatchStmt.all(lastEntryRowId, BATCH_SIZE) as Array<{
        _rid: number;
        lemma: string;
        freq_score: number;
      }>;
      if (rows.length === 0) break;
      for (const row of rows) {
        addWordToMemoryIndex(row.lemma, row.freq_score || 10);
        loaded++;
        lastEntryRowId = row._rid;
      }
      if (rows.length < BATCH_SIZE) break;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    const mapBatchStmt = db.prepare(
      "SELECT rowid AS _rid, nonstandard, canonical FROM kbbi_nonstandard_map WHERE rowid > ? ORDER BY rowid ASC LIMIT ?",
    );
    let lastMapRowId = 0;
    while (true) {
      const rows = mapBatchStmt.all(lastMapRowId, BATCH_SIZE) as Array<{
        _rid: number;
        nonstandard: string;
        canonical: string;
      }>;
      if (rows.length === 0) break;
      for (const m of rows) {
        if (m.nonstandard && m.canonical && !CURATED_NONSTANDARD_MAP[m.nonstandard]) {
          nonStandardMap.set(m.nonstandard.toLowerCase(), m.canonical.toLowerCase());
        }
        lastMapRowId = m._rid;
      }
      if (rows.length < BATCH_SIZE) break;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    const meta = db
      .prepare("SELECT last_synced_at, last_error FROM kbbi_sync_meta WHERE id = 'KBBI_V'")
      .get() as { last_synced_at?: string; last_error?: string } | undefined;
    if (meta?.last_synced_at) lastSyncedAt = meta.last_synced_at;
    if (meta?.last_error) lastSyncError = meta.last_error;
  } catch (err) {
    console.warn("[KBBI] SQLite load notice:", (err as Error)?.message);
  }
  return loaded;
}

function normalizeKbbiHeadword(raw: string): string {
  return String(raw || "")
    .replace(/\(\d+\)/g, "")
    .replace(/[()]/g, "")
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export async function syncKbbiVFromGitHub(force = false): Promise<{
  success: boolean;
  entryCount: number;
  nonStandardCount: number;
  error?: string;
}> {
  if (engineSyncing) {
    const countRow = db.prepare("SELECT COUNT(*) as c FROM kbbi_entries").get() as { c: number };
    const mapRow = db.prepare("SELECT COUNT(*) as c FROM kbbi_nonstandard_map").get() as { c: number };
    return { success: true, entryCount: countRow.c, nonStandardCount: mapRow.c };
  }

  const metaRow = db
    .prepare("SELECT status FROM kbbi_sync_meta WHERE id = 'KBBI_V'")
    .get() as { status?: string } | undefined;
  const existingCount = (db.prepare("SELECT COUNT(*) as c FROM kbbi_entries").get() as { c: number })?.c || 0;
  if (!force && existingCount >= 50000 && metaRow?.status === "READY_V2") {
    const mapCount = (db.prepare("SELECT COUNT(*) as c FROM kbbi_nonstandard_map").get() as { c: number })?.c || 0;
    return { success: true, entryCount: existingCount, nonStandardCount: mapCount };
  }

  engineSyncing = true;
  lastSyncError = null;

  try {
    if (!fs.existsSync(KBBI_DATA_DIR)) {
      fs.mkdirSync(KBBI_DATA_DIR, { recursive: true });
    }

    let csvContent = "";
    if (!force && fs.existsSync(KBBI_CSV_PATH) && fs.statSync(KBBI_CSV_PATH).size > 5_000_000) {
      csvContent = await fs.promises.readFile(KBBI_CSV_PATH, "utf8");
    } else {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(KBBI_CSV_URL, { signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) {
        throw new Error(`GitHub KBBI-V fetch failed (${res.status})`);
      }
      csvContent = await res.text();
    }

    const parsed = Papa.parse<Record<string, string>>(csvContent, {
      header: true,
      skipEmptyLines: true,
    });

    const entryMap = new Map<
      string,
      {
        lemma: string;
        rootWord: string;
        posTags: Set<string>;
        nonStandards: Set<string>;
        variants: Set<string>;
        derived: Set<string>;
        compounds: Set<string>;
        defShort: string;
        freq: number;
      }
    >();
    const nonStdPairs = new Map<string, string>();

    for (const row of parsed.data) {
      const lemma = normalizeKbbiHeadword(row.key || row.nama || "");
      if (!lemma || lemma.startsWith("-") || lemma.length > 64) continue;

      const rootWord = normalizeKbbiHeadword(row.kata_dasar || "");
      const pos = String(row.kelas || "").trim();
      const nonStdRaw = String(row.bentuk_tidak_baku || "").trim();
      const varRaw = String(row.varian || "").trim();
      const derivedRaw = String(row.kata_turunan || "").trim();
      const compoundRaw = String(row.gabungan_kata || "").trim();
      const defShort = String(row.submakna || "").trim().slice(0, 220);

      let rec = entryMap.get(lemma);
      if (!rec) {
        rec = {
          lemma,
          rootWord,
          posTags: new Set(),
          nonStandards: new Set(),
          variants: new Set(),
          derived: new Set(),
          compounds: new Set(),
          defShort,
          freq: lemma.includes(" ") ? 10 : 25,
        };
        entryMap.set(lemma, rec);
      }

      if (pos) rec.posTags.add(pos);
      if (!rec.defShort && defShort) rec.defShort = defShort;
      if (derivedRaw) {
        rec.freq += 15;
        for (const d of derivedRaw.split(/[;,]/)) {
          const dt = normalizeKbbiHeadword(d);
          if (dt && !dt.startsWith("-")) {
            rec.derived.add(dt);
            if (!entryMap.has(dt) && !dt.includes(" ")) {
              entryMap.set(dt, {
                lemma: dt,
                rootWord: lemma,
                posTags: new Set(),
                nonStandards: new Set(),
                variants: new Set(),
                derived: new Set(),
                compounds: new Set(),
                defShort: `Kata turunan dari ${lemma}`,
                freq: 20,
              });
            }
          }
        }
      }

      if (nonStdRaw) {
        for (const ns of nonStdRaw.split(/[;,]/)) {
          const cleanNs = normalizeKbbiHeadword(ns);
          if (cleanNs && cleanNs !== lemma && !cleanNs.includes(" ")) {
            rec.nonStandards.add(cleanNs);
            if (!CURATED_NONSTANDARD_MAP[cleanNs]) {
              nonStdPairs.set(cleanNs, lemma);
            }
          }
        }
      }

      if (varRaw) {
        for (const v of varRaw.split(/[;,]/)) {
          const cv = normalizeKbbiHeadword(v);
          if (cv) rec.variants.add(cv);
        }
      }

      if (compoundRaw) {
        for (const c of compoundRaw.split(/[;,]/)) {
          const cc = normalizeKbbiHeadword(c);
          if (cc) rec.compounds.add(cc);
        }
      }
    }

    // Boost core words
    for (const [cw, score] of CORE_INDONESIAN_FREQ_WORDS) {
      const existing = entryMap.get(cw);
      if (existing) existing.freq = Math.max(existing.freq, score);
    }

    const insertEntry = db.prepare(
      `INSERT OR REPLACE INTO kbbi_entries
       (lemma, root_word, pos_tags, non_standard_forms, variants, derived_words, compounds, definition_short, freq_score)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertNonStd = db.prepare(
      `INSERT OR IGNORE INTO kbbi_nonstandard_map (nonstandard, canonical, source)
       VALUES (?, ?, 'KBBI_V')`,
    );

    const tx = db.transaction(() => {
      db.exec("DELETE FROM kbbi_entries;");
      for (const rec of entryMap.values()) {
        insertEntry.run(
          rec.lemma,
          rec.rootWord,
          Array.from(rec.posTags).join(", ").slice(0, 120),
          Array.from(rec.nonStandards).join(", ").slice(0, 240),
          Array.from(rec.variants).join(", ").slice(0, 240),
          Array.from(rec.derived).join(", ").slice(0, 360),
          Array.from(rec.compounds).join(", ").slice(0, 360),
          rec.defShort,
          rec.freq,
        );
      }
      for (const [ns, canon] of nonStdPairs.entries()) {
        insertNonStd.run(ns, canon);
      }
    });
    tx();

    // Populate FTS5 table cleanly
    try {
      db.exec("DELETE FROM kbbi_fts;");
      db.exec(`
        INSERT INTO kbbi_fts (lemma, root_word, non_standard_forms, definition_short)
        SELECT lemma, root_word, non_standard_forms, definition_short FROM kbbi_entries;
      `);
    } catch (ftsErr) {
      console.warn("[KBBI] FTS5 index rebuild notice:", (ftsErr as Error)?.message);
    }

    // Refresh memory index
    for (const rec of entryMap.values()) {
      if (!rec.lemma.includes(" ")) {
        addWordToMemoryIndex(rec.lemma, rec.freq);
      }
    }
    for (const [ns, canon] of nonStdPairs.entries()) {
      if (!CURATED_NONSTANDARD_MAP[ns]) {
        nonStandardMap.set(ns, canon);
      }
    }

    const totalEntries = (db.prepare("SELECT COUNT(*) as c FROM kbbi_entries").get() as { c: number }).c;
    const totalNonStd = (db.prepare("SELECT COUNT(*) as c FROM kbbi_nonstandard_map").get() as { c: number }).c;
    lastSyncedAt = new Date().toISOString();

    db.prepare(
      `INSERT OR REPLACE INTO kbbi_sync_meta (id, source_repo, entry_count, nonstandard_count, status, last_error, last_synced_at)
       VALUES ('KBBI_V', ?, ?, ?, 'READY_V2', NULL, ?)`,
    ).run(KBBI_REPO, totalEntries, totalNonStd, lastSyncedAt);

    console.log(
      `[KBBI-V] Synced ${totalEntries.toLocaleString()} entries & ${totalNonStd.toLocaleString()} non-standard mappings (${symSpellDeletes.size.toLocaleString()} SymSpell keys).`,
    );
    return { success: true, entryCount: totalEntries, nonStandardCount: totalNonStd };
  } catch (err: any) {
    lastSyncError = err?.message || "KBBI-V sync error";
    console.warn("[KBBI-V] Sync deferred/fallback to core lexicon:", lastSyncError);
    try {
      const totalEntries = (db.prepare("SELECT COUNT(*) as c FROM kbbi_entries").get() as { c: number })?.c || 0;
      const totalNonStd = (db.prepare("SELECT COUNT(*) as c FROM kbbi_nonstandard_map").get() as { c: number })?.c || 0;
      db.prepare(
        `INSERT OR REPLACE INTO kbbi_sync_meta (id, source_repo, entry_count, nonstandard_count, status, last_error, last_synced_at)
         VALUES ('KBBI_V', ?, ?, ?, 'CORE_FALLBACK', ?, CURRENT_TIMESTAMP)`,
      ).run(KBBI_REPO, totalEntries, totalNonStd, lastSyncError);
    } catch {}
    return {
      success: false,
      entryCount: canonicalWords.size,
      nonStandardCount: nonStandardMap.size,
      error: lastSyncError || undefined,
    };
  } finally {
    engineSyncing = false;
  }
}

export async function initKbbiEngine(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    seedCoreLexiconToMemoryAndDb();
    engineInitialized = true;
    const loadedCount = await loadSqliteLexiconIntoMemoryAsync();
    const metaStatus = (
      db.prepare("SELECT status FROM kbbi_sync_meta WHERE id = 'KBBI_V'").get() as { status?: string } | undefined
    )?.status;
    console.log(
      `[KBBI-V] In-memory lexicon hydrated (${loadedCount.toLocaleString()} DB entries, ${canonicalWords.size.toLocaleString()} active tokens, ${symSpellDeletes.size.toLocaleString()} SymSpell keys).`,
    );
    if (
      process.env.KBBI_BACKGROUND_SYNC !== "false" &&
      (loadedCount < 50000 || metaStatus !== "READY_V2")
    ) {
      // Background non-blocking GitHub sync for full 112k KBBI-V dataset
      syncKbbiVFromGitHub(metaStatus !== "READY_V2").catch(() => {});
    }
  })();
  return initPromise;
}

export function getKbbiEngineStatus(): KbbiEngineStatus {
  let dbCount = 0;
  let nonStdCount = 0;
  try {
    dbCount = (db.prepare("SELECT COUNT(*) as c FROM kbbi_entries").get() as { c: number })?.c || 0;
    nonStdCount = (db.prepare("SELECT COUNT(*) as c FROM kbbi_nonstandard_map").get() as { c: number })?.c || 0;
  } catch {}
  return {
    ready: engineInitialized,
    syncing: engineSyncing,
    entryCount: dbCount,
    nonStandardCount: nonStdCount,
    inMemoryVocabSize: canonicalWords.size,
    symSpellKeys: symSpellDeletes.size,
    sourceRepo: `https://github.com/${KBBI_REPO}`,
    lastSyncedAt,
    lastError: lastSyncError,
  };
}

export function searchKbbiDictionary(query: string, limit = 15): Array<{
  lemma: string;
  root_word: string;
  pos_tags: string;
  non_standard_forms: string;
  definition_short: string;
}> {
  const clean = String(query || "").trim().toLowerCase();
  if (!clean) return [];

  try {
    const ftsQuery = clean.replace(/["'*]/g, "").split(/\s+/).filter(Boolean).map((t) => `${t}*`).join(" ");
    if (ftsQuery) {
      const ftsRows = db
        .prepare(
          `SELECT e.lemma, e.root_word, e.pos_tags, e.non_standard_forms, e.definition_short
           FROM kbbi_fts f
           JOIN kbbi_entries e ON e.lemma = f.lemma
           WHERE kbbi_fts MATCH ?
           ORDER BY e.freq_score DESC
           LIMIT ?`,
        )
        .all(ftsQuery, Math.min(50, Math.max(1, limit))) as any[];
      if (ftsRows.length > 0) return ftsRows;
    }
  } catch {}

  return db
    .prepare(
      `SELECT lemma, root_word, pos_tags, non_standard_forms, definition_short
       FROM kbbi_entries
       WHERE lemma LIKE ? OR non_standard_forms LIKE ?
       ORDER BY freq_score DESC
       LIMIT ?`,
    )
    .all(`${clean}%`, `%${clean}%`, Math.min(50, Math.max(1, limit))) as any[];
}

export function detectSpokenLanguage(text: string): "id" | "en" {
  const tokens = String(text || "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return "id";

  let idHits = 0;
  let enHits = 0;
  for (const t of tokens) {
    if (ID_STOPWORDS.has(t) || nonStandardMap.has(t)) idHits += 2;
    else if (/^(di|ke|se|me|mem|men|meng|meny|ber|ter|pe).*(kan|i|nya)?$/.test(t) && t.length >= 5) idHits += 1;
    else if (canonicalWords.has(t) && !EN_STOPWORDS.has(t)) idHits += 1;

    if (EN_STOPWORDS.has(t)) enHits += 2;
  }

  return enHits > idHits * 1.25 ? "en" : "id";
}

function getSymSpellCandidates(
  token: string,
  prevToken: string | null,
  contextWords: Set<string>,
  limit = 5,
): Array<{ word: string; distance: number; score: number }> {
  const lower = token.toLowerCase();
  const candidates = new Map<string, number>();

  const checkCandidate = (cand: string) => {
    if (Math.abs(cand.length - lower.length) > 2) return;
    const dist = damerauLevenshtein(lower, cand);
    if (dist <= 2) {
      const prev = candidates.get(cand);
      if (prev === undefined || dist < prev) candidates.set(cand, dist);
    }
  };

  // Exact deletes of input token
  const inputDeletes = new Set<string>([lower]);
  generateDeletes(lower, lower.length <= 11 ? 2 : 1, inputDeletes);

  for (const del of inputDeletes) {
    if (canonicalWords.has(del)) checkCandidate(del);
    const hits = symSpellDeletes.get(del);
    if (hits) {
      for (const h of hits) checkCandidate(h);
    }
  }

  const inputPhonetic = phoneticKeyId(lower);
  const prevBigramSet = prevToken ? INDONESIAN_BIGRAMS[prevToken] : undefined;

  return Array.from(candidates.entries())
    .map(([word, distance]) => {
      const freq = wordFreq.get(word) || 10;
      let score = (3 - distance) * 500 + Math.log1p(freq) * 45;
      if (phoneticKeyId(word) === inputPhonetic) score += 220;
      if (word[0] === lower[0]) score += 45;
      if (prevBigramSet?.has(word)) score += 320;
      if (contextWords.has(word)) score += 180;
      return { word, distance, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/**
 * Predicts top next-word / completion candidates for partial Indonesian utterances
 */
export function predictIndonesianNextWords(prefixText: string, limit = 5): string[] {
  const words = String(prefixText || "")
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return ["tolong", "mohon", "hari", "besok", "terima kasih"];

  const last = words[words.length - 1];
  const prev = words.length >= 2 ? words[words.length - 2] : "";
  const results: string[] = [];

  if (INDONESIAN_BIGRAMS[last]) {
    for (const next of INDONESIAN_BIGRAMS[last]) {
      results.push(next);
      if (results.length >= limit) return results;
    }
  }

  if (last.length >= 2) {
    const prefixHits = searchKbbiDictionary(last, limit * 2);
    for (const row of prefixHits) {
      if (!results.includes(row.lemma) && row.lemma !== last) {
        results.push(row.lemma);
        if (results.length >= limit) break;
      }
    }
  }

  if (results.length === 0 && prev && INDONESIAN_BIGRAMS[prev]) {
    for (const next of INDONESIAN_BIGRAMS[prev]) {
      if (next.startsWith(last[0])) results.push(next);
    }
  }

  return results.slice(0, limit);
}

/**
 * Repairs Indonesian spoken/ASR text using KBBI-V lexicon, affix merger, slang normalization, and SymSpell
 */
export function repairIndonesianSentenceWithKbbi(
  rawText: string,
  options?: {
    preferredLanguage?: "id" | "en";
    contextWords?: string[];
    protectedNames?: string[];
  },
): KbbiRepairResult {
  const raw = String(rawText || "").replace(/\s+/g, " ").trim();
  if (!raw) {
    return {
      rawText: "",
      repairedText: "",
      language: options?.preferredLanguage || "id",
      changedCount: 0,
      changedTokens: [],
      candidateHints: [],
      confidence: 1,
    };
  }

  if (!engineInitialized) {
    seedCoreLexiconToMemoryAndDb();
    engineInitialized = true;
  }

  const detectedLang = detectSpokenLanguage(raw);
  const language = options?.preferredLanguage === "en" && detectedLang === "en" ? "en" : detectedLang;

  // If pure English utterance, preserve English words & just normalize spacing/capitalization
  if (language === "en" && options?.preferredLanguage === "en") {
    const cleanEn = raw.charAt(0).toUpperCase() + raw.slice(1);
    return {
      rawText: raw,
      repairedText: /[.!?]$/.test(cleanEn) ? cleanEn : `${cleanEn}.`,
      language: "en",
      changedCount: 0,
      changedTokens: [],
      candidateHints: [],
      confidence: 0.95,
    };
  }

  const protectedSet = new Set<string>([
    ...PROTECTED_ERP_TOKENS,
    ...(options?.protectedNames || []).flatMap((n) => n.toLowerCase().split(/\s+/)),
  ]);
  const contextSet = new Set<string>(
    (options?.contextWords || []).flatMap((w) =>
      w
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/),
    ),
  );

  // Pass 1: Spoken filler & stutter cleanup + multi-word colloquial idioms (IndoCollex)
  const changedTokens: Array<{ from: string; to: string; reason: string }> = [];
  const fillerClean = cleanSpokenFillersAndStutters(raw);
  let working = fillerClean.text || raw;
  changedTokens.push(...fillerClean.changes);

  // Pass 2: Indonesian-English code-switching hybrid affix formatting (`di review` -> `di-review`, `budget nya` -> `budget-nya`)
  const codeSwitchPass = applyCodeSwitchingHybridAffixes(working);
  working = codeSwitchPass.text;
  changedTokens.push(...codeSwitchPass.changes);

  // Pass 3: Affix & split-word repair (`di kirim` -> `dikirim`, `stok nya` -> `stoknya`)
  for (const [regex, replacement] of SPLIT_COMPOUND_FIXES) {
    const before = working;
    working = working.replace(regex, replacement);
    if (before !== working) {
      changedTokens.push({ from: "split-affix", to: replacement, reason: "KBBI affix join" });
    }
  }

  // Pass 4: Token-by-token IndoCollex + KBBI-V normalization + SymSpell correction (respecting ID-EN code-switching shield)
  const rawParts = working.split(/\s+/);
  const repairedParts: string[] = [];
  const candidateHints: Array<{ token: string; suggestions: string[] }> = [];
  let prevCleanToken: string | null = null;

  for (let i = 0; i < rawParts.length; i++) {
    const part = rawParts[i];
    const match = part.match(/^([^A-Za-z0-9@#-]*)(.+?)([^A-Za-z0-9]*)$/);
    if (!match) {
      repairedParts.push(part);
      continue;
    }

    const [, leadPunct, core, trailPunct] = match;
    const lower = core.toLowerCase();

    // Preserve mentions, codes, numbers, uppercase acronyms, hyphenated hybrid code-switch words, URLs
    if (
      core.startsWith("@") ||
      core.startsWith("#") ||
      /\d/.test(core) ||
      /^[A-Z]{2,8}(?:-[A-Z0-9]+)?$/.test(core) ||
      /^(?:di|me|meng)-[a-z-]+$/i.test(core) ||
      /^[a-z]+-nya$/i.test(core) ||
      protectedSet.has(lower) ||
      lower.length < 2
    ) {
      repairedParts.push(part);
      prevCleanToken = lower;
      continue;
    }

    // 1. Direct non-standard / IndoCollex slang / regional / KBBI tidak-baku lookup
    const mapped = nonStandardMap.get(lower);
    if (mapped && mapped !== lower) {
      const preservedCase =
        i === 0 || /^[A-Z]/.test(core)
          ? mapped.charAt(0).toUpperCase() + mapped.slice(1)
          : mapped;
      repairedParts.push(`${leadPunct}${preservedCase}${trailPunct}`);
      changedTokens.push({ from: core, to: mapped, reason: "IndoCollex / KBBI baku" });
      prevCleanToken = mapped.split(/\s+/).pop() || mapped;
      continue;
    }

    // 2. Valid KBBI-V root or valid Indonesian affixed form
    if (isValidIndonesianAffixedForm(lower)) {
      repairedParts.push(part);
      prevCleanToken = lower;
      continue;
    }

    // 3. SymSpell + Bigram Context Candidate Resolution (for typos/ASR mishearings)
    if (/^[a-z]+$/i.test(core) && lower.length >= 4 && !EN_STOPWORDS.has(lower)) {
      const cands = getSymSpellCandidates(lower, prevCleanToken, contextSet, 4);
      if (cands.length > 0) {
        candidateHints.push({ token: core, suggestions: cands.map((c) => c.word) });
        const best = cands[0];
        const minAcceptScore = best.distance === 1 ? 750 : 1220;
        if (best.score >= minAcceptScore && best.word !== lower) {
          const preservedCase =
            i === 0 || /^[A-Z]/.test(core)
              ? best.word.charAt(0).toUpperCase() + best.word.slice(1)
              : best.word;
          repairedParts.push(`${leadPunct}${preservedCase}${trailPunct}`);
          changedTokens.push({
            from: core,
            to: best.word,
            reason: `KBBI SymSpell d=${best.distance}`,
          });
          prevCleanToken = best.word;
          continue;
        }
      }
    }

    repairedParts.push(part);
    prevCleanToken = lower;
  }

  // Pass 5: Indonesian punctuation (discourse commas, conjunction commas, "?" questions) & proper casing restoration
  const joinedText = repairedParts.join(" ").replace(/\s+/g, " ").trim();
  const repairedText = restoreIndonesianPunctuationAndCasing(joinedText);

  const confidence = Math.max(0.75, Math.min(0.99, 0.95 - candidateHints.length * 0.02 + (changedTokens.length > 0 ? 0.02 : 0)));

  return {
    rawText: raw,
    repairedText,
    language,
    changedCount: changedTokens.length,
    changedTokens,
    candidateHints,
    confidence: Number(confidence.toFixed(2)),
  };
}

export function hasCanonicalRootWord(word: string): boolean {
  if (!engineInitialized) {
    seedCoreLexiconToMemoryAndDb();
    engineInitialized = true;
  }
  return canonicalWords.has(String(word || "").trim().toLowerCase());
}

export function getWordFreqScore(word: string): number {
  return wordFreq.get(String(word || "").trim().toLowerCase()) || 1;
}

export function getIndonesianBigramTransitions(): Record<string, Set<string>> {
  return INDONESIAN_BIGRAMS;
}

export function getProtectedErpTokens(): Set<string> {
  return PROTECTED_ERP_TOKENS;
}

export function getSymSpellCandidatesForMl(
  token: string,
  prevToken: string | null,
  contextWords: Set<string>,
  limit = 5,
): Array<{ word: string; distance: number; score: number }> {
  if (!engineInitialized) {
    seedCoreLexiconToMemoryAndDb();
    engineInitialized = true;
  }
  return getSymSpellCandidates(token, prevToken, contextWords, limit);
}

export { isValidIndonesianAffixedForm };

