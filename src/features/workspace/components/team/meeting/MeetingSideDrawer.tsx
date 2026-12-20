import React, { memo } from "react";
import {
  X,
  Link2,
  ExternalLink,
  Send,
  Plus,
  VolumeX,
  Maximize2,
  ShieldOff,
  ShieldCheck,
  UserMinus,
} from "lucide-react";
import { cn } from "@/utils/format";
import { UserAvatar } from "@/shared/components/UserAvatar";
import {
  SignalBars,
  type InCallChatMsg,
  type StudioDrawerTab,
} from "@/features/workspace/components/team/MeetingVideoTiles";
import {
  type LiveRoomState,
  type PeerQualityStats,
  type TeamMeeting,
  type TranscriptSegment,
  formatClockDuration,
} from "@/features/workspace/components/team/teamTypes";

const DRAWER_TABS = [
  { id: "CHAT", label: "Chat" },
  { id: "TRANSCRIPT", label: "Notes" },
  { id: "PEOPLE", label: "People" },
  { id: "DOCS", label: "Docs" },
  { id: "AGENDA", label: "Agenda" },
] as const;

interface MeetingSideDrawerProps {
  drawerTab: StudioDrawerTab;
  onChangeDrawerTab: (tab: StudioDrawerTab) => void;
  inCallMessages: InCallChatMsg[];
  chatInput: string;
  onChatInputChange: (val: string) => void;
  onSendInCallChat: (e: React.FormEvent) => void;
  liveTranscript: TranscriptSegment[];
  manualNoteInput: string;
  onManualNoteInputChange: (val: string) => void;
  onAddManualTranscriptNote: (e: React.FormEvent) => void;
  roomState: LiveRoomState | null;
  mySocketId?: string;
  myUsername?: string;
  myAvatarUrl?: string | null;
  isPrimaryHost: boolean;
  isHostOrCoHost: boolean;
  peerQualityMap: Record<string, PeerQualityStats>;
  onModerate: (
    action:
      | "MUTE_USER"
      | "MUTE_ALL"
      | "TOGGLE_LOCK"
      | "TOGGLE_LOBBY"
      | "SPOTLIGHT"
      | "LOWER_HANDS"
      | "PROMOTE_COHOST"
      | "DEMOTE_COHOST"
      | "KICK_PEER",
    targetSocketId?: string,
    targetUsername?: string,
  ) => void;
  activeMeeting: TeamMeeting;
  onToggleAgendaItem: (idx: number) => void;
  onOpenErpRoute: (route: string) => void;
}

export const MeetingSideDrawer = memo(function MeetingSideDrawer({
  drawerTab,
  onChangeDrawerTab,
  inCallMessages,
  chatInput,
  onChatInputChange,
  onSendInCallChat,
  liveTranscript,
  manualNoteInput,
  onManualNoteInputChange,
  onAddManualTranscriptNote,
  roomState,
  mySocketId,
  myUsername,
  myAvatarUrl,
  isPrimaryHost,
  isHostOrCoHost,
  peerQualityMap,
  onModerate,
  activeMeeting,
  onToggleAgendaItem,
  onOpenErpRoute,
}: MeetingSideDrawerProps) {
  if (!drawerTab) return null;

  return (
    <div className="w-72 sm:w-80 lg:w-96 bg-white text-stone-900 border-l border-stone-200 flex flex-col shrink-0">
      <div className="p-2 bg-stone-50/80 border-b border-stone-200 flex items-center justify-between gap-1">
        <div className="flex items-center gap-1 overflow-x-auto">
          {DRAWER_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onChangeDrawerTab(t.id)}
              className={cn(
                "px-2 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors",
                drawerTab === t.id
                  ? "bg-white text-stone-900 shadow-2xs border border-stone-200/80"
                  : "text-stone-500 hover:text-stone-900",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => onChangeDrawerTab(null)}
          className="p-1 rounded-lg text-stone-400 hover:text-stone-700 cursor-pointer shrink-0"
          title="Close panel"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {drawerTab === "CHAT" && (
        <>
          <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-stone-50/30">
            {inCallMessages.length === 0 ? (
              <div className="py-10 text-center text-xs text-stone-400">
                No messages yet.
              </div>
            ) : (
              inCallMessages.map((m) => {
                const sharedMatch = (m.content || "").match(
                  /🔗 \*Shared Resource: (.*?)\* \((NTP|PROJECT|PR|PO|QUOTATION|INVOICE|GRN|WO|REQ)\) #([^\n\r|]+)(?:\s*\|META:(\{.*\}))?/s,
                );
                let cleanText = m.content || "";
                let card: {
                  title: string;
                  type: string;
                  id: string;
                  status?: string;
                  partnerName?: string;
                  url?: string;
                } | null = null;
                if (sharedMatch) {
                  const [fullMatch, rawTitle, rawType, rawId, rawMeta] = sharedMatch;
                  cleanText = cleanText.replace(fullMatch, "").trim();
                  let meta: any = {};
                  if (rawMeta) {
                    try {
                      meta = JSON.parse(rawMeta);
                    } catch {}
                  }
                  const docId = rawId.trim();
                  const fallbackUrl =
                    rawType === "NTP" || rawType === "PROJECT"
                      ? `/quotations?tab=ntp&ntp_id=${encodeURIComponent(docId)}`
                      : rawType === "PR"
                        ? `/engineering?tab=pr&highlight=${encodeURIComponent(docId)}`
                        : rawType === "PO"
                          ? `/procurement?tab=po&highlight=${encodeURIComponent(docId)}`
                          : rawType === "QUOTATION"
                            ? `/quotations?highlight=${encodeURIComponent(docId)}`
                            : rawType === "INVOICE"
                              ? `/invoices?highlight=${encodeURIComponent(docId)}`
                              : "/erp";
                  card = {
                    title: rawTitle,
                    type: rawType,
                    id: docId,
                    status: meta.status,
                    partnerName: meta.partnerName,
                    url: meta.url || fallbackUrl,
                  };
                }

                return (
                  <div
                    key={m.id}
                    className="p-2.5 rounded-xl bg-white border border-stone-200/80 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[10.5px] text-stone-400">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <UserAvatar
                          src={
                            m.senderAvatarUrl ||
                            (roomState?.peers || []).find(
                              (p) => p.username === m.senderUsername,
                            )?.avatarUrl ||
                            (m.senderUsername === myUsername ? myAvatarUrl : null)
                          }
                          name={m.senderName}
                          username={m.senderUsername}
                          size="xs"
                          rounded="full"
                        />
                        <span className="font-semibold text-stone-800 truncate">
                          {m.senderName}
                        </span>
                      </span>
                      <span className="shrink-0">{m.department}</span>
                    </div>
                    {cleanText && (
                      <p className="text-xs text-stone-700 whitespace-pre-wrap">
                        {cleanText}
                      </p>
                    )}
                    {card && (
                      <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200/90 space-y-1.5">
                        <div className="flex items-center justify-between gap-1.5 text-[10px] text-stone-500">
                          <span className="font-mono font-semibold text-stone-700 truncate">
                            {card.type} · #{card.id}
                          </span>
                          {card.status && (
                            <span className="font-semibold uppercase text-stone-600 shrink-0">
                              {card.status}
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-semibold text-stone-900 leading-snug">
                          {card.title}
                        </div>
                        {card.partnerName && (
                          <div className="text-[10.5px] text-stone-500 truncate">
                            {card.partnerName}
                          </div>
                        )}
                        <div className="flex items-center gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => onChangeDrawerTab("DOCS")}
                            className="h-6 px-2 rounded-md bg-white border border-stone-200 hover:bg-stone-100 text-[10.5px] font-semibold text-stone-700 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Link2 className="w-3 h-3" />
                            View in Docs
                          </button>
                          {card.url && (
                            <button
                              type="button"
                              onClick={() => onOpenErpRoute(card.url!)}
                              className="h-6 px-2 rounded-md bg-stone-900 hover:bg-stone-800 text-[10.5px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Open Module
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
          <form
            onSubmit={onSendInCallChat}
            className="p-2.5 bg-white border-t border-stone-200 flex items-center gap-1.5"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => onChatInputChange(e.target.value)}
              placeholder="Message..."
              className="flex-1 h-8 px-2.5 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-900 focus:outline-none focus:bg-white focus:border-stone-400"
            />
            <button
              type="submit"
              className="h-8 w-8 inline-flex items-center justify-center rounded-xl bg-stone-900 hover:bg-stone-800 text-white cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </>
      )}

      {drawerTab === "TRANSCRIPT" && (
        <>
          <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-stone-50/30">
            {liveTranscript.length === 0 ? (
              <div className="py-10 text-center text-xs text-stone-400">
                No notes yet.
              </div>
            ) : (
              liveTranscript.map((seg) => (
                <div
                  key={seg.id}
                  className="p-2.5 rounded-xl bg-white border border-stone-200/80"
                >
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="font-semibold text-stone-800">
                      {seg.speakerName}
                    </span>
                    <span className="font-mono tabular-nums text-stone-400">
                      {formatClockDuration(seg.startSec)}
                    </span>
                  </div>
                  <p className="text-xs text-stone-700 mt-0.5">{seg.text}</p>
                </div>
              ))
            )}
          </div>
          <form
            onSubmit={onAddManualTranscriptNote}
            className="p-2.5 bg-white border-t border-stone-200 flex items-center gap-1.5"
          >
            <input
              type="text"
              value={manualNoteInput}
              onChange={(e) => onManualNoteInputChange(e.target.value)}
              placeholder="Add note..."
              className="flex-1 h-8 px-2.5 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-900 focus:outline-none focus:bg-white focus:border-stone-400"
            />
            <button
              type="submit"
              className="h-8 w-8 inline-flex items-center justify-center rounded-xl bg-stone-900 hover:bg-stone-800 text-white cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </form>
        </>
      )}

      {drawerTab === "PEOPLE" && (
        <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-stone-50/30">
          {(roomState?.peers || []).map((peer) => {
            const isSelf = peer.socketId === mySocketId;
            const isTargetHost = peer.username === roomState?.hostUsername;
            const canKickTarget =
              isHostOrCoHost &&
              !isSelf &&
              !isTargetHost &&
              (isPrimaryHost || peer.role !== "CO_HOST");
            const canToggleCoHost = isPrimaryHost && !isSelf && !isTargetHost;
            const q = peerQualityMap[peer.socketId];

            return (
              <div
                key={peer.socketId}
                className="p-2.5 rounded-xl bg-white border border-stone-200/80 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <UserAvatar
                      src={peer.avatarUrl || (isSelf ? myAvatarUrl : null)}
                      name={peer.displayName}
                      username={peer.username}
                      size="sm"
                      rounded="full"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-stone-900 truncate">
                        {peer.displayName} {isSelf ? "(You)" : ""}
                      </div>
                      <div className="text-[10.5px] text-stone-500">
                        {peer.department} ·{" "}
                        {peer.role === "CO_HOST"
                          ? "Co-Host"
                          : peer.role === "HOST"
                            ? "Host"
                            : "Participant"}
                      </div>
                    </div>
                  </div>
                  {!isSelf && q && (
                    <SignalBars
                      level={q.level}
                      rttMs={q.rttMs}
                      packetLossPct={q.packetLossPct}
                      compact
                    />
                  )}
                </div>

                {isHostOrCoHost && !isSelf && (
                  <div className="flex flex-wrap items-center gap-1 pt-1.5 border-t border-stone-100">
                    <button
                      type="button"
                      onClick={() => onModerate("MUTE_USER", peer.socketId)}
                      className="h-6 px-2 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      title="Mute participant"
                    >
                      <VolumeX className="w-3 h-3" />
                      Mute
                    </button>
                    <button
                      type="button"
                      onClick={() => onModerate("SPOTLIGHT", undefined, peer.username)}
                      className="h-6 px-2 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      title="Spotlight participant"
                    >
                      <Maximize2 className="w-3 h-3" />
                      Pin
                    </button>
                    {canToggleCoHost && (
                      <button
                        type="button"
                        onClick={() =>
                          onModerate(
                            peer.role === "CO_HOST" ? "DEMOTE_COHOST" : "PROMOTE_COHOST",
                            peer.socketId,
                          )
                        }
                        className={cn(
                          "h-6 px-2 rounded-lg text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer",
                          peer.role === "CO_HOST"
                            ? "bg-amber-100 hover:bg-amber-200 text-amber-900"
                            : "bg-stone-900 hover:bg-stone-800 text-white",
                        )}
                        title={
                          peer.role === "CO_HOST"
                            ? "Demote Co-Host"
                            : "Promote to Co-Host"
                        }
                      >
                        {peer.role === "CO_HOST" ? (
                          <>
                            <ShieldOff className="w-3 h-3" />
                            Demote
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="w-3 h-3" />
                            Co-Host
                          </>
                        )}
                      </button>
                    )}
                    {canKickTarget && (
                      <button
                        type="button"
                        onClick={() => onModerate("KICK_PEER", peer.socketId)}
                        className="h-6 px-2 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
                        title="Remove from room"
                      >
                        <UserMinus className="w-3 h-3" />
                        Remove
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {drawerTab === "DOCS" && (
        <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-stone-50/30">
          {!activeMeeting.entity_links?.length ? (
            <div className="py-10 text-center text-xs text-stone-400">
              No linked documents.
            </div>
          ) : (
            activeMeeting.entity_links.map((link, idx) => {
              const t = String(link.entity_type || "").toUpperCase();
              const docId = String(link.entity_id || "");
              const docRoute =
                t === "NTP" || t === "PROJECT"
                  ? `/quotations?tab=ntp&ntp_id=${encodeURIComponent(docId)}`
                  : t === "PR"
                    ? `/engineering?tab=pr&highlight=${encodeURIComponent(docId)}`
                    : t === "PO"
                      ? `/procurement?tab=po&highlight=${encodeURIComponent(docId)}`
                      : t === "QUOTATION"
                        ? `/quotations?highlight=${encodeURIComponent(docId)}`
                        : t === "INVOICE"
                          ? `/invoices?highlight=${encodeURIComponent(docId)}`
                          : "/erp";
              return (
                <div
                  key={link.id || idx}
                  className="p-3 rounded-xl bg-white border border-stone-200/80 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono text-stone-500">
                    <span>
                      {link.entity_type} · #{link.entity_id}
                    </span>
                    {link.entity_status && (
                      <span className="font-sans font-semibold text-stone-600">
                        {link.entity_status}
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-semibold text-stone-900">
                    {link.entity_label}
                  </div>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => onOpenErpRoute(docRoute)}
                      className="h-6 px-2 rounded-md bg-stone-100 hover:bg-stone-200 text-stone-800 text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Open in ERP
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {drawerTab === "AGENDA" && (
        <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-stone-50/30">
          {!activeMeeting.agenda?.length ? (
            <div className="py-10 text-center text-xs text-stone-400">
              No agenda items.
            </div>
          ) : (
            activeMeeting.agenda.map((item, idx) => (
              <label
                key={idx}
                className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white border border-stone-200/80 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={Boolean(item.completed)}
                  onChange={() => onToggleAgendaItem(idx)}
                  className="mt-0.5 rounded border-stone-300"
                />
                <span
                  className={cn(
                    "text-xs",
                    item.completed ? "line-through text-stone-400" : "text-stone-800",
                  )}
                >
                  {item.title}
                </span>
              </label>
            ))
          )}
        </div>
      )}
    </div>
  );
});
