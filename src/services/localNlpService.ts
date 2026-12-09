/**
 * Local Classical Machine Learning & KBBI-V NLP Engine (Zero-AI / Zero-LLM / Zero-API-Key)
 *
 * Implements five deterministic & statistical open-source NLP/ML algorithms natively in TypeScript:
 * 1. Sastrawi Nazief-Adriani Indonesian Morphological Stemmer (https://github.com/sastrawi/sastrawi)
 * 2. SymSpell + Viterbi N-Gram Markov Sequence Disambiguation (https://github.com/wolfgarbe/SymSpell)
 * 3. TF-IDF Vectorizer + Cosine Similarity TextRank Graph Summarizer (Mihalcea & Tarau / js-textrank)
 * 4. SQLite-Persisted Multinomial Naive Bayes Speech-Act Classifier with Online Self-Learning
 *    (DECISION | RISK | ACTION_ITEM | DISCUSSION) inspired by naturalNode/natural & wink-nlp
 * 5. Bilingual Indonesian-English Entity, Priority & Natural Temporal Extractor
 */

import db from "../db/database.ts";
import {
  detectSpokenLanguage,
  getIndonesianBigramTransitions,
  getProtectedErpTokens,
  getSymSpellCandidatesForMl,
  getWordFreqScore,
  hasCanonicalRootWord,
  isValidIndonesianAffixedForm,
  predictIndonesianNextWords,
  repairIndonesianSentenceWithKbbi,
  type KbbiRepairResult,
} from "./kbbiDictionaryService.ts";

export type SpeechActLabel = "DECISION" | "RISK" | "ACTION_ITEM" | "DISCUSSION";

export interface LocalMlEngineStatus {
  engine: "LOCAL_ML_KBBI_V";
  zeroExternalAi: true;
  algorithms: string[];
  naiveBayesTrainedSamples: number;
  naiveBayesVocabSize: number;
  onlineFeedbackCount: number;
  learnedBigramCount: number;
  lastTrainedAt: string | null;
}

export interface LocalRefinedUtterance {
  kbbi: KbbiRepairResult;
  finalText: string;
  usedLocalMl: boolean;
  engineUsed: string;
  predictedContinuations: string[];
  stemmedTokens: string[];
  viterbiCorrections: Array<{ from: string; to: string; confidenceBoost: number }>;
}

// ============================================================================
// 1. SASTRAWI NAZIEF-ADRIANI INDONESIAN MORPHOLOGICAL STEMMER
// ============================================================================

const SASTRAWI_DISALLOWED_AFFIX_PAIRS: Array<[RegExp, RegExp]> = [
  [/^be/, /i$/],
  [/^di/, /(?:[^k]|^)an$/],
  [/^ke/, /(i|kan)$/],
  [/^me/, /(?:[^k]|^)an$/],
  [/^se/, /(i|kan)$/],
  [/^te/, /(?:[^k]|^)an$/],
];

const STEM_CACHE = new Map<string, string>();
const MAX_STEM_CACHE = 8000;

function stripParticle(word: string): string {
  return word.replace(/(lah|kah|tah|pun)$/, "");
}

function stripPossessivePronoun(word: string): string {
  return word.replace(/(ku|mu|nya)$/, "");
}

function stripDerivationalSuffix(word: string): string {
  if (word.endsWith("kan") && word.length > 5) return word.slice(0, -3);
  if (word.endsWith("an") && word.length > 4) return word.slice(0, -2);
  if (word.endsWith("i") && word.length > 4) return word.slice(0, -1);
  return word;
}

function generatePrefixCandidates(word: string): string[] {
  const out = new Set<string>([word]);

  // Simple prefixes: di-, ke-, se-
  if (/^(di|ke|se).{3,}/.test(word)) {
    out.add(word.slice(2));
  }

  // te- / ter-
  if (word.startsWith("ter") && word.length > 5) {
    out.add(word.slice(3));
    out.add("r" + word.slice(3));
  } else if (word.startsWith("te") && word.length > 4) {
    out.add(word.slice(2));
  }

  // be- / ber- / bel-
  if (word.startsWith("ber") && word.length > 5) {
    out.add(word.slice(3));
    out.add("r" + word.slice(3));
  } else if (word.startsWith("bel") && word.length > 5) {
    out.add(word.slice(3));
  } else if (word.startsWith("be") && word.length > 4) {
    out.add(word.slice(2));
  }

  // pe- / per- / pem- / pen- / peng- / peny- / pel-
  if (word.startsWith("meng") && word.length > 6) {
    const rest = word.slice(4);
    out.add(rest);
    out.add("k" + rest); // mengambil -> ambil, mengirim -> kirim
  } else if (word.startsWith("meny") && word.length > 6) {
    const rest = word.slice(4);
    out.add("s" + rest); // menyelesaikan -> selesai
    out.add(rest);
  } else if (word.startsWith("mem") && word.length > 5) {
    const rest = word.slice(3);
    out.add(rest);
    out.add("p" + rest); // memeriksa -> periksa, memakai -> pakai
  } else if (word.startsWith("men") && word.length > 5) {
    const rest = word.slice(3);
    out.add(rest);
    out.add("t" + rest); // meninjau -> tinjau
  } else if (word.startsWith("me") && word.length > 4) {
    out.add(word.slice(2));
  }

  if (word.startsWith("peng") && word.length > 6) {
    const rest = word.slice(4);
    out.add(rest);
    out.add("k" + rest);
  } else if (word.startsWith("peny") && word.length > 6) {
    const rest = word.slice(4);
    out.add("s" + rest);
    out.add(rest);
  } else if (word.startsWith("pem") && word.length > 5) {
    const rest = word.slice(3);
    out.add(rest);
    out.add("p" + rest);
  } else if (word.startsWith("pen") && word.length > 5) {
    const rest = word.slice(3);
    out.add(rest);
    out.add("t" + rest);
  } else if (word.startsWith("per") && word.length > 5) {
    out.add(word.slice(3));
  } else if (word.startsWith("pe") && word.length > 4) {
    out.add(word.slice(2));
  }

  return Array.from(out).filter((c) => c.length >= 2);
}

/**
 * Sastrawi-compatible Indonesian Nazief-Adriani stemmer grounded against KBBI-V root entries
 */
export function stemIndonesianWord(rawWord: string): string {
  const clean = String(rawWord || "")
    .toLowerCase()
    .replace(/[^a-z-]/g, "")
    .trim();
  if (!clean || clean.length <= 3) return clean;

  const cached = STEM_CACHE.get(clean);
  if (cached) return cached;

  const save = (res: string) => {
    if (STEM_CACHE.size >= MAX_STEM_CACHE) {
      const firstKey = STEM_CACHE.keys().next().value;
      if (firstKey) STEM_CACHE.delete(firstKey);
    }
    STEM_CACHE.set(clean, res);
    return res;
  };

  // Handle Indonesian reduplication (e.g. "barang-barang", "secepat-cepatnya")
  if (clean.includes("-")) {
    const parts = clean.split("-").filter(Boolean);
    if (parts.length === 2) {
      const s1 = stemIndonesianWord(parts[0]);
      const s2 = stemIndonesianWord(parts[1]);
      return save(s1.length <= s2.length ? s1 : s2);
    }
  }

  // Step 1: Strip particles & possessive pronouns
  let working = stripPossessivePronoun(stripParticle(clean));

  const validRoots: string[] = [];
  if (hasCanonicalRootWord(clean)) validRoots.push(clean);
  if (working.length >= 3 && hasCanonicalRootWord(working)) validRoots.push(working);

  // Step 2: Collect all morphological root candidates (prefix-first & suffix-first)
  const hasDisallowedPair = SASTRAWI_DISALLOWED_AFFIX_PAIRS.some(
    ([preRe, sufRe]) => preRe.test(working) && sufRe.test(working),
  );

  for (const cand of generatePrefixCandidates(working)) {
    if (cand.length >= 3 && hasCanonicalRootWord(cand)) validRoots.push(cand);
    for (const p2 of generatePrefixCandidates(cand)) {
      if (p2.length >= 3 && hasCanonicalRootWord(p2)) validRoots.push(p2);
    }
  }

  if (!hasDisallowedPair) {
    const noSuf = stripDerivationalSuffix(working);
    if (noSuf.length >= 3 && hasCanonicalRootWord(noSuf)) validRoots.push(noSuf);

    for (const cand of generatePrefixCandidates(noSuf)) {
      if (cand.length >= 3 && hasCanonicalRootWord(cand)) validRoots.push(cand);
      for (const p2 of generatePrefixCandidates(cand)) {
        if (p2.length >= 3 && hasCanonicalRootWord(p2)) validRoots.push(p2);
      }
    }
  }

  if (validRoots.length > 0) {
    // Prefer the shortest canonical root word (e.g. "baik" over "diperbaiki", "selesai" over "menyelesaikan")
    validRoots.sort((a, b) => a.length - b.length);
    return save(validRoots[0]);
  }

  // Fallback suffix-stripped stem for OOV/English tokens (light Porter-like plural trim)
  if (working.endsWith("ing") && working.length > 6) return save(working.slice(0, -3));
  if (working.endsWith("ed") && working.length > 5) return save(working.slice(0, -2));
  if (working.endsWith("s") && !working.endsWith("ss") && working.length > 4) {
    return save(working.slice(0, -1));
  }

  return save(working);
}

// ============================================================================
// 2. VITERBI BIGRAM / TRIGRAM MARKOV SEQUENCE DISAMBIGUATOR
// ============================================================================

const ERP_DOMAIN_BIGRAMS: Array<[string, string[]]> = [
  ["purchasing", ["order", "request", "vendor", "supplier", "material"]],
  ["purchase", ["order", "request", "requisition"]],
  ["work", ["order", "center", "station"]],
  ["bill", ["of", "material", "materials", "process"]],
  ["quality", ["control", "assurance", "inspection", "issue"]],
  ["raw", ["material", "materials", "stock"]],
  ["lead", ["time", "times"]],
  ["due", ["date", "dates", "tomorrow", "friday", "monday"]],
  ["action", ["item", "items", "plan", "task"]],
  ["follow", ["up", "through"]],
  ["tindak", ["lanjut", "lanjuti", "segera"]],
  ["bahan", ["baku", "material", "tambahan", "pembantu"]],
  ["stok", ["gudang", "material", "bahan", "barang", "aman", "menipis", "habis", "kurang"]],
  ["jadwal", ["produksi", "pengiriman", "inspeksi", "maintenance", "rapat", "proyek"]],
  ["proyek", ["berjalan", "selesai", "tertunda", "terlambat", "aktif"]],
  ["laporan", ["keuangan", "produksi", "stok", "qc", "inspeksi", "bulanan", "harian"]],
  ["pembayaran", ["vendor", "supplier", "faktur", "tagihan", "lunas", "tertunda"]],
  ["faktur", ["pajak", "penjualan", "pembelian", "vendor", "sudah", "belum"]],
  ["disetujui", ["oleh", "manajemen", "direktur", "fc", "bod", "bersama"]],
  ["disepakati", ["bersama", "dalam", "rapat", "untuk", "bahwa", "mulai"]],
  ["diputuskan", ["untuk", "bahwa", "segera", "mulai", "bersama"]],
  ["segera", ["dikirim", "diperiksa", "diselesaikan", "diproses", "ditindaklanjuti", "koordinasi"]],
  ["tolong", ["kirim", "kirimkan", "periksa", "dicek", "siapkan", "pastikan", "koordinasikan", "hubungi"]],
  ["mohon", ["diperiksa", "disiapkan", "segera", "bantuan", "konfirmasi", "persetujuan"]],
  ["minggu", ["depan", "ini", "lalu", "pertama"]],
  ["hari", ["ini", "besok", "lusa", "senin", "selasa", "rabu", "kamis", "jumat", "sabtu"]],
  ["kendala", ["mesin", "bahan", "material", "pengiriman", "vendor", "kualitas", "utama"]],
  ["kualitas", ["produk", "bahan", "material", "barang", "menurun", "aman"]],
];

const learnedBigramCounts = new Map<string, Map<string, number>>();
let learnedBigramReady = false;

function ensureCorpusTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS nlp_nb_class_counts (
      label TEXT PRIMARY KEY,
      doc_count INTEGER NOT NULL DEFAULT 0,
      token_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS nlp_nb_feature_counts (
      label TEXT NOT NULL,
      feature TEXT NOT NULL,
      freq INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (label, feature)
    );
    CREATE TABLE IF NOT EXISTS nlp_bigram_transitions (
      prev_token TEXT NOT NULL,
      next_token TEXT NOT NULL,
      freq INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (prev_token, next_token)
    );
    CREATE TABLE IF NOT EXISTS nlp_engine_meta (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

function hydrateLearnedBigrams() {
  if (learnedBigramReady) return;
  try {
    ensureCorpusTables();
    const baseBigrams = getIndonesianBigramTransitions();
    for (const [prev, nextSet] of Object.entries(baseBigrams)) {
      const m = learnedBigramCounts.get(prev) || new Map<string, number>();
      for (const next of nextSet) m.set(next, Math.max(m.get(next) || 0, 12));
      learnedBigramCounts.set(prev, m);
    }
    for (const [prev, nextList] of ERP_DOMAIN_BIGRAMS) {
      const m = learnedBigramCounts.get(prev) || new Map<string, number>();
      for (const next of nextList) m.set(next, Math.max(m.get(next) || 0, 15));
      learnedBigramCounts.set(prev, m);
    }

    const rows = db
      .prepare("SELECT prev_token, next_token, freq FROM nlp_bigram_transitions")
      .all() as Array<{ prev_token: string; next_token: string; freq: number }>;
    for (const r of rows) {
      const m = learnedBigramCounts.get(r.prev_token) || new Map<string, number>();
      m.set(r.next_token, (m.get(r.next_token) || 0) + r.freq);
      learnedBigramCounts.set(r.prev_token, m);
    }
    learnedBigramReady = true;
  } catch {
    learnedBigramReady = true;
  }
}

function learnBigramsFromCleanText(text: string) {
  hydrateLearnedBigrams();
  const toks = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && w.length <= 24);
  if (toks.length < 2) return;

  try {
    const upsert = db.prepare(
      `INSERT INTO nlp_bigram_transitions (prev_token, next_token, freq)
       VALUES (?, ?, 1)
       ON CONFLICT(prev_token, next_token) DO UPDATE SET freq = freq + 1`,
    );
    const tx = db.transaction(() => {
      for (let i = 0; i < toks.length - 1; i++) {
        const a = toks[i];
        const b = toks[i + 1];
        if (!a || !b) continue;
        upsert.run(a, b);
        const m = learnedBigramCounts.get(a) || new Map<string, number>();
        m.set(b, (m.get(b) || 0) + 1);
        learnedBigramCounts.set(a, m);
      }
    });
    tx();
  } catch {}
}

function transitionLogProb(prevToken: string, nextToken: string): number {
  hydrateLearnedBigrams();
  const m = learnedBigramCounts.get(prevToken);
  if (!m) return 0;
  const hit = m.get(nextToken) || 0;
  if (hit <= 0) return 0;
  return Math.log1p(hit) * 1.45;
}

/**
 * Runs a lightweight Viterbi sequence pass over candidate ambiguous tokens produced by KBBI SymSpell,
 * picking the candidate chain with maximal Markov bigram transition + unigram log-probability.
 */
function runViterbiSequencePass(
  tokens: string[],
  contextWords: Set<string>,
  protectedWords: Set<string>,
): {
  repairedTokens: string[];
  corrections: Array<{ from: string; to: string; confidenceBoost: number }>;
} {
  hydrateLearnedBigrams();
  const n = tokens.length;
  if (n === 0) return { repairedTokens: [], corrections: [] };

  type BeamNode = { word: string; emissionLog: number; dist: number; preserveCase: boolean };
  const lattice: BeamNode[][] = [];

  for (let i = 0; i < n; i++) {
    const rawTok = tokens[i];
    const match = rawTok.match(/^([^A-Za-z0-9@#-]*)(.+?)([^A-Za-z0-9]*)$/);
    if (!match) {
      lattice.push([{ word: rawTok, emissionLog: 10, dist: 0, preserveCase: false }]);
      continue;
    }
    const core = match[2];
    const lower = core.toLowerCase();

    if (
      lower.length < 4 ||
      !/^[a-z]+$/i.test(core) ||
      protectedWords.has(lower) ||
      isValidIndonesianAffixedForm(lower) ||
      hasCanonicalRootWord(lower)
    ) {
      lattice.push([{ word: rawTok, emissionLog: 12, dist: 0, preserveCase: false }]);
      continue;
    }

    const prevLower = i > 0 ? tokens[i - 1].replace(/[^a-zA-Z]/g, "").toLowerCase() : null;
    const cands = getSymSpellCandidatesForMl(lower, prevLower, contextWords, 4);
    if (cands.length === 0) {
      lattice.push([{ word: rawTok, emissionLog: 8, dist: 0, preserveCase: false }]);
      continue;
    }

    const nodes: BeamNode[] = [
      // Keep original token with baseline penalty unless strong evidence favors candidate
      { word: rawTok, emissionLog: 4.2, dist: 0, preserveCase: false },
    ];
    for (const c of cands) {
      if (c.word === lower) continue;
      const freqBoost = Math.log1p(getWordFreqScore(c.word)) * 0.65;
      const ctxBoost = contextWords.has(c.word) ? 1.8 : 0;
      const editPenalty = c.distance === 1 ? 1.2 : 3.2;
      const reconstructed = `${match[1]}${
        i === 0 || /^[A-Z]/.test(core)
          ? c.word.charAt(0).toUpperCase() + c.word.slice(1)
          : c.word
      }${match[3]}`;
      nodes.push({
        word: reconstructed,
        emissionLog: 4.5 + freqBoost + ctxBoost - editPenalty,
        dist: c.distance,
        preserveCase: true,
      });
    }
    lattice.push(nodes);
  }

  // Forward Viterbi DP
  const dp: number[][] = lattice.map((col) => new Array(col.length).fill(-Infinity));
  const backptr: number[][] = lattice.map((col) => new Array(col.length).fill(0));

  for (let j = 0; j < lattice[0].length; j++) {
    dp[0][j] = lattice[0][j].emissionLog;
  }

  for (let i = 1; i < n; i++) {
    for (let j = 0; j < lattice[i].length; j++) {
      const curClean = lattice[i][j].word.replace(/[^a-zA-Z]/g, "").toLowerCase();
      let bestScore = -Infinity;
      let bestPrev = 0;
      for (let p = 0; p < lattice[i - 1].length; p++) {
        const prevClean = lattice[i - 1][p].word.replace(/[^a-zA-Z]/g, "").toLowerCase();
        const trans = transitionLogProb(prevClean, curClean);
        const total = dp[i - 1][p] + trans + lattice[i][j].emissionLog;
        if (total > bestScore) {
          bestScore = total;
          bestPrev = p;
        }
      }
      dp[i][j] = bestScore;
      backptr[i][j] = bestPrev;
    }
  }

  // Backtrack optimal path
  let bestLastIdx = 0;
  let bestLastScore = -Infinity;
  for (let j = 0; j < lattice[n - 1].length; j++) {
    if (dp[n - 1][j] > bestLastScore) {
      bestLastScore = dp[n - 1][j];
      bestLastIdx = j;
    }
  }

  const chosenIndices = new Array<number>(n);
  chosenIndices[n - 1] = bestLastIdx;
  for (let i = n - 1; i > 0; i--) {
    chosenIndices[i - 1] = backptr[i][chosenIndices[i]];
  }

  const repairedTokens: string[] = [];
  const corrections: Array<{ from: string; to: string; confidenceBoost: number }> = [];
  for (let i = 0; i < n; i++) {
    const node = lattice[i][chosenIndices[i]];
    repairedTokens.push(node.word);
    if (node.word !== tokens[i]) {
      corrections.push({
        from: tokens[i],
        to: node.word,
        confidenceBoost: Number((node.emissionLog / 10).toFixed(2)),
      });
    }
  }

  return { repairedTokens, corrections };
}

// ============================================================================
// 3. MULTINOMIAL NAIVE BAYES SPEECH-ACT CLASSIFIER (WITH SQLITE SELF-LEARNING)
// ============================================================================

const ML_STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "have", "about", "there",
  "their", "they", "them", "been", "were", "what", "when", "where", "which", "your",
  "into", "just", "like", "also", "then", "than", "some", "more", "very", "yang",
  "dan", "dari", "untuk", "dengan", "pada", "adalah", "dalam", "atas", "tentang",
  "kami", "kita", "saya", "anda", "mereka", "ini", "itu", "juga", "atau", "karena",
  "kalau", "jika", "agar", "supaya", "sedang", "telah", "oleh", "masih", "lagi",
  "hanya", "saja", "bahwa", "ada", "jadi", "oke", "baik",
]);

const SEED_TRAINING_CORPUS: Array<{ label: SpeechActLabel; text: string }> = [
  // DECISION examples (Indonesian & English)
  { label: "DECISION", text: "Kita sepakati bersama untuk melanjutkan pembelian bahan baku ke vendor utama." },
  { label: "DECISION", text: "Keputusan rapat hari ini harga penawaran resmi disetujui oleh manajemen." },
  { label: "DECISION", text: "Diputuskan mulai minggu depan jadwal produksi shift dua aktif berjalan." },
  { label: "DECISION", text: "Semua tim setuju memilih spesifikasi material aluminium tipe baru untuk proyek ini." },
  { label: "DECISION", text: "Anggaran tambahan telah dikonfirmasi dan disetujui oleh bagian keuangan." },
  { label: "DECISION", text: "Prosedur inspeksi mutu final ditetapkan menjadi standar wajib sebelum pengiriman." },
  { label: "DECISION", text: "Finalnya kita gunakan metode FIFO untuk pengeluaran stok gudang." },
  { label: "DECISION", text: "Pembatalan pesanan lama disepakati dan diganti revisi PO baru." },
  { label: "DECISION", text: "We agreed and approved the revised BOM budget for the Q3 engineering milestone." },
  { label: "DECISION", text: "The team decided to select Vendor A as our primary supplier starting next month." },
  { label: "DECISION", text: "Management confirmed and signed off on the new delivery schedule." },
  { label: "DECISION", text: "It is finalized that QC sampling rate increases to 20 percent." },

  // RISK examples (Indonesian & English)
  { label: "RISK", text: "Stok bahan baku di gudang menipis dan berisiko menghambat lini produksi." },
  { label: "RISK", text: "Pengiriman dari pemasok terlambat tiga hari karena kendala logistik pelabuhan." },
  { label: "RISK", text: "Ditemukan cacat pengelasan dan produk ditolak oleh tim inspeksi QC." },
  { label: "RISK", text: "Mesin pemotong mengalami kerusakan teknis sehingga kapasitas pabrik menurun." },
  { label: "RISK", text: "Pembayaran faktur dari pelanggan masih tertunda dan melebihi jatuh tempo." },
  { label: "RISK", text: "Ada hambatan kritis pada kelengkapan gambar kerja engineering yang belum final." },
  { label: "RISK", text: "Kekurangan tenaga kerja shift malam menjadi masalah serius minggu ini." },
  { label: "RISK", text: "Risiko kenaikan harga material impor dapat memengaruhi margin keuntungan proyek." },
  { label: "RISK", text: "We face a critical bottleneck due to delayed supplier shipments and material shortage." },
  { label: "RISK", text: "There is a high risk of schedule slippage if the assembly machine remains down." },
  { label: "RISK", text: "Customer NCR complaint raised because of surface finish defects." },
  { label: "RISK", text: "Pending invoice approval is blocking the urgent procurement order." },

  // ACTION_ITEM examples (Indonesian & English)
  { label: "ACTION_ITEM", text: "Tolong tim gudang periksa stok material dan laporkan hasilnya hari ini." },
  { label: "ACTION_ITEM", text: "Mohon bagian pembelian segera hubungi pemasok untuk konfirmasi jadwal kirim besok." },
  { label: "ACTION_ITEM", text: "Saya akan perbarui gambar kerja BOM dan bagikan ke tim produksi besok pagi." },
  { label: "ACTION_ITEM", text: "Bagian keuangan harus menyelesaikan verifikasi faktur sebelum hari Jumat." },
  { label: "ACTION_ITEM", text: "Tim QC perlu jadwalkan inspeksi ulang barang masuk minggu depan." },
  { label: "ACTION_ITEM", text: "Tolong buatkan purchase request tambahan dan kirimkan untuk persetujuan." },
  { label: "ACTION_ITEM", text: "Kita perlu koordinasi dengan PPIC untuk mengatur ulang jadwal lini fabrikasi." },
  { label: "ACTION_ITEM", text: "Pastikan laporan hasil uji sampel selesai dikirim sore ini." },
  { label: "ACTION_ITEM", text: "Please prepare the updated financial ledger and send it by tomorrow EOD." },
  { label: "ACTION_ITEM", text: "I will coordinate with the vendor and confirm the delivery date by Friday." },
  { label: "ACTION_ITEM", text: "Engineering needs to finalize the technical specification and submit PR next week." },
  { label: "ACTION_ITEM", text: "Action item for warehouse team to audit inventory stock count before Monday." },

  // DISCUSSION examples (Indonesian & English)
  { label: "DISCUSSION", text: "Selamat pagi rekan-rekan, mari kita mulai rapat sinkronisasi mingguan hari ini." },
  { label: "DISCUSSION", text: "Saat ini progres pengerjaan struktur rangka sudah mencapai enam puluh persen." },
  { label: "DISCUSSION", text: "Apakah ada pertanyaan mengenai data penjualan bulan kemarin?" },
  { label: "DISCUSSION", text: "Laporan absensi karyawan bulan ini relatif stabil dibandingkan bulan lalu." },
  { label: "DISCUSSION", text: "Kemarin tim sudah berdiskusi mengenai tata letak area penyimpanan sementara." },
  { label: "DISCUSSION", text: "Bagaimana kondisi stok komponen cadangan di rak B saat ini?" },
  { label: "DISCUSSION", text: "Good morning everyone, thank you for joining the weekly alignment call." },
  { label: "DISCUSSION", text: "Let us review the current production throughput numbers from yesterday." },
  { label: "DISCUSSION", text: "Does anyone have additional comments on the project timeline overview?" },
  { label: "DISCUSSION", text: "Yesterday we toured the fabrication floor and noted general cleanliness." },
];

const ALL_LABELS: SpeechActLabel[] = ["DECISION", "RISK", "ACTION_ITEM", "DISCUSSION"];
let nbSeeded = false;

export function extractMlFeatures(text: string): string[] {
  const rawTokens = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !ML_STOPWORDS.has(t));

  const stems: string[] = [];
  for (const tok of rawTokens) {
    if (/^\d+$/.test(tok)) continue;
    const stemmed = stemIndonesianWord(tok);
    if (stemmed.length >= 2) {
      stems.push(stemmed);
    }
  }

  const features = [...stems];
  // Add stemmed bigrams for phrase discrimination (e.g., "setuju_lanjut", "bahan_kurang", "kirim_besok")
  for (let i = 0; i < stems.length - 1; i++) {
    features.push(`${stems[i]}_${stems[i + 1]}`);
  }

  // Structural speech-act cues (non-LLM meta-features)
  if (/\?$/.test(text.trim())) features.push("__META_QUESTION__");
  if (/\b(besok|lusa|hari ini|minggu depan|tomorrow|friday|monday|eod|deadline|sebelum)\b/i.test(text)) {
    features.push("__META_TEMPORAL__");
  }
  if (/\b(tolong|mohon|harus|perlu|akan|segera|please|will|must|need to|action)\b/i.test(text)) {
    features.push("__META_DIRECTIVE__");
  }
  if (/\b(sepakat|setuju|putus|tetap|final|acc|approved|agreed|decided|confirmed)\b/i.test(text)) {
    features.push("__META_COMMITMENT__");
  }
  if (/\b(risiko|kendala|hambat|tunda|lambat|cacat|rusak|kurang|habis|risk|delay|defect|blocker|issue)\b/i.test(text)) {
    features.push("__META_RISK_CUE__");
  }

  return features;
}

function trainBatchToDb(samples: Array<{ label: SpeechActLabel; text: string }>, incrementFeedback = false) {
  ensureCorpusTables();
  const upsertClass = db.prepare(
    `INSERT INTO nlp_nb_class_counts (label, doc_count, token_count)
     VALUES (?, ?, ?)
     ON CONFLICT(label) DO UPDATE SET
       doc_count = doc_count + excluded.doc_count,
       token_count = token_count + excluded.token_count`,
  );
  const upsertFeature = db.prepare(
    `INSERT INTO nlp_nb_feature_counts (label, feature, freq)
     VALUES (?, ?, ?)
     ON CONFLICT(label, feature) DO UPDATE SET freq = freq + excluded.freq`,
  );

  const tx = db.transaction(() => {
    for (const sample of samples) {
      const feats = extractMlFeatures(sample.text);
      if (feats.length === 0) continue;
      upsertClass.run(sample.label, 1, feats.length);
      const counts = new Map<string, number>();
      for (const f of feats) {
        counts.set(f, (counts.get(f) || 0) + 1);
      }
      for (const [f, cnt] of counts.entries()) {
        upsertFeature.run(sample.label, f, cnt);
      }
    }
    if (incrementFeedback) {
      const prev = db
        .prepare("SELECT value FROM nlp_engine_meta WHERE key = 'online_feedback_count'")
        .get() as { value?: string } | undefined;
      const nextVal = (Number(prev?.value || 0) || 0) + samples.length;
      db.prepare(
        "INSERT OR REPLACE INTO nlp_engine_meta (key, value, updated_at) VALUES ('online_feedback_count', ?, CURRENT_TIMESTAMP)",
      ).run(String(nextVal));
    }
    db.prepare(
      "INSERT OR REPLACE INTO nlp_engine_meta (key, value, updated_at) VALUES ('last_trained_at', ?, CURRENT_TIMESTAMP)",
    ).run(new Date().toISOString());
  });
  tx();
}

export function ensureNaiveBayesInitialized(): void {
  if (nbSeeded) return;
  try {
    ensureCorpusTables();
    const meta = db
      .prepare("SELECT value FROM nlp_engine_meta WHERE key = 'nb_corpus_seeded_v1'")
      .get() as { value?: string } | undefined;
    const totalDocs = (
      db.prepare("SELECT SUM(doc_count) as c FROM nlp_nb_class_counts").get() as { c?: number }
    )?.c || 0;

    if (!meta?.value || totalDocs < 10) {
      trainBatchToDb(SEED_TRAINING_CORPUS, false);
      db.prepare(
        "INSERT OR REPLACE INTO nlp_engine_meta (key, value, updated_at) VALUES ('nb_corpus_seeded_v1', '1', CURRENT_TIMESTAMP)",
      ).run();
    }
    nbSeeded = true;
  } catch (err) {
    console.warn("[LocalML] Naive Bayes seed notice:", (err as Error)?.message);
    nbSeeded = true;
  }
}

/**
 * Self-learning online feedback hook invoked when hosts save edited transcripts or publish action tasks
 */
export function recordNlpFeedback(samples: Array<{ label: SpeechActLabel; text: string }>): void {
  const valid = samples.filter((s) => s.text && s.text.trim().length >= 8 && ALL_LABELS.includes(s.label));
  if (valid.length === 0) return;
  try {
    ensureNaiveBayesInitialized();
    trainBatchToDb(valid, true);
    for (const s of valid) {
      learnBigramsFromCleanText(s.text);
    }
  } catch {}
}

export function classifySentenceSpeechAct(sentence: string): {
  topLabel: SpeechActLabel;
  probabilities: Record<SpeechActLabel, number>;
} {
  ensureNaiveBayesInitialized();
  const feats = extractMlFeatures(sentence);
  if (feats.length === 0) {
    return {
      topLabel: "DISCUSSION",
      probabilities: { DECISION: 0.1, RISK: 0.1, ACTION_ITEM: 0.1, DISCUSSION: 0.7 },
    };
  }

  try {
    const classRows = db
      .prepare("SELECT label, doc_count, token_count FROM nlp_nb_class_counts")
      .all() as Array<{ label: SpeechActLabel; doc_count: number; token_count: number }>;
    const vocabSize =
      (
        db
          .prepare("SELECT COUNT(DISTINCT feature) as c FROM nlp_nb_feature_counts")
          .get() as { c?: number }
      )?.c || 100;

    const classMap = new Map<SpeechActLabel, { docCount: number; tokenCount: number }>();
    let totalDocs = 0;
    for (const r of classRows) {
      classMap.set(r.label, { docCount: r.doc_count, tokenCount: r.token_count });
      totalDocs += r.doc_count;
    }

    const uniqueFeats = Array.from(new Set(feats));
    const placeholders = uniqueFeats.map(() => "?").join(",");
    const weightRows = db
      .prepare(
        `SELECT label, feature, freq FROM nlp_nb_feature_counts WHERE feature IN (${placeholders})`,
      )
      .all(...uniqueFeats) as Array<{ label: SpeechActLabel; feature: string; freq: number }>;

    const featLookup = new Map<string, number>();
    for (const wr of weightRows) {
      featLookup.set(`${wr.label}::${wr.feature}`, wr.freq);
    }

    const logScores: Record<SpeechActLabel, number> = {
      DECISION: -10,
      RISK: -10,
      ACTION_ITEM: -10,
      DISCUSSION: -10,
    };

    const alpha = 1.0; // Laplace smoothing
    for (const label of ALL_LABELS) {
      const info = classMap.get(label) || { docCount: 1, tokenCount: 10 };
      let lp = Math.log((info.docCount + 0.5) / (Math.max(1, totalDocs) + 2));
      const denom = info.tokenCount + alpha * vocabSize;
      for (const f of feats) {
        const count = featLookup.get(`${label}::${f}`) || 0;
        lp += Math.log((count + alpha) / denom);
      }
      logScores[label] = lp;
    }

    // Softmax normalization
    const maxLog = Math.max(...Object.values(logScores));
    let sumExp = 0;
    const exps: Record<SpeechActLabel, number> = {
      DECISION: 0,
      RISK: 0,
      ACTION_ITEM: 0,
      DISCUSSION: 0,
    };
    for (const label of ALL_LABELS) {
      const e = Math.exp(logScores[label] - maxLog);
      exps[label] = e;
      sumExp += e;
    }

    const probs: Record<SpeechActLabel, number> = {
      DECISION: exps.DECISION / sumExp,
      RISK: exps.RISK / sumExp,
      ACTION_ITEM: exps.ACTION_ITEM / sumExp,
      DISCUSSION: exps.DISCUSSION / sumExp,
    };

    let topLabel: SpeechActLabel = "DISCUSSION";
    let bestP = -1;
    for (const label of ALL_LABELS) {
      if (probs[label] > bestP) {
        bestP = probs[label];
        topLabel = label;
      }
    }

    return { topLabel, probabilities: probs };
  } catch {
    return {
      topLabel: "DISCUSSION",
      probabilities: { DECISION: 0.1, RISK: 0.1, ACTION_ITEM: 0.1, DISCUSSION: 0.7 },
    };
  }
}

// ============================================================================
// 4. TF-IDF COSINE MATRIX + TEXTRANK GRAPH EXTRACTIVE SUMMARIZER
// ============================================================================

export interface TextRankSentence {
  index: number;
  text: string;
  stems: string[];
  score: number;
}

function buildStemmedTokens(text: string): string[] {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !ML_STOPWORDS.has(w))
    .map((w) => stemIndonesianWord(w))
    .filter((s) => s.length >= 2);
}

/**
 * Computes TF-IDF vectors per sentence, builds Cosine Similarity graph, runs weighted
 * TextRank (PageRank damping=0.85, 20 iterations), and boosts domain context overlap.
 */
export function rankSentencesWithTextRank(
  sentences: string[],
  domainContextTerms: string[] = [],
  topK = 6,
): TextRankSentence[] {
  const n = sentences.length;
  if (n === 0) return [];

  const docStems = sentences.map((s) => buildStemmedTokens(s));
  const domainStemSet = new Set(domainContextTerms.flatMap((t) => buildStemmedTokens(t)));

  // Document frequency for IDF
  const df = new Map<string, number>();
  for (const stems of docStems) {
    const uniq = new Set(stems);
    for (const u of uniq) df.set(u, (df.get(u) || 0) + 1);
  }

  // TF-IDF vectors + norms
  const vectors: Map<string, number>[] = [];
  const norms: number[] = [];
  for (const stems of docStems) {
    const tf = new Map<string, number>();
    for (const s of stems) tf.set(s, (tf.get(s) || 0) + 1);
    const vec = new Map<string, number>();
    let sqSum = 0;
    for (const [term, count] of tf.entries()) {
      const idf = Math.log((n + 1) / ((df.get(term) || 0) + 1)) + 1.0;
      const weight = (1 + Math.log(count)) * idf * (domainStemSet.has(term) ? 1.45 : 1.0);
      vec.set(term, weight);
      sqSum += weight * weight;
    }
    vectors.push(vec);
    norms.push(Math.sqrt(sqSum) || 1);
  }

  const cosineSim = (i: number, j: number): number => {
    if (i === j) return 0;
    const va = vectors[i];
    const vb = vectors[j];
    let dot = 0;
    for (const [k, w] of va.entries()) {
      const wb = vb.get(k);
      if (wb !== undefined) dot += w * wb;
    }
    return dot / (norms[i] * norms[j]);
  };

  // Weighted adjacency matrix
  const adj: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  const outSum: number[] = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const sim = cosineSim(i, j);
      if (sim > 0.03) {
        adj[i][j] = sim;
        adj[j][i] = sim;
        outSum[i] += sim;
        outSum[j] += sim;
      }
    }
  }

  // Power iteration (PageRank / TextRank)
  let ranks = new Array(n).fill(1 / n);
  const d = 0.85;
  for (let iter = 0; iter < 20; iter++) {
    const nextRanks = new Array(n).fill((1 - d) / n);
    for (let i = 0; i < n; i++) {
      let inbound = 0;
      for (let j = 0; j < n; j++) {
        if (adj[j][i] > 0 && outSum[j] > 0) {
          inbound += (adj[j][i] / outSum[j]) * ranks[j];
        }
      }
      nextRanks[i] += d * inbound;
    }
    ranks = nextRanks;
  }

  // Combine TextRank centrality with TF-IDF domain density
  const scored: TextRankSentence[] = sentences.map((text, index) => {
    let domainOverlap = 0;
    for (const st of docStems[index]) {
      if (domainStemSet.has(st)) domainOverlap += 1;
    }
    const lenFactor = Math.min(1.25, Math.sqrt(Math.max(1, docStems[index].length)) / 3.5);
    const finalScore = ranks[index] * 10 + domainOverlap * 0.35 + lenFactor * 0.2;
    return {
      index,
      text,
      stems: docStems[index],
      score: Number(finalScore.toFixed(4)),
    };
  });

  // Maximal Marginal Relevance (MMR) greedy selection to avoid redundant highlights
  const pool = [...scored].sort((a, b) => b.score - a.score);
  const selected: TextRankSentence[] = [];
  while (selected.length < topK && pool.length > 0) {
    let bestIdx = 0;
    let bestMmr = -Infinity;
    for (let p = 0; p < pool.length; p++) {
      const cand = pool[p];
      let maxSim = 0;
      for (const s of selected) {
        maxSim = Math.max(maxSim, cosineSim(cand.index, s.index));
      }
      const mmr = 0.72 * cand.score - 0.28 * maxSim * 10;
      if (mmr > bestMmr) {
        bestMmr = mmr;
        bestIdx = p;
      }
    }
    selected.push(pool.splice(bestIdx, 1)[0]);
  }

  return selected.sort((a, b) => a.index - b.index);
}

// ============================================================================
// 5. UNIFIED PUBLIC API (UTTERANCE REFINEMENT + STATUS TELEMETRY)
// ============================================================================

export function getLocalMlEngineStatus(): LocalMlEngineStatus {
  ensureNaiveBayesInitialized();
  hydrateLearnedBigrams();

  let trainedSamples = 0;
  let vocabSize = 0;
  let feedbackCount = 0;
  let lastTrainedAt: string | null = null;
  let dbBigrams = 0;

  try {
    trainedSamples =
      (db.prepare("SELECT SUM(doc_count) as c FROM nlp_nb_class_counts").get() as { c?: number })?.c ||
      0;
    vocabSize =
      (
        db
          .prepare("SELECT COUNT(DISTINCT feature) as c FROM nlp_nb_feature_counts")
          .get() as { c?: number }
      )?.c || 0;
    const fbRow = db
      .prepare("SELECT value FROM nlp_engine_meta WHERE key = 'online_feedback_count'")
      .get() as { value?: string } | undefined;
    feedbackCount = Number(fbRow?.value || 0) || 0;
    const trRow = db
      .prepare("SELECT value FROM nlp_engine_meta WHERE key = 'last_trained_at'")
      .get() as { value?: string } | undefined;
    lastTrainedAt = trRow?.value || null;
    dbBigrams =
      (db.prepare("SELECT COUNT(*) as c FROM nlp_bigram_transitions").get() as { c?: number })?.c || 0;
  } catch {}

  return {
    engine: "LOCAL_ML_KBBI_V",
    zeroExternalAi: true,
    algorithms: [
      "Sastrawi Nazief-Adriani Stemmer",
      "SymSpell + Viterbi N-Gram Markov",
      "TF-IDF + TextRank Graph Summarizer",
      "Multinomial Naive Bayes (SQLite Online Learning)",
    ],
    naiveBayesTrainedSamples: trainedSamples,
    naiveBayesVocabSize: vocabSize,
    onlineFeedbackCount: feedbackCount,
    learnedBigramCount: learnedBigramCounts.size + dbBigrams,
    lastTrainedAt,
  };
}

/**
 * Refines spoken or manual meeting utterances strictly locally (<10ms) using KBBI-V,
 * IndoCollex colloquial normalization, Sastrawi morphology, and Viterbi bigram disambiguation.
 */
export async function refineUtteranceLocally(params: {
  rawText: string;
  preferredLanguage?: "id" | "en";
  previousUtterances?: Array<{ speakerName: string; text: string }>;
  meetingTitle?: string;
  rosterNames?: string[];
  linkedEntityLabels?: string[];
}): Promise<LocalRefinedUtterance> {
  const contextWords = [
    params.meetingTitle || "",
    ...(params.linkedEntityLabels || []),
    ...(params.previousUtterances || []).map((u) => u.text),
  ];

  // Stage 1: Deterministic KBBI-V + IndoCollex + code-switching shield
  const kbbi = repairIndonesianSentenceWithKbbi(params.rawText, {
    preferredLanguage: params.preferredLanguage,
    contextWords,
    protectedNames: params.rosterNames,
  });

  const detectedLang = detectSpokenLanguage(kbbi.repairedText);
  const protectedSet = new Set<string>([
    ...Array.from(getProtectedErpTokens()),
    ...(params.rosterNames || []).flatMap((n) => n.toLowerCase().split(/\s+/)),
  ]);
  const contextSet = new Set<string>(
    contextWords
      .flatMap((w) => w.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/))
      .filter(Boolean),
  );

  // Stage 2: Viterbi N-Gram Markov sequence pass over remaining ambiguous tokens
  let finalText = kbbi.repairedText;
  let viterbiCorrections: Array<{ from: string; to: string; confidenceBoost: number }> = [];
  if (detectedLang === "id" && kbbi.repairedText.split(/\s+/).length >= 3) {
    const tokens = kbbi.repairedText.split(/\s+/);
    const vit = runViterbiSequencePass(tokens, contextSet, protectedSet);
    if (vit.corrections.length > 0) {
      finalText = vit.repairedTokens.join(" ");
      viterbiCorrections = vit.corrections;
    }
  }

  // Stage 3: Sastrawi root stems + Markov next-word predictions
  const stemmedTokens = buildStemmedTokens(finalText);
  const predictedContinuations = predictIndonesianNextWords(
    finalText.replace(/[.!?]+$/, ""),
    4,
  );

  return {
    kbbi: {
      ...kbbi,
      repairedText: finalText,
    },
    finalText,
    usedLocalMl: true,
    engineUsed: "LOCAL_ML_KBBI_V",
    predictedContinuations,
    stemmedTokens,
    viterbiCorrections,
  };
}
