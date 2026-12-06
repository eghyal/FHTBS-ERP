import { useEffect, useState } from "react";
import { apiFetch } from "./api";
import type { User } from "../contexts/AuthContext";

export interface DirectoryUser {
  id: string;
  username: string;
  name: string;
  role: string;
  level: string;
  status?: string;
  avatar_url?: string | null;
  qrsig_kid?: string | null;
}

export interface ResolvedSignerIdentity {
  username: string;
  name: string;
  role: string;
  level: string;
  title: string;
  avatar_url: string | null;
  qrsig_kid?: string | null;
}

export interface QrSigStampData {
  token: string;
  payload: Record<string, any>;
  signer: {
    username: string;
    name: string;
    role: string;
    level: string;
    title: string;
    kid: string;
    avatar_url?: string | null;
  };
}

export interface QrSigVerificationResult {
  success?: boolean;
  status: "verified" | "invalid" | "unverifiable" | "unsigned";
  isValid: boolean;
  format: "QRSIG1" | "WOT_HMAC" | "LEGACY_URL" | "PLAIN";
  reason: string;
  message: string;
  token?: string;
  payload?: Record<string, any>;
  signer?: {
    username: string;
    name: string;
    role: string;
    level: string;
    title: string;
    kid: string;
    avatar_url?: string | null;
  };
  doc: {
    docType?: string;
    docId?: string;
    docRef?: string;
    issuedAt?: string;
    slot?: string;
    searchQuery: string;
    dbFound?: boolean;
    dbStatus?: string;
  };
}

const ROLE_DISPLAY_MAP: Record<string, string> = {
  PRODUCTION: "Production",
  PRODUKSI: "Production",
  ENGINEERING: "Engineering",
  RND: "Engineering",
  RND_LAB: "Engineering",
  QA_QC: "QA & QC",
  QC_QA: "QA & QC",
  QC: "QA & QC",
  QA: "QA & QC",
  HR: "HR",
  GA: "HR",
  GA_UMUM: "HR",
  WAREHOUSE: "Warehouse",
  LOGISTIC: "Warehouse",
  LOGISTICS: "Warehouse",
  PURCHASING: "Purchasing",
  PROCUREMENT: "Purchasing",
  FINANCE: "Finance",
  ACCOUNTING: "Finance",
  SALES: "Sales",
  COMMERCIAL: "Sales",
  PPIC: "PPIC",
  FC: "FC",
  BOD: "BOD",
  DIRECTOR: "Director",
  ADMIN: "Admin",
  SUPERADMIN: "Admin",
  SUPER_ADMIN: "Admin",
  GOD_MODE: "FC",
  OPERATOR: "Operator",
  STAFF: "Staff",
};

const LEVEL_DISPLAY_MAP: Record<string, string> = {
  MANAGER: "Manager",
  SUPERVISOR: "Supervisor",
  STAFF: "Staff",
  DIRECTOR: "Director",
  SUPER_ADMIN: "Admin",
  LEAD: "Lead",
  OPERATOR: "Operator",
};

const PRESERVED_ACRONYMS = new Set([
  "FC",
  "HR",
  "PPIC",
  "BOD",
  "QC",
  "QA",
  "IT",
  "GA",
  "PO",
  "PR",
  "GRN",
  "BOP",
  "BOM",
  "NDP",
  "NTP",
]);

function toTitleCase(raw: string): string {
  return raw
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      if (word === "&") return "&";
      const upper = word.toUpperCase();
      if (PRESERVED_ACRONYMS.has(upper)) return upper;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}

export function formatDepartmentLevel(
  role?: string | null,
  level?: string | null,
): string {
  const cleanRole = String(role || "").trim();
  const cleanLevel = String(level || "").trim();
  const roleKey = cleanRole.toUpperCase();
  const levelKey = cleanLevel.toUpperCase();

  const deptLabel = cleanRole
    ? ROLE_DISPLAY_MAP[roleKey] || toTitleCase(cleanRole)
    : "Staff";
  const levelLabel = cleanLevel
    ? LEVEL_DISPLAY_MAP[levelKey] || toTitleCase(cleanLevel)
    : "";

  if (!levelLabel) return deptLabel;
  if (deptLabel.toLowerCase() === levelLabel.toLowerCase()) return deptLabel;
  if (deptLabel.toLowerCase().endsWith(levelLabel.toLowerCase())) return deptLabel;
  return `${deptLabel} ${levelLabel}`;
}

export function normalizeDepartmentTitle(rawTitle?: string | null): string {
  const clean = String(rawTitle || "").trim();
  if (!clean) return "Staff";
  // Handle patterns like "Engineering · Manager" or "ENGINEERING_MANAGER"
  return toTitleCase(clean.replace(/[·•|]/g, " "));
}

export function extractSignerToken(raw?: string | null): string {
  let s = String(raw || "").trim();
  if (!s) return "";

  // Strip JSON or data URI if passed accidentally
  if (s.startsWith("data:") || s.startsWith("{")) return "";

  // Patterns from ERP approvals:
  // "Digitally Authorized by Eghy Al Vandi (ENGINEERING) on 2026-04-01T10:00:00.000Z"
  // "Digitally Authorized for Dispatch by ..."
  // "Authorized via Daily PIN by ..."
  s = s.replace(
    /^(?:digitally\s+)?(?:authorized|approved|signed|verified|validated|confirmed)(?:\s+for\s+[a-z\s]+)?(?:\s+via\s+[a-z0-9\s_-]+)?\s+by\s+/i,
    "",
  );

  // Strip trailing " on 2026-..." or " at 2026-..."
  s = s.replace(/\s+(?:on|at)\s+\d{4}-\d{2}-\d{2}.*$/i, "");
  // Strip parenthetical role tag "(ENGINEERING)" or "(Manager)"
  s = s.replace(/\s*\([^)]*\)\s*$/g, "");
  // Strip leading "@"
  s = s.replace(/^@/, "").trim();

  return s;
}

// Shared user directory cache
let directoryCache: DirectoryUser[] | null = null;
let directoryFetchPromise: Promise<DirectoryUser[]> | null = null;

export async function fetchUserDirectory(force = false): Promise<DirectoryUser[]> {
  if (!force && directoryCache) return directoryCache;
  if (!force && directoryFetchPromise) return directoryFetchPromise;

  directoryFetchPromise = apiFetch<{ users?: DirectoryUser[] } | DirectoryUser[]>(
    "/api/users/directory",
    { cacheTtlMs: 60_000 },
  )
    .then((res) => {
      if (res.ok && res.data) {
        const list = Array.isArray(res.data)
          ? res.data
          : Array.isArray(res.data.users)
            ? res.data.users
            : [];
        directoryCache = list;
        return list;
      }
      return directoryCache || [];
    })
    .catch(() => directoryCache || [])
    .finally(() => {
      directoryFetchPromise = null;
    });

  return directoryFetchPromise;
}

export function useUserDirectory(): DirectoryUser[] {
  const [users, setUsers] = useState<DirectoryUser[]>(() => directoryCache || []);

  useEffect(() => {
    let active = true;
    fetchUserDirectory().then((list) => {
      if (active) setUsers(list);
    });
    return () => {
      active = false;
    };
  }, []);

  return users;
}

function matchUserInList(
  candidate: string,
  directory: DirectoryUser[],
  currentUser?: User | null,
): DirectoryUser | null {
  const clean = candidate.trim().replace(/^@/, "").toLowerCase();
  if (!clean) return null;

  const pool: DirectoryUser[] = [...directory];
  if (currentUser?.username) {
    const exists = pool.some(
      (u) => u.username.toLowerCase() === currentUser.username.toLowerCase(),
    );
    if (!exists) {
      pool.push({
        id: String(currentUser.id),
        username: currentUser.username,
        name: currentUser.name,
        role: String(currentUser.role || "STAFF"),
        level: String(currentUser.level || "STAFF"),
        avatar_url: currentUser.avatar_url || null,
      });
    }
  }

  return (
    pool.find((u) => u.username.toLowerCase() === clean) ||
    pool.find((u) => (u.name || "").trim().toLowerCase() === clean) ||
    pool.find((u) => String(u.id).toLowerCase() === clean) ||
    null
  );
}

export function resolveSignerIdentity(params: {
  rawSigner?: string | null;
  explicitName?: string | null;
  explicitRole?: string | null;
  explicitLevel?: string | null;
  fallbackName?: string;
  fallbackTitle?: string;
  directory?: DirectoryUser[];
  currentUser?: User | null;
}): ResolvedSignerIdentity {
  const {
    rawSigner,
    explicitName,
    explicitRole,
    explicitLevel,
    fallbackName = "Authorized Officer",
    fallbackTitle = "Staff",
    directory = [],
    currentUser = null,
  } = params;

  const extracted = extractSignerToken(rawSigner);
  const nameCandidate = String(explicitName || "").trim();

  const matched =
    (extracted ? matchUserInList(extracted, directory, currentUser) : null) ||
    (nameCandidate ? matchUserInList(nameCandidate, directory, currentUser) : null);

  if (matched) {
    const role = explicitRole || matched.role || "STAFF";
    const level = explicitLevel || matched.level || "STAFF";
    return {
      username: matched.username,
      name: nameCandidate || matched.name || matched.username,
      role,
      level,
      title: formatDepartmentLevel(role, level),
      avatar_url: matched.avatar_url || null,
      qrsig_kid: matched.qrsig_kid || null,
    };
  }

  const displayName = nameCandidate || extracted || fallbackName;
  const computedTitle =
    explicitRole || explicitLevel
      ? formatDepartmentLevel(explicitRole || "STAFF", explicitLevel || "STAFF")
      : normalizeDepartmentTitle(fallbackTitle);

  return {
    username: extracted || nameCandidate || "",
    name: displayName,
    role: explicitRole || "",
    level: explicitLevel || "",
    title: computedTitle,
    avatar_url: null,
    qrsig_kid: null,
  };
}

// Module-level QRSig stamp cache & request deduplication
const qrSigStampCache = new Map<string, QrSigStampData>();
const qrSigInFlight = new Map<string, Promise<QrSigStampData | null>>();

export function useQrSigStamp(params: {
  docType: string;
  docId: string;
  docRef?: string;
  slot?: string;
  signerIdentifier?: string | null;
  issuedAt?: string | null;
  enabled?: boolean;
}): { stamp: QrSigStampData | null; isLoading: boolean } {
  const {
    docType,
    docId,
    docRef,
    slot,
    signerIdentifier,
    issuedAt,
    enabled = true,
  } = params;

  const cleanDocId = String(docId || docRef || "").trim();
  const cleanDocRef = String(docRef || cleanDocId).trim();
  const cleanSigner = String(signerIdentifier || "").trim();
  const cleanSlot = slot ? String(slot).trim() : "";

  const cacheKey = `${docType}|${cleanDocId}|${cleanDocRef}|${cleanSlot}|${cleanSigner}`;

  const [stamp, setStamp] = useState<QrSigStampData | null>(
    () => (enabled && cleanDocId ? qrSigStampCache.get(cacheKey) || null : null),
  );
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!enabled || !cleanDocId) {
      setStamp(null);
      return;
    }

    const cached = qrSigStampCache.get(cacheKey);
    if (cached) {
      setStamp(cached);
      return;
    }

    let cancelled = false;
    setIsLoading(true);

    let promise = qrSigInFlight.get(cacheKey);
    if (!promise) {
      promise = apiFetch<{
        success?: boolean;
        token?: string;
        payload?: Record<string, any>;
        signer?: QrSigStampData["signer"];
      }>("/api/qrsig/stamp", {
        method: "POST",
        body: {
          docType,
          docId: cleanDocId,
          docRef: cleanDocRef,
          ...(cleanSlot ? { slot: cleanSlot } : {}),
          ...(cleanSigner ? { signerIdentifier: cleanSigner } : {}),
          ...(issuedAt ? { issuedAt } : {}),
        },
      })
        .then((res) => {
          if (res.ok && res.data?.token && res.data?.signer) {
            const entry: QrSigStampData = {
              token: res.data.token,
              payload: res.data.payload || {},
              signer: res.data.signer,
            };
            qrSigStampCache.set(cacheKey, entry);
            return entry;
          }
          return null;
        })
        .catch(() => null)
        .finally(() => {
          qrSigInFlight.delete(cacheKey);
        });

      qrSigInFlight.set(cacheKey, promise);
    }

    promise.then((result) => {
      if (!cancelled) {
        setStamp(result);
        setIsLoading(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, enabled, cleanDocId, cleanDocRef, cleanSlot, cleanSigner, docType, issuedAt]);

  return { stamp, isLoading };
}
