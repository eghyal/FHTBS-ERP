/**
 * Meetily Bilingual (Indonesian KBBI-V + English) Transcription & Local Classical ML Engine
 * 1. Audio normalization via native ffmpeg (mono 16kHz PCM WAV)
 * 2. Local multilingual ONNX Whisper speech-to-text (@huggingface/transformers) supporting Indonesian & English
 * 3. KBBI-V lexicon, Sastrawi stemmer, & SymSpell + Viterbi N-Gram repair (<10ms, zero AI/LLM)
 * 4. Active-speaker diarization alignment from WebRTC voice-activity timeline
 * 5. TF-IDF + TextRank Graph Summarizer + Multinomial Naive Bayes Action/Decision/Risk Extractor
 */

import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import {
  detectSpokenLanguage,
  getKbbiEngineStatus,
} from "./kbbiDictionaryService.ts";
import {
  classifySentenceSpeechAct,
  getLocalMlEngineStatus,
  rankSentencesWithTextRank,
  refineUtteranceLocally,
  stemIndonesianWord,
} from "./localNlpService.ts";

const execFileAsync = promisify(execFile);

export type MeetilyTemplateType =
  | "EXECUTIVE_STANDARD"
  | "DAILY_STANDUP"
  | "PROJECT_ENGINEERING"
  | "PROCUREMENT_QC"
  | "SALES_FINANCE";

export interface TranscriptSegment {
  id: string;
  startSec: number;
  endSec: number;
  speakerUsername: string;
  speakerName: string;
  department: string;
  text: string;
  rawText?: string;
  language?: "id" | "en";
  source: "LIVE_CAPTION" | "LOCAL_WHISPER" | "MANUAL";
}

export interface SpeakerActivityEvent {
  username: string;
  display_name?: string;
  department?: string;
  offset_seconds: number;
  duration_seconds?: number;
}

export interface MeetingRosterMember {
  username: string;
  displayName: string;
  department: string;
  role?: string;
}

export interface MeetingLinkedEntity {
  entity_type: string;
  entity_id: string;
  entity_label: string;
  entity_status?: string;
}

export interface DraftActionTask {
  draftId: string;
  title: string;
  description: string;
  assigneeUsername: string;
  department: string;
  priority: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  dueDate: string; // YYYY-MM-DDTHH:mm:ss
  linkedEntityType?: string;
  linkedEntityId?: string;
  linkedEntityLabel?: string;
  sourceTimestampSec?: number;
  confidence: "HIGH" | "MEDIUM";
}

export interface MeetilySummaryOutput {
  templateType: MeetilyTemplateType;
  engineUsed: string;
  language?: "id" | "en";
  summaryMarkdown: string;
  decisions: string[];
  risks: string[];
  draftTasks: DraftActionTask[];
}

export const MEETILY_TEMPLATES: Array<{
  id: MeetilyTemplateType;
  label: string;
  labelId: string;
  description: string;
  sections: string[];
  sectionsId: string[];
}> = [
  {
    id: "EXECUTIVE_STANDARD",
    label: "Executive Standard",
    labelId: "Standar Eksekutif",
    description: "Overview, key decisions, discussion highlights, risks, and owner-bound action items.",
    sections: ["Executive Overview", "Key Decisions", "Discussion Highlights", "Risks & Blockers", "Action Items"],
    sectionsId: ["Ringkasan Eksekutif", "Keputusan Utama", "Sorotan Pembahasan", "Risiko & Kendala", "Tindak Lanjut"],
  },
  {
    id: "DAILY_STANDUP",
    label: "Daily Standup / Production Sync",
    labelId: "Sinkronisasi Harian / Produksi",
    description: "Completed work, active shop-floor priorities, bottlenecks, and shift handoffs.",
    sections: ["Shift / Sync Overview", "Completed & Progress", "Blockers & Line Impact", "Immediate Follow-Ups"],
    sectionsId: ["Ringkasan Sinkronisasi", "Progres & Selesai", "Kendala & Dampak Lini", "Tindak Lanjut Segera"],
  },
  {
    id: "PROJECT_ENGINEERING",
    label: "Project & Engineering Review",
    labelId: "Tinjauan Proyek & Teknik",
    description: "Technical milestones, BOM/BOP revisions, engineering risks, and deliverables.",
    sections: ["Project Scope & Status", "Technical & BOM/BOP Decisions", "Engineering Risks", "Deliverable Deadlines"],
    sectionsId: ["Ruang Lingkup & Status Proyek", "Keputusan Teknis & BOM/BOP", "Risiko Teknis", "Tenggat Deliverable"],
  },
  {
    id: "PROCUREMENT_QC",
    label: "Procurement & Quality Escalation",
    labelId: "Eskalasi Pengadaan & Kualitas",
    description: "Supplier/material status, QC inspection findings, containment, and corrective actions.",
    sections: ["Incident / Supply Context", "Root Cause & Containment Decisions", "Quality & Supply Risks", "Corrective Action Plan"],
    sectionsId: ["Konteks Pasokan & Insiden", "Akar Masalah & Keputusan Penanganan", "Risiko Kualitas & Pasokan", "Rencana Tindakan Korektif"],
  },
  {
    id: "SALES_FINANCE",
    label: "Sales & Finance Alignment",
    labelId: "Penyelarasan Penjualan & Keuangan",
    description: "Commercial pipeline decisions, quotation/AR alignment, approvals, and payment follow-ups.",
    sections: ["Commercial & Financial Summary", "Approved Commitments", "Revenue / Collection Risks", "Assigned Follow-Ups"],
    sectionsId: ["Ringkasan Komersial & Keuangan", "Komitmen Disetujui", "Risiko Pendapatan & Penagihan", "Tindak Lanjut Terjadwal"],
  },
];

// Lazy-loaded local multilingual ONNX Whisper pipeline singleton
let whisperPipelinePromise: Promise<any> | null = null;
let whisperLoadError: string | null = null;

function getConfiguredWhisperModel(): string {
  return process.env.WHISPER_MODEL_ID || "onnx-community/whisper-small";
}

async function getWhisperPipeline() {
  if (whisperPipelinePromise) return whisperPipelinePromise;
  const modelId = getConfiguredWhisperModel();
  whisperPipelinePromise = (async () => {
    try {
      const transformersPkg = "@huggingface/transformers";
      const transformers: any = await import(/* @vite-ignore */ transformersPkg);
      if (transformers.env) {
        transformers.env.cacheDir = path.join(process.cwd(), "data", "meetily-models");
        transformers.env.allowLocalModels = true;
      }
      const pipe = await transformers.pipeline("automatic-speech-recognition", modelId, {
        dtype: "q8",
      });
      whisperLoadError = null;
      return pipe;
    } catch (err: any) {
      whisperLoadError = err?.message || "Local Whisper runtime unavailable";
      whisperPipelinePromise = null;
      throw err;
    }
  })();
  return whisperPipelinePromise;
}

export function getMeetilyEngineStatus() {
  const localMl = getLocalMlEngineStatus();
  const kbbi = getKbbiEngineStatus();
  return {
    whisperModel: getConfiguredWhisperModel(),
    whisperReady: whisperPipelinePromise !== null && !whisperLoadError,
    whisperNotice: whisperLoadError,
    zeroExternalAi: true,
    summaryEngine: "LOCAL_ML_KBBI_V",
    localMl,
    kbbi,
  };
}

/**
 * Extracts mono 16kHz PCM Float32 audio samples using native ffmpeg
 */
async function extractPcm16kFloat32(inputFilePath: string): Promise<Float32Array> {
  const tmpRawPath = path.join(
    os.tmpdir(),
    `meetily-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.f32`,
  );
  try {
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-i",
        inputFilePath,
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "f32le",
        tmpRawPath,
      ],
      { timeout: 90000, maxBuffer: 10 * 1024 * 1024 },
    );

    const buf = await fs.promises.readFile(tmpRawPath);
    const sampleCount = Math.floor(buf.byteLength / 4);
    const samples = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      samples[i] = buf.readFloatLE(i * 4);
    }
    return samples;
  } finally {
    fs.promises.unlink(tmpRawPath).catch(() => {});
  }
}

/**
 * Resolves the most probable speaker at a given timestamp using recorded WebRTC VAD events
 */
function resolveSpeakerAtTime(
  offsetSec: number,
  speakerEvents: SpeakerActivityEvent[],
  fallbackHost: MeetingRosterMember,
): { username: string; displayName: string; department: string } {
  if (!speakerEvents || speakerEvents.length === 0) {
    return {
      username: fallbackHost.username,
      displayName: fallbackHost.displayName,
      department: fallbackHost.department,
    };
  }
  let closest: SpeakerActivityEvent | null = null;
  let bestDist = Infinity;
  for (const ev of speakerEvents) {
    const start = ev.offset_seconds;
    const end = start + (ev.duration_seconds || 3);
    if (offsetSec >= start - 1 && offsetSec <= end + 1) {
      return {
        username: ev.username,
        displayName: ev.display_name || ev.username,
        department: ev.department || "GENERAL",
      };
    }
    const dist = Math.abs(offsetSec - start);
    if (dist < bestDist) {
      bestDist = dist;
      closest = ev;
    }
  }
  if (closest && bestDist <= 12) {
    return {
      username: closest.username,
      displayName: closest.display_name || closest.username,
      department: closest.department || "GENERAL",
    };
  }
  return {
    username: fallbackHost.username,
    displayName: fallbackHost.displayName,
    department: fallbackHost.department,
  };
}

/**
 * Normalizes an array of transcript segments with KBBI-V + Sastrawi + Viterbi N-Gram repair
 */
export async function normalizeTranscriptSegmentsWithKbbi(
  segments: TranscriptSegment[],
  options?: {
    preferredLanguage?: "id" | "en";
    meetingTitle?: string;
    rosterNames?: string[];
    linkedEntityLabels?: string[];
  },
): Promise<TranscriptSegment[]> {
  const out: TranscriptSegment[] = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const sourceRaw = seg.rawText || seg.text;
    const prevSlice = out.slice(-2).map((u) => ({ speakerName: u.speakerName, text: u.text }));

    const refined = await refineUtteranceLocally({
      rawText: sourceRaw,
      preferredLanguage: seg.language || options?.preferredLanguage,
      previousUtterances: prevSlice,
      meetingTitle: options?.meetingTitle,
      rosterNames: options?.rosterNames,
      linkedEntityLabels: options?.linkedEntityLabels,
    });
    out.push({
      ...seg,
      rawText: sourceRaw,
      text: refined.finalText,
      language: refined.kbbi.language,
    });
  }
  return out;
}

/**
 * Meetily On-Server Multilingual Whisper + Local ML KBBI-V Transcription Pipeline
 * Converts media via ffmpeg -> runs multilingual ONNX Whisper (id/en) -> aligns speaker diarization -> repairs via KBBI-V + Viterbi
 */
export async function transcribeRecordingLocally(params: {
  filePath: string;
  speakerEvents: SpeakerActivityEvent[];
  fallbackHost: MeetingRosterMember;
  existingLiveSegments?: TranscriptSegment[];
  preferredLanguage?: "id" | "en";
  meetingTitle?: string;
  rosterNames?: string[];
  linkedEntityLabels?: string[];
}): Promise<{ segments: TranscriptSegment[]; fullText: string; engine: string; language: "id" | "en" }> {
  const existing = (params.existingLiveSegments || []).filter((s) => s.text.trim().length > 0);
  const lang = params.preferredLanguage || "id";

  try {
    const samples = await extractPcm16kFloat32(params.filePath);
    if (samples.length < 3200) {
      if (existing.length > 0) {
        const polished = await normalizeTranscriptSegmentsWithKbbi(existing, {
          preferredLanguage: lang,
          meetingTitle: params.meetingTitle,
          rosterNames: params.rosterNames,
          linkedEntityLabels: params.linkedEntityLabels,
        });
        return {
          segments: polished,
          fullText: formatSegmentsAsPlainText(polished),
          engine: "MEETILY_LIVE_CAPTIONS_KBBI",
          language: detectDominantLanguage(polished),
        };
      }
      return { segments: [], fullText: "", engine: "MEETILY_LOCAL_WHISPER", language: lang };
    }

    // Check RMS energy to avoid running inference on completely silent tracks
    let sumSq = 0;
    const step = Math.max(1, Math.floor(samples.length / 8000));
    let count = 0;
    for (let i = 0; i < samples.length; i += step) {
      sumSq += samples[i] * samples[i];
      count++;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, count));
    if (rms < 0.0008 && existing.length > 0) {
      const polished = await normalizeTranscriptSegmentsWithKbbi(existing, {
        preferredLanguage: lang,
        meetingTitle: params.meetingTitle,
        rosterNames: params.rosterNames,
        linkedEntityLabels: params.linkedEntityLabels,
      });
      return {
        segments: polished,
        fullText: formatSegmentsAsPlainText(polished),
        engine: "MEETILY_LIVE_CAPTIONS_KBBI",
        language: detectDominantLanguage(polished),
      };
    }

    const pipe = await getWhisperPipeline();
    const isEnglishOnlyModel = getConfiguredWhisperModel().endsWith(".en");
    const whisperOpts: Record<string, any> = {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: true,
    };
    if (!isEnglishOnlyModel) {
      whisperOpts.language = lang === "en" ? "english" : "indonesian";
      whisperOpts.task = "transcribe";
    }

    const result = await pipe(samples, whisperOpts);

    const rawChunks: Array<{ timestamp?: [number, number | null]; text: string }> = Array.isArray(
      result?.chunks,
    )
      ? result.chunks
      : result?.text
        ? [{ timestamp: [0, Math.round(samples.length / 16000)], text: String(result.text) }]
        : [];

    const rawSegments: TranscriptSegment[] = [];
    let idx = 1;
    for (const chunk of rawChunks) {
      const cleaned = String(chunk.text || "").trim();
      if (!cleaned || /^\[?(BLANK_AUDIO|Silence|Music|Musik)\]?$/i.test(cleaned)) continue;
      const startSec = Number(chunk.timestamp?.[0] ?? 0);
      const endSec = Number(chunk.timestamp?.[1] ?? startSec + 5);
      const speaker = resolveSpeakerAtTime(startSec, params.speakerEvents, params.fallbackHost);
      rawSegments.push({
        id: `SEG-W-${idx++}`,
        startSec: Math.max(0, Math.round(startSec * 10) / 10),
        endSec: Math.max(startSec, Math.round(endSec * 10) / 10),
        speakerUsername: speaker.username,
        speakerName: speaker.displayName,
        department: speaker.department,
        text: cleaned,
        rawText: cleaned,
        language: detectSpokenLanguage(cleaned),
        source: "LOCAL_WHISPER",
      });
    }

    if (rawSegments.length === 0 && existing.length > 0) {
      const polished = await normalizeTranscriptSegmentsWithKbbi(existing, {
        preferredLanguage: lang,
        meetingTitle: params.meetingTitle,
        rosterNames: params.rosterNames,
        linkedEntityLabels: params.linkedEntityLabels,
      });
      return {
        segments: polished,
        fullText: formatSegmentsAsPlainText(polished),
        engine: "MEETILY_LIVE_CAPTIONS_KBBI",
        language: detectDominantLanguage(polished),
      };
    }

    const normalizedSegments = await normalizeTranscriptSegmentsWithKbbi(rawSegments, {
      preferredLanguage: lang,
      meetingTitle: params.meetingTitle,
      rosterNames: params.rosterNames,
      linkedEntityLabels: params.linkedEntityLabels,
    });

    return {
      segments: normalizedSegments,
      fullText: formatSegmentsAsPlainText(normalizedSegments),
      engine: "MEETILY_WHISPER_KBBI",
      language: detectDominantLanguage(normalizedSegments),
    };
  } catch (err) {
    console.warn("[MeetilyEngine] Local Whisper fallback triggered:", (err as Error)?.message);
    if (existing.length > 0) {
      const polished = await normalizeTranscriptSegmentsWithKbbi(existing, {
        preferredLanguage: lang,
        meetingTitle: params.meetingTitle,
        rosterNames: params.rosterNames,
        linkedEntityLabels: params.linkedEntityLabels,
      });
      return {
        segments: polished,
        fullText: formatSegmentsAsPlainText(polished),
        engine: "MEETILY_LIVE_CAPTIONS_KBBI",
        language: detectDominantLanguage(polished),
      };
    }
    throw err;
  }
}

export function formatTimestamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatSegmentsAsPlainText(segments: TranscriptSegment[]): string {
  return segments
    .map(
      (s) =>
        `[${formatTimestamp(s.startSec)}] ${s.speakerName || s.speakerUsername} (${s.department || "TEAM"}): ${s.text}`,
    )
    .join("\n");
}

function detectDominantLanguage(segments: TranscriptSegment[]): "id" | "en" {
  if (segments.length === 0) return "id";
  const combined = segments.map((s) => s.text).join(" ");
  return detectSpokenLanguage(combined);
}

// ============================================================================
// BILINGUAL (INDONESIAN KBBI-V + ENGLISH) CHUNKED NLP & ACTION-ITEM ENGINE
// ============================================================================

const STOP_WORDS = new Set([
  // English stopwords
  "the", "and", "for", "that", "this", "with", "from", "have", "will", "would", "could", "should",
  "about", "there", "their", "they", "them", "been", "were", "what", "when", "where", "which",
  "your", "into", "just", "like", "also", "then", "than", "some", "more", "very", "okay", "yeah",
  "well", "right", "sure", "good", "make", "need", "want", "know", "think", "going", "really",
  // Indonesian stopwords
  "yang", "dan", "dari", "untuk", "dengan", "pada", "adalah", "akan", "sudah", "belum", "bisa",
  "dapat", "harus", "perlu", "tolong", "mohon", "kami", "kita", "saya", "anda", "mereka", "ini",
  "itu", "juga", "atau", "karena", "kalau", "jika", "agar", "supaya", "sedang", "telah", "oleh",
  "dalam", "atas", "tentang", "masih", "lagi", "hanya", "saja", "bahwa", "tidak", "bukan", "jangan",
  "sekarang", "nanti", "baik", "oke", "yaa", "nah", "jadi", "seperti", "semua", "setiap", "ada",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

/**
 * Resolves Indonesian & English natural-language deadline expressions relative to a meeting date
 */
export function parseNaturalDeadline(text: string, baseDate = new Date()): string {
  const lower = text.toLowerCase();
  const target = new Date(baseDate.getTime());
  target.setHours(17, 0, 0, 0);

  // Explicit ISO YYYY-MM-DD
  const isoMatch = lower.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (isoMatch) {
    const d = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]), 17, 0, 0);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }

  // "today" / "hari ini" / "sore ini" / "malam ini" / "eod"
  if (/\b(today|eod|end of day|this afternoon|tonight|hari ini|sore ini|malam ini|siang ini|sekarang juga)\b/.test(lower)) {
    return target.toISOString();
  }

  // "lusa" (day after tomorrow)
  if (/\blusa\b/.test(lower)) {
    target.setDate(target.getDate() + 2);
    return target.toISOString();
  }

  // "tomorrow" / "besok"
  if (/\b(tomorrow|besok|esok)\b/.test(lower)) {
    target.setDate(target.getDate() + 1);
    return target.toISOString();
  }

  // "in N days" / "dalam N hari" / "N hari lagi"
  const inDays = lower.match(/\b(?:in|within|dalam)\s+(\d{1,2})\s+(?:days?|hari)\b|\b(\d{1,2})\s+hari\s+lagi\b/);
  if (inDays) {
    const days = Number(inDays[1] || inDays[2]);
    target.setDate(target.getDate() + Math.max(1, Math.min(60, days)));
    return target.toISOString();
  }

  // "end of week" / "akhir minggu" / "akhir pekan"
  if (/\b(end of (?:the )?week|akhir minggu|akhir pekan)\b/.test(lower)) {
    const day = target.getDay();
    const diff = day <= 5 ? 5 - day : 6;
    target.setDate(target.getDate() + Math.max(1, diff));
    return target.toISOString();
  }

  // "next week" / "minggu depan" / "pekan depan"
  if (/\b(next week|minggu depan|pekan depan)\b/.test(lower)) {
    target.setDate(target.getDate() + 7);
    return target.toISOString();
  }

  // English & Indonesian weekdays
  const weekdayGroups = [
    ["sunday", "minggu"],
    ["monday", "senin"],
    ["tuesday", "selasa"],
    ["wednesday", "rabu"],
    ["thursday", "kamis"],
    ["friday", "jumat"],
    ["saturday", "sabtu"],
  ];
  for (let i = 0; i < weekdayGroups.length; i++) {
    const pattern = weekdayGroups[i].join("|");
    if (new RegExp(`\\b(?:by|on|next|this|hari|pada|sebelum|maksimal)?\\s*(?:${pattern})\\b`).test(lower)) {
      const currentDay = target.getDay();
      let delta = i - currentDay;
      if (delta <= 0) delta += 7;
      target.setDate(target.getDate() + delta);
      return target.toISOString();
    }
  }

  // Default: 3 days ahead
  target.setDate(target.getDate() + 3);
  return target.toISOString();
}

function inferPriority(text: string): "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" {
  const lower = text.toLowerCase();
  if (/\b(critical|urgent|immediately|asap|blocker|stoppage|shutdown|p0|emergency|kritis|darurat|mendesak|berhenti total|fatal)\b/.test(lower)) {
    return "CRITICAL";
  }
  if (/\b(high priority|priority|today|eod|tomorrow|escalat|overdue|deadline|must|segera|prioritas|penting|hari ini|besok|harus|terlambat)\b/.test(lower)) {
    return "HIGH";
  }
  if (/\b(low priority|later|nice to have|optional|when possible|opsional|nanti saja|tidak mendesak)\b/.test(lower)) {
    return "LOW";
  }
  return "MEDIUM";
}

function resolveAssigneeFromSentence(
  sentence: string,
  speaker: { username: string; department: string },
  roster: MeetingRosterMember[],
  fallbackHost: MeetingRosterMember,
): { username: string; department: string } {
  const lower = sentence.toLowerCase();

  // Check explicit mention of any participant username or first/full name
  for (const member of roster) {
    const uLower = member.username.toLowerCase();
    const nameLower = member.displayName.toLowerCase();
    const firstName = nameLower.split(/\s+/)[0];
    if (
      (uLower.length >= 3 && new RegExp(`\\b${uLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(lower)) ||
      (firstName.length >= 3 && new RegExp(`\\b${firstName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(lower))
    ) {
      return { username: member.username, department: member.department || "GENERAL" };
    }
  }

  // Bilingual department keyword routing
  const deptKeywords: Array<{ dept: string; regex: RegExp }> = [
    { dept: "FINANCE", regex: /\b(finance|invoice|payment|ledger|ar|ap|tax|accounting|budget|keuangan|faktur|tagihan|pembayaran|anggaran|pajak|pembukuan)\b/ },
    { dept: "PURCHASING", regex: /\b(procurement|purchasing|supplier|vendor|po\b|purchase order|pr\b|pembelian|pengadaan|pemasok|pesanan beli)\b/ },
    { dept: "ENGINEERING", regex: /\b(engineering|bom|bop|drawing|cad|spec|design|technical|teknik|desain|gambar kerja|spesifikasi)\b/ },
    { dept: "PRODUCTION", regex: /\b(production|shop floor|machine|wot|shift|fabrication|assembly|produksi|mesin|pabrik|lini|perakitan|fabrikasi)\b/ },
    { dept: "QA_QC", regex: /\b(qc|qa|quality|inspection|ncr|defect|reject|sample|kualitas|mutu|inspeksi|cacat|rusak|tolak)\b/ },
    { dept: "WAREHOUSE", regex: /\b(warehouse|inventory|stock|grn|dispatch|material|delivery|gudang|stok|persediaan|bahan|pengiriman|barang)\b/ },
    { dept: "PPIC", regex: /\b(ppic|mrp|schedule|planning|capacity|lead time|jadwal|perencanaan|kapasitas)\b/ },
    { dept: "SALES", regex: /\b(sales|customer|client|quotation|ntp|prospect|order|penjualan|pelanggan|klien|penawaran|pesanan)\b/ },
    { dept: "HR", regex: /\b(hr|hiring|payroll|attendance|leave|manpower|staff|sdm|personalia|gaji|absensi|cuti|karyawan)\b/ },
  ];

  for (const dk of deptKeywords) {
    if (dk.regex.test(lower)) {
      const deptMember = roster.find((m) => m.department?.toUpperCase() === dk.dept);
      if (deptMember) return { username: deptMember.username, department: deptMember.department };
    }
  }

  // First-person commitment ("I will", "saya akan", "nanti saya")
  if (/\b(i will|i'll|i am going to|i can take|let me|saya akan|nanti saya|biar saya|akan saya|aku akan)\b/.test(lower) && speaker.username) {
    return { username: speaker.username, department: speaker.department || fallbackHost.department };
  }

  return {
    username: speaker.username || fallbackHost.username,
    department: speaker.department || fallbackHost.department || "GENERAL",
  };
}

/**
 * Primary Meetily Summary & Action-Item Generator (Local Classical ML: Sastrawi + TF-IDF TextRank + Multinomial Naive Bayes + KBBI-V)
 * Zero external AI/LLM dependency. Automatically detects spoken language (`id` or `en`) and formats structured minutes.
 */
export async function generateMeetilySummary(params: {
  title: string;
  description?: string;
  agenda?: Array<{ title: string; completed?: boolean }>;
  segments: TranscriptSegment[];
  rawTextFallback?: string;
  templateType: MeetilyTemplateType;
  roster: MeetingRosterMember[];
  linkedEntities: MeetingLinkedEntity[];
  meetingDateIso?: string;
}): Promise<MeetilySummaryOutput> {
  const baseDate = params.meetingDateIso ? new Date(params.meetingDateIso) : new Date();
  const fallbackHost: MeetingRosterMember = params.roster[0] || {
    username: "admin",
    displayName: "Meeting Host",
    department: "GENERAL",
  };

  // Build normalized utterance list from segments or pasted notes
  let utterances: TranscriptSegment[] = params.segments.filter((s) => s.text.trim().length > 0);
  if (utterances.length === 0 && params.rawTextFallback?.trim()) {
    const lines = params.rawTextFallback
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);
    utterances = [];
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const m = line.match(/^(?:\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*)?([^:]{2,32}):\s*(.+)$/);
      const matchedSpeaker = m?.[2]?.trim();
      const rosterMatch = matchedSpeaker
        ? params.roster.find(
            (r) =>
              r.username.toLowerCase() === matchedSpeaker.toLowerCase() ||
              r.displayName.toLowerCase().includes(matchedSpeaker.toLowerCase()),
          )
        : undefined;
      const rawLineText = m ? m[3].trim() : line;
      const refined = await refineUtteranceLocally({
        rawText: rawLineText,
        meetingTitle: params.title,
        rosterNames: params.roster.map((r) => r.displayName),
        linkedEntityLabels: params.linkedEntities.map((e) => e.entity_label),
      });
      utterances.push({
        id: `SEG-M-${idx + 1}`,
        startSec: idx * 15,
        endSec: (idx + 1) * 15,
        speakerUsername: rosterMatch?.username || fallbackHost.username,
        speakerName: rosterMatch?.displayName || matchedSpeaker || fallbackHost.displayName,
        department: rosterMatch?.department || fallbackHost.department,
        text: refined.finalText,
        rawText: rawLineText,
        language: refined.kbbi.language,
        source: "MANUAL",
      });
    }
  } else {
    utterances = await normalizeTranscriptSegmentsWithKbbi(utterances, {
      meetingTitle: params.title,
      rosterNames: params.roster.map((r) => r.displayName),
      linkedEntityLabels: params.linkedEntities.map((e) => e.entity_label),
    });
  }

  const dominantLang = detectDominantLanguage(utterances);
  const templateMeta =
    MEETILY_TEMPLATES.find((t) => t.id === params.templateType) || MEETILY_TEMPLATES[0];

  // Sentence segmentation
  const sentences: Array<{
    text: string;
    seg: TranscriptSegment;
    tokens: string[];
  }> = [];

  for (const seg of utterances) {
    const splitSentences = seg.text
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 6);
    for (const s of splitSentences) {
      sentences.push({ text: s, seg, tokens: tokenize(s) });
    }
  }

  // Domain context words for TF-IDF + TextRank centrality boost
  const domainContextTerms: string[] = [
    params.title || "",
    params.description || "",
    ...(params.agenda || []).map((a) => a.title || ""),
    ...params.linkedEntities.map((e) => `${e.entity_type} ${e.entity_label}`),
  ];

  // Bilingual structural cue patterns fused with Multinomial Naive Bayes probabilities
  const DECISION_RE =
    /\b(decided|agreed|approved|confirmed|finalized|resolved|will proceed|signed off|locked in|concluded|selected|adopted|diputuskan|disepakati|disetujui|setuju|sepakat|final|ditetapkan|dipilih|dikonfirmasi|lanjutkan|acc)\b/i;
  const RISK_RE =
    /\b(risk|blocker|blocked|delay|delayed|shortage|issue|problem|defect|reject|ncr|pending|concern|bottleneck|overdue|escalation|warning|risiko|kendala|hambatan|terhambat|tertunda|terlambat|kekurangan|kurang|masalah|cacat|rusak|tolak|macet|habis|kosong|kritis)\b/i;
  const ACTION_RE =
    /\b(action item|todo|to-do|follow up|follow-up|i will|i'll|we will|please prepare|need to|needs to|must complete|assigned to|will send|will update|will verify|will review|will submit|will coordinate|will deliver|by tomorrow|by friday|by monday|by tuesday|by wednesday|by thursday|next week|eod|tindak lanjut|tolong|mohon|harus|perlu|siapkan|disiapkan|kirim|kirimkan|dikirim|periksa|diperiksa|dicek|perbarui|diperbarui|tinjau|koordinasi|konfirmasi|hubungi|buat|buatkan|selesaikan|diselesaikan|jadwalkan|pastikan|dipastikan|perbaiki|diperbaiki|saya akan|besok|lusa|minggu depan|hari ini)\b/i;

  const decisions: string[] = [];
  const risks: string[] = [];
  const draftTasks: DraftActionTask[] = [];
  const seenDecisions = new Set<string>();
  const seenRisks = new Set<string>();
  const seenTasks = new Set<string>();

  const stemKey = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3)
      .slice(0, 8)
      .map((w) => stemIndonesianWord(w))
      .join("_");

  const primaryEntity = params.linkedEntities[0];

  for (const item of sentences) {
    const clean = item.text.replace(/\s+/g, " ").trim();
    const key = stemKey(clean) || clean.toLowerCase().slice(0, 72);
    const nb = classifySentenceSpeechAct(clean);

    const isDecision =
      DECISION_RE.test(clean) ||
      (nb.topLabel === "DECISION" && nb.probabilities.DECISION >= 0.58 && !/\?$/.test(clean));
    const isRisk =
      RISK_RE.test(clean) ||
      (nb.topLabel === "RISK" && nb.probabilities.RISK >= 0.58 && !/\?$/.test(clean));
    const isAction =
      ACTION_RE.test(clean) ||
      (nb.topLabel === "ACTION_ITEM" && nb.probabilities.ACTION_ITEM >= 0.55 && !/\?$/.test(clean));

    if (isDecision && !seenDecisions.has(key) && decisions.length < 8) {
      seenDecisions.add(key);
      decisions.push(`${clean} (${item.seg.speakerName}, ${formatTimestamp(item.seg.startSec)})`);
    }

    if (isRisk && !seenRisks.has(key) && risks.length < 8) {
      seenRisks.add(key);
      risks.push(`${clean} (${item.seg.speakerName}, ${formatTimestamp(item.seg.startSec)})`);
    }

    if (isAction && !seenTasks.has(key) && draftTasks.length < 10) {
      seenTasks.add(key);
      const assignee = resolveAssigneeFromSentence(
        clean,
        { username: item.seg.speakerUsername, department: item.seg.department },
        params.roster,
        fallbackHost,
      );
      const dueDate = parseNaturalDeadline(clean, baseDate);
      const priority = inferPriority(clean);
      const titleClean = clean
        .replace(
          /^(action item[:\s-]*|tindak lanjut[:\s-]*|tolong\s+|mohon\s+|segera\s+|please\s+|i will\s+|i'll\s+|we will\s+|we need to\s+|saya akan\s+|kita perlu\s+)/i,
          "",
        )
        .trim();
      const shortTitle =
        titleClean.length > 96 ? `${titleClean.slice(0, 93).trim()}...` : titleClean || clean.slice(0, 96);

      const hasStrongDeadlineOrDirective =
        /\b(by |tomorrow|eod|next week|action item|assigned to|besok|lusa|hari ini|minggu depan|tolong|mohon|harus)\b/i.test(
          clean,
        ) || nb.probabilities.ACTION_ITEM >= 0.65;

      draftTasks.push({
        draftId: `DRAFT-${Date.now()}-${draftTasks.length + 1}`,
        title: shortTitle.charAt(0).toUpperCase() + shortTitle.slice(1),
        description:
          dominantLang === "id"
            ? `Diekstrak pada ${formatTimestamp(item.seg.startSec)} dari ${item.seg.speakerName}: "${clean}"`
            : `Extracted at ${formatTimestamp(item.seg.startSec)} from ${item.seg.speakerName}: "${clean}"`,
        assigneeUsername: assignee.username,
        department: assignee.department,
        priority,
        dueDate,
        linkedEntityType: primaryEntity?.entity_type,
        linkedEntityId: primaryEntity?.entity_id,
        linkedEntityLabel: primaryEntity?.entity_label,
        sourceTimestampSec: item.seg.startSec,
        confidence: hasStrongDeadlineOrDirective ? "HIGH" : "MEDIUM",
      });
    }
  }

  // Extractive highlights via TF-IDF Cosine Matrix + TextRank Graph + MMR Diversity
  const textRanked = rankSentencesWithTextRank(
    sentences.map((s) => s.text),
    domainContextTerms,
    6,
  );
  const highlights = textRanked.map((ranked) => {
    const item = sentences[ranked.index];
    return `- **[${formatTimestamp(item.seg.startSec)}] ${item.seg.speakerName} (${item.seg.department})**: ${item.text}`;
  });

  const speakerCounts = new Map<string, { name: string; dept: string; count: number }>();
  for (const u of utterances) {
    const existing = speakerCounts.get(u.speakerUsername) || {
      name: u.speakerName || u.speakerUsername,
      dept: u.department || "GENERAL",
      count: 0,
    };
    existing.count += 1;
    speakerCounts.set(u.speakerUsername, existing);
  }

  const isId = dominantLang === "id";
  const sections = isId ? templateMeta.sectionsId : templateMeta.sections;
  const dateStr = baseDate.toLocaleDateString(isId ? "id-ID" : "en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  const mdLines: string[] = [
    `# ${params.title}`,
    `**${isId ? "Templat" : "Template"}:** ${isId ? templateMeta.labelId : templateMeta.label} | **${isId ? "Tanggal" : "Date"}:** ${dateStr}`,
    "",
  ];

  if (params.linkedEntities.length > 0) {
    mdLines.push(
      `**${isId ? "Dokumen ERP Terkait" : "Linked ERP Records"}:** ${params.linkedEntities
        .map((e) => `\`${e.entity_type}: ${e.entity_label}\``)
        .join(" · ")}`,
      "",
    );
  }

  // Section 1: Overview
  mdLines.push(`## ${sections[0]}`);
  if (utterances.length === 0) {
    mdLines.push(
      params.description ||
        (isId
          ? "Belum ada segmen transkrip yang terekam. Rekam audio, aktifkan takarir langsung, atau tambahkan catatan rapat untuk menyusun notulen."
          : "No transcript segments were captured yet. Record audio, enable live captions, or add meeting notes to generate structured minutes."),
    );
  } else {
    const activeSpeakers = Array.from(speakerCounts.values())
      .map((s) => `${s.name} (${s.dept})`)
      .join(", ");
    mdLines.push(
      isId
        ? `Terekam **${utterances.length} segmen transkrip** dari **${speakerCounts.size} pembicara aktif** (${activeSpeakers}). Teridentifikasi **${decisions.length} keputusan**, **${risks.length} risiko/kendala**, dan **${draftTasks.length} draf tugas tindak lanjut**.`
        : `Captured **${utterances.length} transcript segment(s)** across **${speakerCounts.size} active speaker(s)** (${activeSpeakers}). Identified **${decisions.length} decision(s)**, **${risks.length} risk/blocker(s)**, and **${draftTasks.length} draft action task(s)** awaiting host review.`,
    );
  }
  mdLines.push("");

  if (params.agenda && params.agenda.length > 0) {
    mdLines.push(`### ${isId ? "Cakupan Agenda" : "Agenda Coverage"}`);
    for (const a of params.agenda) {
      mdLines.push(`- [${a.completed ? "x" : " "}] ${a.title}`);
    }
    mdLines.push("");
  }

  // Section 2: Decisions
  mdLines.push(`## ${sections[1]}`);
  if (decisions.length > 0) {
    for (const d of decisions) mdLines.push(`- ${d}`);
  } else {
    mdLines.push(
      isId
        ? "- Belum ada keputusan formal eksplisit yang terdeteksi pada transkrip."
        : "- No explicit formal decisions detected in the transcript.",
    );
  }
  mdLines.push("");

  // Section 3: Highlights
  if (sections.length >= 5) {
    mdLines.push(`## ${sections[2]}`);
    if (highlights.length > 0) {
      mdLines.push(...highlights);
    } else {
      mdLines.push(isId ? "- Belum ada sorotan pembahasan." : "- No discussion highlights recorded.");
    }
    mdLines.push("");
  }

  // Section 4: Risks
  const riskHeading = sections.length >= 5 ? sections[3] : sections[2];
  mdLines.push(`## ${riskHeading}`);
  if (risks.length > 0) {
    for (const r of risks) mdLines.push(`- ${r}`);
  } else {
    mdLines.push(
      isId
        ? "- Tidak ada risiko atau kendala kritis yang ditandai."
        : "- No critical risks or blockers flagged.",
    );
  }
  mdLines.push("");

  // Section 5: Action Items
  const taskHeading = sections[sections.length - 1];
  mdLines.push(`## ${taskHeading}`);
  if (draftTasks.length > 0) {
    for (const t of draftTasks) {
      const dueStr = new Date(t.dueDate).toLocaleDateString(isId ? "id-ID" : "en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
      mdLines.push(
        `- **[${t.priority}]** ${t.title} — *@${t.assigneeUsername} (${t.department})* · ${isId ? "Tenggat" : "Due"} **${dueStr}**`,
      );
    }
  } else {
    mdLines.push(
      isId
        ? "- Belum ada draf tindak lanjut yang diekstrak. Host dapat menambahkan tugas secara manual."
        : "- No draft action tasks extracted yet. Host can add custom tasks manually in the review panel.",
    );
  }

  return {
    templateType: params.templateType,
    engineUsed: "LOCAL_ML_KBBI_V",
    language: dominantLang,
    summaryMarkdown: mdLines.join("\n"),
    decisions,
    risks,
    draftTasks,
  };
}
