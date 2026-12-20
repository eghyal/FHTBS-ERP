export interface Thread {
  id: string;
  name: string | null;
  is_group: number;
  created_at: string;
  created_by: string;
  last_message: string | null;
  last_message_file_name?: string | null;
  last_message_file_type?: string | null;
  last_message_time: string | null;
  last_message_sender?: string | null;
  unread_count?: number;
  participants: string[];
  participant_profiles?: UserDirectory[];
}

export const normalizeUsername = (username?: string | null): string =>
  String(username || "").trim().toLowerCase();

export const sameUsername = (a?: string | null, b?: string | null): boolean => {
  const na = normalizeUsername(a);
  const nb = normalizeUsername(b);
  return Boolean(na) && na === nb;
};

export const findByUsername = <T extends { username?: string | null }>(
  list: T[] | undefined,
  target?: string | null,
): T | undefined => {
  if (!list || !target) return undefined;
  return list.find((item) => sameUsername(item.username, target));
};

export const getUnreadForUsername = (
  unreadMap: Record<string, number> | undefined,
  target?: string | null,
): number => {
  if (!unreadMap || !target) return 0;
  if (typeof unreadMap[target] === "number") return unreadMap[target];
  const norm = normalizeUsername(target);
  for (const [k, v] of Object.entries(unreadMap)) {
    if (normalizeUsername(k) === norm) return Number(v) || 0;
  }
  return 0;
};

export interface Message {
  id: string;
  thread_id: string;
  sender_username: string;
  sender_name?: string | null;
  sender_avatar_url?: string | null;
  content: string | null;
  file_url: string | null;
  file_name: string | null;
  file_size: number | null;
  file_type: string | null;
  is_deleted: number;
  created_at: string;
  read_by?: string;
  forwarded_from?: string | null;
  reply_to_id?: string | null;
  reply_to_sender?: string | null;
  reply_to_content?: string | null;
  is_pinned?: number;
  pinned_by?: string | null;
}

export interface UserDirectory {
  username: string;
  name: string;
  role: string;
  level?: string;
  avatar_url?: string | null;
}

export interface ErpRefItem {
  id: string;
  doc_number: string;
  type: "NTP" | "PR" | "PO" | "PROJECT" | "QUOTATION" | "INVOICE" | string;
  title: string;
  subtitle?: string;
  status: string;
  amount: number;
  urgency: string;
  partner_name?: string;
  requires_auth: boolean;
  url: string;
}

const FORUM_AVATAR_COLORS = [
  "forum-avatar-badge bg-stone-100 text-stone-700 border-stone-200/80",
  "forum-avatar-badge bg-stone-100 text-stone-800 border-stone-200/80",
  "forum-avatar-badge bg-amber-50/80 text-amber-700 border-stone-200/80",
  "forum-avatar-badge bg-stone-100/90 text-stone-800 border-stone-200/80",
  "forum-avatar-badge bg-rose-50/80 text-rose-700 border-stone-200/80",
  "forum-avatar-badge bg-stone-200/80 text-stone-900 border-stone-300/80",
  "forum-avatar-badge bg-amber-50/80 text-amber-800 border-stone-200/80",
];

export const getColorHash = (str: string) => {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  return FORUM_AVATAR_COLORS[Math.abs(hash) % FORUM_AVATAR_COLORS.length];
};

export const isImageAttachment = (
  fileType?: string | null,
  fileName?: string | null,
  fileUrl?: string | null,
): boolean => {
  if (fileType && fileType.toLowerCase().startsWith("image/")) return true;
  const target = (fileName || fileUrl || "").toLowerCase();
  return /\.(png|jpe?g|gif|webp|bmp|svg)(\?.*)?$/.test(target);
};

export { stripMarkdown, formatMsgTime, getInitials } from "@/utils/format";

