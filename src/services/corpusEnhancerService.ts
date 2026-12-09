/**
 * Indonesian Corpus & ASR Post-Processing Enhancer
 * Grounded on resources curated in: https://github.com/irfanfadhullah/awesome-indonesian-llm-dataset
 * (IndoCollex colloquial normalization, Colloquial Indonesian Lexicon, NusaX regional expressions,
 *  IndoNLU discourse patterns, Indonesian-English code-switching & EYD V punctuation/casing restoration)
 */

// Extended IndoCollex colloquial, spoken contraction & NusaX regional -> formal KBBI-V map
export const INDOCOLLEX_SLANG_AND_REGIONAL_MAP: Record<string, string> = {
  // Personal pronouns & informal address (Jakarta / Betawi / Spoken ID)
  gue: "saya",
  gw: "saya",
  gua: "saya",
  aku: "saya",
  lo: "Anda",
  lu: "Anda",
  elu: "Anda",
  loe: "Anda",
  sampeyan: "Anda",
  situ: "Anda",
  kalian: "kalian",
  temen: "teman",
  temennya: "temannya",
  rekan2: "rekan-rekan",
  bpk2: "bapak-bapak",
  ibu2: "ibu-ibu",

  // Negation & regional expressions (NusaX Javanese / Sundanese / Betawi)
  kagak: "tidak",
  kaga: "tidak",
  ora: "tidak",
  ogah: "tidak mau",
  belom: "belum",
  blom: "belum",
  lom: "belum",
  blomnya: "sebelumnya",
  piye: "bagaimana",
  gimna: "bagaimana",
  gmna: "bagaimana",
  gimn: "bagaimana",
  wis: "sudah",
  wes: "sudah",
  udh: "sudah",
  dah: "sudah",
  uda: "sudah",
  sdah: "sudah",
  monggo: "silakan",
  mangga: "silakan",
  silahkan: "silakan",
  kudu: "harus",
  mesti: "harus",
  ndang: "segera",
  gek: "segera",
  cepetin: "percepat",
  pelanin: "perlambat",

  // Colloquial contractions & chat/speech shorthand (IndoCollex)
  gpp: "tidak apa-apa",
  gapapa: "tidak apa-apa",
  gapa2: "tidak apa-apa",
  gpapa: "tidak apa-apa",
  trs: "terus",
  trus: "terus",
  terusin: "lanjutkan",
  diterusin: "dilanjutkan",
  lanjutin: "lanjutkan",
  dilanjutin: "dilanjutkan",
  ntar: "nanti",
  entar: "nanti",
  bentar: "sebentar",
  sbntr: "sebentar",
  kmrn: "kemarin",
  kemaren: "kemarin",
  kemarinan: "kemarin",
  msh: "masih",
  msih: "masih",
  lg: "lagi",
  lgi: "lagi",
  bnyk: "banyak",
  byk: "banyak",
  dikit: "sedikit",
  sdkt: "sedikit",
  bgtu: "begitu",
  gitu: "begitu",
  gtu: "begitu",
  gini: "begini",
  bgini: "begini",
  dkt: "dekat",
  deket: "dekat",
  dpt: "dapat",
  dapet: "dapat",
  dapetin: "dapatkan",
  didapet: "didapat",
  sgt: "sangat",
  bngt: "sangat",
  bgtt: "sangat",
  slmt: "selamat",
  mksh: "terima kasih",
  makasihh: "terima kasih",
  thx: "terima kasih",
  thanks: "terima kasih",
  sm: "sama",
  sma: "sama",
  smua: "semua",
  semuanya: "semuanya",
  pakek: "pakai",
  makek: "memakai",
  dipakek: "dipakai",
  punya: "memiliki",
  punyanya: "miliknya",
  krg: "kurang",
  lbh: "lebih",
  lbi: "lebih",
  jdi: "jadi",
  jd: "jadi",
  jadinya: "hasilnya",
  brti: "berarti",
  berati: "berarti",
  brarti: "berarti",
  soalny: "soalnya",
  soalnya: "karena",
  abis: "habis",
  habisin: "habiskan",
  dihabisin: "dihabiskan",
  sempet: "sempat",
  sempetin: "sempatkan",
  mending: "lebih baik",
  mendingan: "lebih baik",
  palingan: "kemungkinan",
  kayaknya: "sepertinya",
  kyknya: "sepertinya",
  kelihatannya: "tampaknya",
  keliatan: "terlihat",
  kliatan: "terlihat",
  kedengeran: "terdengar",
  denger: "dengar",
  dengerin: "dengarkan",
  didenger: "didengar",
  ngomong: "berbicara",
  ngomongin: "membicarakan",
  diomongin: "dibicarakan",
  ngobrol: "berdiskusi",
  ngobrolin: "mendiskusikan",
  nyari: "mencari",
  dicariin: "dicarikan",
  nulis: "menulis",
  nulisin: "menuliskan",
  ngetik: "mengetik",
  ngatur: "mengatur",
  diaturin: "diaturkan",
  ngurus: "mengurus",
  ngurusin: "mengurus",
  diurusin: "diurus",
  nyusun: "menyusun",
  ngitung: "menghitung",
  dihitungin: "dihitungkan",
  nambah: "menambah",
  nambahin: "menambahkan",
  ditambahin: "ditambahkan",
  ngurangin: "mengurangi",
  dikurangin: "dikurangi",
  ngubah: "mengubah",
  diubahin: "diubah",
  ngambil: "mengambil",
  ngambilin: "mengambilkan",
  diambilin: "diambilkan",
  nganter: "mengantar",
  nganterin: "mengantarkan",
  ngumpulin: "mengumpulkan",
  dikumpulin: "dikumpulkan",
  ngasihnya: "memberikannya",
  nginfoin: "menginformasikan",
  diinfoin: "diinformasikan",
  infoin: "informasikan",
  kabarin: "kabari",
  dikabarin: "dikabari",
  hubungin: "hubungi",
  dihubungin: "dihubungi",
  jelasin: "jelaskan",
  dijelasin: "dijelaskan",
  tunjukin: "tunjukkan",
  ditunjukin: "ditunjukkan",
  ingetin: "ingatkan",
  diingetin: "diingatkan",
  pastiin: "pastikan",
  samain: "samakan",
  disamain: "disamakan",
  sesuaiin: "sesuaikan",
  disesuaiin: "disesuaikan",
  selesaiin: "selesaikan",
  siapin: "siapkan",
  kirimnya: "pengirimannya",
  bukain: "bukakan",
  tutupin: "tutupi",
  simpen: "simpan",
  disimpen: "disimpan",
  nyimpen: "menyimpan",
  taro: "letakkan",
  taruh: "letakkan",
  ditaro: "diletakkan",
  balik: "kembali",
  balikin: "kembalikan",
  dibalikin: "dikembalikan",
  gantiin: "gantikan",
  digantiin: "digantikan",
  pindahin: "pindahkan",
  dipindahin: "dipindahkan",
  masukin: "masukkan",
  dimasukin: "dimasukkan",
  keluarin: "keluarkan",
  dikeluarin: "dikeluarkan",
  naikin: "naikkan",
  dinaikin: "dinaikkan",
  turunin: "turunkan",
  diturunin: "diturunkan",
  ceklis: "daftar periksa",
  komplen: "keluhan",
  komplain: "keluhan",
  ngaret: "terlambat",
  molor: "terlambat",
  ngelewatin: "melewati",
  kelewatan: "terlewat",
  ketinggalan: "tertinggal",
  ketemu: "bertemu",
  ketemuan: "pertemuan",
  numpuk: "menumpuk",
  mampet: "tersendat",
  macet: "terhambat",
  berantakan: "tidak teratur",
  ribet: "rumit",
  repot: "sulit",
  gampang: "mudah",
  susah: "sulit",
  mendingnya: "sebaiknya",
  beneran: "benar-benar",
  cukupnya: "secukupnya",
  sekarangnya: "saat ini",
  kemarennya: "sebelumnya",
  dpn: "depan",
  blkg: "belakang",
  tgh: "tengah",
  sbr: "sabar",
  sbgi: "sebagai",
  sbg: "sebagai",
  dgannya: "dengannya",
  kpd: "kepada",
  thdp: "terhadap",
  trhdp: "terhadap",
  utknya: "untuknya",
  dlmnya: "dalamnya",
  sbb: "sebagai berikut",
  dll: "dan lain-lain",
  dsb: "dan sebagainya",
  dst: "dan seterusnya",
  ybs: "yang bersangkutan",
  yth: "yang terhormat",
  ttd: "tertanda",
  no: "nomor",
  hal: "perihal",
  jml: "jumlah",
  qty: "kuantitas",
};

// Protected English business, ERP, manufacturing, finance, & tech words for code-switching safety
export const CODE_SWITCHING_ENGLISH_SHIELD = new Set<string>([
  "review", "reviewed", "reviewing", "approve", "approved", "approval", "approver",
  "budget", "budgeting", "deadline", "timeline", "schedule", "scheduled", "reschedule",
  "meeting", "sync", "standup", "kickoff", "wrapup", "update", "updated", "updating",
  "upload", "uploaded", "download", "downloaded", "feedback", "issue", "issues",
  "blocker", "blockers", "target", "forecast", "forecasting", "backlog", "delivery",
  "shipment", "shipping", "freight", "customs", "invoice", "invoicing", "payment",
  "billing", "vendor", "vendors", "supplier", "suppliers", "customer", "customers",
  "client", "clients", "quotation", "quote", "purchase", "purchasing", "order", "orders",
  "stock", "inventory", "warehouse", "production", "capacity", "maintenance", "downtime",
  "overtime", "payroll", "attendance", "onboarding", "offboarding", "handover", "milestone",
  "milestones", "priority", "priorities", "quality", "reject", "rejected", "rework",
  "scrap", "yield", "batch", "lot", "leadtime", "turnover", "checklist", "spreadsheet",
  "dashboard", "report", "reports", "reporting", "summary", "minutes", "action", "actions",
  "item", "items", "follow", "followup", "confirm", "confirmed", "confirmation", "cancel",
  "cancelled", "canceled", "pending", "hold", "release", "released", "dispatch", "packing",
  "loading", "unloading", "audit", "compliance", "policy", "workflow", "blueprint",
  "sample", "samples", "prototype", "testing", "test", "deploy", "deployment", "server",
  "database", "backup", "restore", "login", "access", "account", "permission", "role",
  "ticket", "tickets", "support", "request", "requests", "claim", "refund", "margin",
  "profit", "loss", "revenue", "cost", "costs", "price", "pricing", "discount", "cashflow",
  "closing", "reconcile", "reconciliation", "journal", "ledger", "balance", "asset",
  "assets", "tax", "draft", "final", "finalize", "revision", "version", "template",
  "format", "export", "import", "share", "shared", "sharing", "submit", "submitted",
  "check", "checked", "checking", "track", "tracking", "monitor", "monitoring", "progress",
  "status", "plan", "planning", "project", "projects", "task", "tasks", "sprint", "scope",
  "brief", "pitch", "deck", "slide", "slides", "email", "chat", "call", "video", "screen",
  "banner", "background", "camera", "mic", "audio", "record", "recording", "transcript",
  "caption", "captions", "link", "file", "files", "folder", "sheet", "doc", "docs",
  "document", "system", "module", "feature", "bug", "fix", "fixed", "patch", "hotfix",
  "alert", "warning", "error", "log", "logs", "metric", "metrics", "kpi", "sla", "sop",
  "shift", "line", "plant", "floor", "machine", "tooling", "sparepart", "spareparts",
  "raw", "material", "materials", "finish", "finished", "goods", "packaging", "label",
  "barcode", "qrcode", "scanner", "driver", "truck", "fleet", "route", "container",
  "pallet", "carton", "unit", "units", "piece", "pieces", "pcs", "box", "boxes", "set",
  "sets", "roll", "rolls", "kg", "gram", "liter", "meter", "mm", "cm",
  "urgent", "critical", "normal", "low", "high", "medium", "open", "closed", "done",
  "ready", "active", "inactive", "delay", "delayed", "rush", "express", "standard",
  "custom", "manual", "auto", "automatic", "online", "offline", "live", "direct",
  "internal", "external", "regional", "national", "global", "local", "remote", "hybrid",
  "team", "manager", "supervisor", "director", "staff", "operator", "engineer", "finance",
  "accounting", "sales", "marketing", "procurement", "logistics", "operations", "admin",
  "host", "cohost", "lobby", "room", "code", "invite", "guest", "member", "user",
  "note", "notes", "comment", "comments", "mention", "assign", "assigned", "owner",
  "handle", "handled", "handling", "push", "pull", "merge", "split", "filter", "sort",
  "search", "print", "scan", "sign", "signed", "signature", "stamp", "verify", "verified",
  "valid", "invalid", "mismatch", "shortage", "surplus", "variance", "buffer", "safety",
  "lead", "lag", "bottleneck", "throughput", "output", "input", "efficiency", "utilization",
]);

// Valid Indonesian reduplicated words that MUST NOT be collapsed by stutter removal
const VALID_REDUPLICATIONS = new Set([
  "masing", "tiba", "hati", "kira", "rata", "pagi", "sama", "cepat", "pelan", "baik",
  "benar", "lama", "kadang", "sering", "macam", "barang", "orang", "teman", "bapak",
  "ibu", "anak", "hari", "bulan", "tahun", "hal", "poin", "data", "bahan", "mesin",
  "proyek", "dokumen", "laporan", "catatan", "bagian", "tahap", "rencana", "target",
  "kendala", "masalah", "risiko", "keputusan", "angka", "nilai", "biaya", "harga",
  "stok", "gudang", "pesanan", "pelanggan", "pemasok", "rekan", "kawan", "pihak",
  "lain", "apa", "siapa", "mana", "kapan", "jangan", "bukan", "sangat", "sedikit",
]);

// Multi-word colloquial idioms -> clean Indonesian phrases
const MULTI_WORD_COLLOQUIAL_PATTERNS: Array<[RegExp, string]> = [
  [/\b(?:gak|ga|nggak|ngga|enggak)\s+(?:papa|apa\s*apa)\b/gi, "tidak apa-apa"],
  [/\b(?:gak|ga|nggak|ngga|enggak)\s+ada\b/gi, "tidak ada"],
  [/\b(?:gak|ga|nggak|ngga|enggak)\s+bisa\b/gi, "tidak bisa"],
  [/\b(?:gak|ga|nggak|ngga|enggak)\s+usah\b/gi, "tidak perlu"],
  [/\b(?:gak|ga|nggak|ngga|enggak)\s+tau\b/gi, "tidak tahu"],
  [/\b(?:gak|ga|nggak|ngga|enggak)\s+jadi\b/gi, "tidak jadi"],
  [/\b(?:gak|ga|nggak|ngga|enggak)\s+masuk\b/gi, "tidak masuk"],
  [/\b(?:belum|blm|belom)\s+sempet\b/gi, "belum sempat"],
  [/\b(?:udah|udh|dah)\s+(?:beres|kelar)\b/gi, "sudah selesai"],
  [/\bminggu\s+dpn\b/gi, "minggu depan"],
  [/\bbulan\s+dpn\b/gi, "bulan depan"],
  [/\btahun\s+dpn\b/gi, "tahun depan"],
  [/\bterima\s*kasih\s+bgt\b/gi, "terima kasih banyak"],
  [/\bmakasih\s+bgt\b/gi, "terima kasih banyak"],
  [/\bmakasih\s+banyak\b/gi, "terima kasih banyak"],
  [/\bdi\s+mana\b/gi, "di mana"],
  [/\bke\s+mana\b/gi, "ke mana"],
  [/\bdari\s+mana\b/gi, "dari mana"],
  [/\bdi\s+sini\b/gi, "di sini"],
  [/\bdi\s+sana\b/gi, "di sana"],
  [/\bdi\s+situ\b/gi, "di situ"],
  [/\bdi\s+atas\b/gi, "di atas"],
  [/\bdi\s+bawah\b/gi, "di bawah"],
  [/\bdi\s+dalam\b/gi, "di dalam"],
  [/\bdi\s+luar\b/gi, "di luar"],
  [/\bfollow\s+up\b/gi, "follow-up"],
];

// Indonesian + English code-switching hybrid affix rules (EYD V hyphenation)
const CODE_SWITCH_HYBRID_RULES: Array<[RegExp, (match: string, group1: string) => string]> = [
  // Passive prefix `di-` + English verb (both spaced `di review` and fused `direview`)
  [
    /\bdi[\s-]*(review|approve|update|share|submit|cancel|check|confirm|upload|download|print|export|import|handle|track|assign|deploy|test|fix|hold|release|dispatch|verify|reconcile|schedule|reschedule|close|open|lock|unlock|mute|unmute|record|follow-up|follow\s+up)\b/gi,
    (_m, verb: string) => `di-${verb.toLowerCase().replace(/\s+/g, "-")}`,
  ],
  // Active prefix `me-` / `meng-` / `nge-` + English verb
  [
    /\b(?:me|meng|nge)[\s-]*(review|approve|update|share|submit|cancel|check|confirm|upload|download|print|export|import|handle|track|assign|deploy|test|fix|push|pull|sync|follow-up|follow\s+up)\b/gi,
    (_m, verb: string) => {
      const cleanVerb = verb.toLowerCase().replace(/\s+/g, "-");
      const prefix = /^[aeiou]/i.test(cleanVerb) ? "meng" : "me";
      return `${prefix}-${cleanVerb}`;
    },
  ],
  // English business noun + Indonesian enclitic `-nya` (`budget nya` -> `budget-nya`)
  [
    /\b(budget|deadline|timeline|schedule|report|invoice|vendor|supplier|customer|client|stock|inventory|target|issue|blocker|feedback|meeting|progress|status|order|shipment|delivery|payment|billing|margin|cost|price|file|link|ticket|draft|revision|version|template|format|sample|batch|shift|line|module|feature|project|task|sprint|scope|slide|deck|email|chat|audio|video|camera|banner|background|recording|transcript|caption|summary|minutes|approval|request|claim|audit|policy|workflow|capacity|overtime|payroll|forecast|backlog|leadtime|quality|rework|scrap|yield)\s+nya\b/gi,
    (_m, noun: string) => `${noun.toLowerCase()}-nya`,
  ],
];

// Proper Indonesian days, months, currency, timezones, and ERP acronyms for casing restoration
const CANONICAL_UPPERCASE_ACRONYMS = new Set([
  "ERP", "BOM", "BOP", "PPIC", "MRP", "WOT", "QC", "QA", "GRN", "NCR", "SOP", "SKU",
  "HPP", "AR", "AP", "PO", "PR", "SO", "DO", "SJ", "NTP", "HR", "HRIS", "KPI", "SLA",
  "UI", "API", "PDF", "CSV", "PIC", "EOD", "ASAP", "IPQC", "OEE", "CAD", "ISA", "MES",
  "FIFO", "FEFO", "GL", "VAT", "PPN", "PPH", "NPWP", "SKB", "SPV", "CEO", "CFO", "CTO",
  "BOD", "OPS", "WIB", "WITA", "WIT", "IDR", "USD", "SGD", "EUR", "RMB", "CNY", "JPY",
  "PT", "CV", "TBK", "KBBI", "EYD", "ASR", "AI", "IT",
]);

const PROPER_CASE_INDONESIAN_TERMS: Record<string, string> = {
  senin: "Senin",
  selasa: "Selasa",
  rabu: "Rabu",
  kamis: "Kamis",
  jumat: "Jumat",
  "jum'at": "Jumat",
  sabtu: "Sabtu",
  minggu: "Minggu",
  januari: "Januari",
  februari: "Februari",
  maret: "Maret",
  april: "April",
  mei: "Mei",
  juni: "Juni",
  juli: "Juli",
  agustus: "Agustus",
  september: "September",
  oktober: "Oktober",
  november: "November",
  desember: "Desember",
  indonesia: "Indonesia",
  jakarta: "Jakarta",
  surabaya: "Surabaya",
  bandung: "Bandung",
  semarang: "Semarang",
  medan: "Medan",
  makassar: "Makassar",
  rp: "Rp",
  pph: "PPh",
};

/**
 * Pass 1: Removes spoken hesitation fillers ("eh", "emm", "anu", "hmm") and
 * collapses accidental ASR stutters ("yang yang" -> "yang") while preserving valid reduplications.
 */
export function cleanSpokenFillersAndStutters(raw: string): {
  text: string;
  changes: Array<{ from: string; to: string; reason: string }>;
} {
  let working = String(raw || "").replace(/\s+/g, " ").trim();
  const changes: Array<{ from: string; to: string; reason: string }> = [];
  if (!working) return { text: "", changes };

  // Remove standalone spoken hesitation fillers (only when utterance has other content)
  const withoutFillers = working
    .replace(/(?:^|\s)(?:eh+|em+|emm+|hmm+|hm+|uhm+|umm+|eee+|aaa+|anu)(?=[,\s.!?;:]|$)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (withoutFillers && withoutFillers !== working) {
    changes.push({ from: "spoken-filler", to: "", reason: "ASR filler cleanup" });
    working = withoutFillers;
  }

  // Collapse accidental repeated words ("yang yang" -> "yang") unless valid Indonesian reduplication
  const tokens = working.split(/\s+/);
  const deduped: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const curr = tokens[i];
    const prev = deduped[deduped.length - 1];
    const cleanCurr = curr.toLowerCase().replace(/[^a-z]/g, "");
    const cleanPrev = prev ? prev.toLowerCase().replace(/[^a-z]/g, "") : "";
    if (
      prev &&
      cleanCurr.length >= 2 &&
      cleanCurr === cleanPrev &&
      !VALID_REDUPLICATIONS.has(cleanCurr)
    ) {
      changes.push({ from: `${prev} ${curr}`, to: prev, reason: "ASR stutter collapse" });
      continue;
    }
    deduped.push(curr);
  }
  working = deduped.join(" ");

  // Apply multi-word colloquial idioms before token-level pass
  for (const [regex, replacement] of MULTI_WORD_COLLOQUIAL_PATTERNS) {
    const before = working;
    working = working.replace(regex, replacement);
    if (before !== working) {
      changes.push({ from: "idiom", to: replacement, reason: "IndoCollex phrase" });
    }
  }

  return { text: working, changes };
}

/**
 * Pass 3: Formats Indonesian-English code-switched hybrid affixes cleanly per EYD V
 * (e.g. "di review" -> "di-review", "budget nya" -> "budget-nya").
 */
export function applyCodeSwitchingHybridAffixes(input: string): {
  text: string;
  changes: Array<{ from: string; to: string; reason: string }>;
} {
  let working = input;
  const changes: Array<{ from: string; to: string; reason: string }> = [];

  for (const [regex, replacer] of CODE_SWITCH_HYBRID_RULES) {
    const before = working;
    working = working.replace(regex, replacer as any);
    if (before !== working) {
      changes.push({ from: "code-switch", to: "EYD-hybrid", reason: "ID-EN code-switching" });
    }
  }

  return { text: working, changes };
}

/**
 * Pass 5: Restores Indonesian punctuation (discourse commas, contrastive conjunction commas,
 * interrogative "?" detection) and proper casing (days, months, Rp/WIB, ERP acronyms).
 */
export function restoreIndonesianPunctuationAndCasing(input: string): string {
  let text = String(input || "").replace(/\s+/g, " ").trim();
  if (!text) return "";

  // 1. Insert comma after common Indonesian opening discourse markers when followed by more words
  const openingMarkers =
    /^(selamat pagi|selamat siang|selamat sore|selamat malam|halo|baik|oke|mohon maaf|terima kasih banyak|terima kasih|menurut saya|pertama|kedua|ketiga|selanjutnya|terakhir|sementara itu|selain itu|oleh karena itu|kalau begitu|intinya|singkatnya|nah|jadi)(?=\s+[a-z0-9])/i;
  text = text.replace(openingMarkers, "$1,");

  // 2. Insert comma before contrastive/conclusive conjunctions inside longer clauses
  const midClauseConj = /\b(tetapi|melainkan|sedangkan|namun|sehingga|padahal)\b/gi;
  text = text.replace(midClauseConj, (match, _p1, offset: number, fullStr: string) => {
    const prefix = fullStr.slice(0, offset).trim();
    const prefixWordCount = prefix.split(/\s+/).filter(Boolean).length;
    if (prefixWordCount >= 3 && !/[,.;:!?]$/.test(prefix)) {
      return `, ${match.toLowerCase()}`;
    }
    return match;
  });

  // Clean up any accidental double spaces before commas
  text = text.replace(/\s+,/g, ",").replace(/,\s*,+/g, ",").replace(/\s+/g, " ").trim();

  // 3. Restore proper casing for days, months, currency, timezones, and ERP acronyms
  const words = text.split(/\s+/);
  const cased = words.map((rawWord, idx) => {
    const m = rawWord.match(/^([^A-Za-z0-9]*)([A-Za-z0-9'-]+)([^A-Za-z0-9]*)$/);
    if (!m) return rawWord;
    const [, lead, core, trail] = m;
    const lower = core.toLowerCase();
    const upper = core.toUpperCase();

    // Preserve hyphenated hybrid forms like "di-review" or "budget-nya"
    if (core.includes("-")) {
      const hybrid = idx === 0 ? core.charAt(0).toUpperCase() + core.slice(1) : core;
      return `${lead}${hybrid}${trail}`;
    }

    if (PROPER_CASE_INDONESIAN_TERMS[lower]) {
      // Avoid capitalizing "minggu" when used as duration ("minggu depan", "2 minggu")
      if (lower === "minggu") {
        const prevLower = idx > 0 ? words[idx - 1].toLowerCase().replace(/[^a-z]/g, "") : "";
        const nextLower = idx + 1 < words.length ? words[idx + 1].toLowerCase().replace(/[^a-z]/g, "") : "";
        if (
          prevLower === "hari" ||
          nextLower === "pagi" ||
          nextLower === "siang" ||
          nextLower === "sore" ||
          nextLower === "malam"
        ) {
          return `${lead}Minggu${trail}`;
        }
        return rawWord;
      }
      return `${lead}${PROPER_CASE_INDONESIAN_TERMS[lower]}${trail}`;
    }

    if (CANONICAL_UPPERCASE_ACRONYMS.has(upper) && lower !== "do" && lower !== "so" && lower !== "no" && lower !== "ai") {
      return `${lead}${upper}${trail}`;
    }
    // Only uppercase ambiguous 2-letter acronyms ("DO", "SO", "AR", "AP") if already uppercase or paired with numbers/ERP context
    if ((lower === "do" || lower === "so") && core === upper) {
      return `${lead}${upper}${trail}`;
    }

    return rawWord;
  });

  text = cased.join(" ");

  // 4. Capitalize first letter of sentence and letter after sentence-ending punctuation
  text = text.charAt(0).toUpperCase() + text.slice(1);
  text = text.replace(/([.!?]\s+)([a-z])/g, (_m, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);

  // 5. Determine terminal punctuation ("?" for Indonesian questions vs "." for statements)
  if (!/[.!?]$/.test(text)) {
    const lowerText = text.toLowerCase();
    const isImperative = /^(tolong|mohon|silakan|harap|pastikan|segera)\b/.test(lowerText);
    const hasInterrogativeStart =
      /^(apakah|apa\s+(?:kabar|penyebab|kendala|masalah|rencana|hasil|status|target|alasan)|bagaimana|mengapa|kapan|siapa|berapa|di\s+mana|ke\s+mana|dari\s+mana|sudahkah|bisakah|dapatkah|mungkinkah|apakah)\b/.test(
        lowerText,
      );
    const hasMidInterrogative =
      /\b(apakah|bagaimana|mengapa|kapan|berapa|di\s+mana|ke\s+mana|dari\s+mana|sudah\s+belum|bisa\s+tidak|jadi\s+tidak|benar\s+tidak|ada\s+kendala|ada\s+pertanyaan|ada\s+masukan|ada\s+update)\b/.test(
        lowerText,
      );
    const hasQuestionTag = !isImperative && /\b(ya|kan|bukan|betul|benar)$/.test(lowerText) && words.length >= 4;

    if (hasInterrogativeStart || (!isImperative && hasMidInterrogative) || hasQuestionTag) {
      text = `${text}?`;
    } else {
      text = `${text}.`;
    }
  }

  return text;
}
