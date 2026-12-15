export type StampIntent = "SIGN" | "STAMP" | "WATERMARK" | "APPROVE";

export interface StampHandoffPayload {
  document_id: string;
  document_code?: string;
  file_ref: string;
  file_name: string;
  return_url: string;
  intent: StampIntent;
  mode?: "DIRECT" | "AUTHORIZED";
  required_approvers?: string[];
  title?: string;
  batch_ids?: string[];
}

export interface BatchStampQueueItem {
  documentId: string;
  documentCode: string;
  title: string;
  assetId: string;
  filename: string;
  mode: "DIRECT" | "AUTHORIZED";
  role: string;
  intent: StampIntent;
}

const BATCH_STAMP_QUEUE_STORAGE_KEY = "erp_batch_stamp_handoff_queue_v1";

export function normalizeStampIntent(raw?: string | null): StampIntent {
  const up = String(raw || "").trim().toUpperCase();
  if (up === "SIGN" || up === "WATERMARK" || up === "APPROVE") return up;
  return "STAMP";
}

export function resolveStampModeForIntent(
  intent: StampIntent,
  requireQrSigAuth?: boolean,
): "DIRECT" | "AUTHORIZED" {
  if (intent === "APPROVE") return "AUTHORIZED";
  return requireQrSigAuth ? "AUTHORIZED" : "DIRECT";
}

export function buildStampStudioUrl(payload: StampHandoffPayload): string {
  const mode = payload.mode || resolveStampModeForIntent(payload.intent);
  const role = payload.required_approvers?.[0] || "FINANCE_MANAGER";
  const params = new URLSearchParams({
    workspaceDocId: payload.document_id,
    assetId: payload.file_ref,
    filename: payload.file_name,
    mode,
    role,
    intent: payload.intent,
    returnUrl: payload.return_url || "/document-workspace",
  });
  if (payload.document_code) params.set("workspaceDocCode", payload.document_code);
  if (payload.title) params.set("title", payload.title);
  if (payload.batch_ids && payload.batch_ids.length > 1) {
    params.set("batchIds", payload.batch_ids.join(","));
  }
  return `/stamp-it?${params.toString()}`;
}

export function parseStampStudioQuery(searchParams: URLSearchParams): {
  docIdParam: string | null;
  workspaceDocId: string | null;
  workspaceDocCode: string | null;
  assetId: string | null;
  filename: string | null;
  title: string | null;
  mode: "DIRECT" | "AUTHORIZED" | null;
  role: string | null;
  intent: StampIntent | null;
  returnUrl: string | null;
  batchIds: string[];
} {
  const modeRaw = searchParams.get("mode");
  const intentRaw = searchParams.get("intent");
  const batchRaw = searchParams.get("batchIds");
  const returnUrlRaw = searchParams.get("returnUrl") || searchParams.get("return");
  const safeReturn =
    returnUrlRaw && returnUrlRaw.startsWith("/") ? returnUrlRaw : null;

  return {
    docIdParam: searchParams.get("docId"),
    workspaceDocId: searchParams.get("workspaceDocId") || searchParams.get("doc"),
    workspaceDocCode: searchParams.get("workspaceDocCode"),
    assetId: searchParams.get("assetId"),
    filename: searchParams.get("filename"),
    title: searchParams.get("title"),
    mode: modeRaw === "AUTHORIZED" ? "AUTHORIZED" : modeRaw === "DIRECT" ? "DIRECT" : null,
    role: searchParams.get("role"),
    intent: intentRaw ? normalizeStampIntent(intentRaw) : null,
    returnUrl: safeReturn,
    batchIds: batchRaw
      ? batchRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [],
  };
}

export function saveBatchStampQueue(items: BatchStampQueueItem[]): void {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return;
    if (!items || items.length === 0) {
      window.sessionStorage.removeItem(BATCH_STAMP_QUEUE_STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(BATCH_STAMP_QUEUE_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function readBatchStampQueue(): BatchStampQueueItem[] {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return [];
    const raw = window.sessionStorage.getItem(BATCH_STAMP_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function clearBatchStampQueue(): void {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return;
    window.sessionStorage.removeItem(BATCH_STAMP_QUEUE_STORAGE_KEY);
  } catch {
    // Ignore
  }
}
