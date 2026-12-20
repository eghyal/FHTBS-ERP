import React, {
  createContext,
  useContext,
  useState,
  ReactNode,
  useMemo,
  useCallback,
  lazy,
  Suspense,
} from "react";

const LazyShareModal = lazy(() =>
  import("@/shared/components/ShareModal").then((m) => ({ default: m.ShareModal })),
);

export type ShareDocType =
  | "PROJECT"
  | "NTP"
  | "PR"
  | "PO"
  | "QUOTATION"
  | "INVOICE"
  | "GRN"
  | "WO"
  | "REQ"
  | "MEETING"
  | "MINUTES";

export interface ShareMeta {
  status?: string;
  amount?: number;
  partnerName?: string;
  urgency?: "NORMAL" | "URGENT" | "CRITICAL" | string;
  requiresAuth?: boolean;
  url?: string;
  roomCode?: string;
  meetingId?: string;
  hostName?: string;
  department?: string;
  meetingStatus?: string;
  scheduledDate?: string;
  participantCount?: number;
  linkedDocCount?: number;
  decisionCount?: number;
  taskCount?: number;
  summaryExcerpt?: string;
}

export interface ShareData extends ShareMeta {
  type: ShareDocType | string;
  id: string;
  title: string;
  content: string;
}

interface ShareContextType {
  shareToForum: (
    type: ShareDocType | string,
    id: string,
    title: string,
    content: string,
    meta?: ShareMeta,
  ) => void;
  openShareModal: (data: {
    type: ShareDocType | string;
    id: string;
    title: string;
    content?: string;
    status?: string;
    amount?: number;
    partnerName?: string;
    urgency?: string;
    requiresAuth?: boolean;
    url?: string;
    roomCode?: string;
    meetingId?: string;
    hostName?: string;
    department?: string;
    meetingStatus?: string;
    scheduledDate?: string;
    participantCount?: number;
    linkedDocCount?: number;
    decisionCount?: number;
    taskCount?: number;
    summaryExcerpt?: string;
  }) => void;
  closeShareModal: () => void;
}

const normalizeShareDocType = (rawType: string): ShareDocType => {
  const upper = String(rawType || "").toUpperCase();
  if (upper === "MEETING" || upper === "ROOM") return "MEETING";
  if (upper === "MINUTES" || upper === "SUMMARY" || upper === "RECORDING") return "MINUTES";
  if (upper === "NTP" || upper.includes("NOTICE TO PROCEED")) return "NTP";
  if (upper.includes("PURCHASE REQUEST") || upper.includes("REQUISITION") || upper === "PR")
    return "PR";
  if (upper.includes("PURCHASE ORDER") || upper === "PO") return "PO";
  if (upper.includes("QUOTATION") || upper === "QT") return "QUOTATION";
  if (upper.includes("INVOICE") || upper === "CI") return "INVOICE";
  if (upper.includes("PROJECT") || upper === "PRJ") return "PROJECT";
  if (upper.includes("GRN") || upper.includes("RECEIPT")) return "GRN";
  if (upper.includes("WORK ORDER") || upper === "WO") return "WO";
  return "REQ";
};

const ShareContext = createContext<ShareContextType | undefined>(undefined);

export function ShareProvider({ children }: { children: ReactNode }) {
  const [shareData, setShareData] = useState<ShareData | null>(null);

  const shareToForum = useCallback(
    (type: ShareDocType | string, id: string, title: string, content: string, meta?: ShareMeta) => {
      const normalizedType = normalizeShareDocType(type);
      const isMeetingArtifact = normalizedType === "MEETING" || normalizedType === "MINUTES";
      const statusUpper = String(meta?.status || "").toUpperCase();
      const inferredNeedsAuth = isMeetingArtifact
        ? false
        : meta?.requiresAuth !== undefined
          ? meta.requiresAuth
          : ["DRAFT", "DRAFTED", "PENDING", "REVISION", "WAITING_APPROVAL"].includes(statusUpper) ||
            /draft|pending|authorize|approval|otorisasi/i.test(content);

      setShareData({
        type: normalizedType,
        id,
        title,
        content,
        ...meta,
        requiresAuth: inferredNeedsAuth,
      });
    },
    [],
  );

  const openShareModal = useCallback(
    (data: {
      type: ShareDocType | string;
      id: string;
      title: string;
      content?: string;
      status?: string;
      amount?: number;
      partnerName?: string;
      urgency?: string;
      requiresAuth?: boolean;
      url?: string;
      roomCode?: string;
      meetingId?: string;
      hostName?: string;
      department?: string;
      meetingStatus?: string;
      scheduledDate?: string;
      participantCount?: number;
      linkedDocCount?: number;
      decisionCount?: number;
      taskCount?: number;
      summaryExcerpt?: string;
    }) => {
      shareToForum(data.type, data.id, data.title, data.content || "", {
        status: data.status,
        amount: data.amount,
        partnerName: data.partnerName,
        urgency: data.urgency,
        requiresAuth: data.requiresAuth,
        url: data.url,
        roomCode: data.roomCode,
        meetingId: data.meetingId,
        hostName: data.hostName,
        department: data.department,
        meetingStatus: data.meetingStatus,
        scheduledDate: data.scheduledDate,
        participantCount: data.participantCount,
        linkedDocCount: data.linkedDocCount,
        decisionCount: data.decisionCount,
        taskCount: data.taskCount,
        summaryExcerpt: data.summaryExcerpt,
      });
    },
    [shareToForum],
  );

  const closeShareModal = useCallback(() => {
    setShareData(null);
  }, []);

  const contextValue = useMemo<ShareContextType>(
    () => ({ shareToForum, openShareModal, closeShareModal }),
    [shareToForum, openShareModal, closeShareModal],
  );

  return (
    <ShareContext.Provider value={contextValue}>
      {children}
      {shareData && (
        <Suspense fallback={null}>
          <LazyShareModal shareData={shareData} onClose={closeShareModal} />
        </Suspense>
      )}
    </ShareContext.Provider>
  );
}

export function useShare() {
  const context = useContext(ShareContext);
  if (context === undefined) {
    throw new Error("useShare must be used within a ShareProvider");
  }
  return context;
}
