import React, { useState, useRef, useCallback, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { MessageSquare } from "lucide-react";
import { useMeetingSession } from "@/shared/contexts/MeetingSessionContext";
import { useToast } from "@/shared/contexts/ToastContext";
import type {
  Message,
  UserDirectory,
  ErpRefItem,
} from "@/features/workspace/pages/forumTypes";
import { Skeleton } from "@/shared/ui/Skeleton";
import { ForumMessageItem } from "./ForumMessageItem";

interface ForumMessageStreamProps {
  displayedMessages: Message[];
  isLoading?: boolean;
  inChatSearch: string;
  user: any;
  directory: UserDirectory[];
  erpRefs: ErpRefItem[];
  isCurrentUserManager: boolean;
  isLoadingNtpPreview: boolean;
  loadingDocPreviewId?: string | null;
  messageRefs: React.MutableRefObject<Record<string, HTMLDivElement | null>>;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
  scrollToMessage: (msgId: string) => void;
  scrollToMessageHandlerRef?: React.MutableRefObject<
    ((msgId: string) => void) | null
  >;
  setLightboxZoom: React.Dispatch<React.SetStateAction<number>>;
  setLightboxData: React.Dispatch<
    React.SetStateAction<{
      url: string;
      name: string;
      sender?: string;
      time?: string;
    } | null>
  >;
  handleOpenNtpModal: (targetId: string) => void;
  handleOpenErpDocModal: (type: string, targetId: string) => void;
  setAuthModalDoc: React.Dispatch<React.SetStateAction<any>>;
  openShareModal: (item: any) => void;
  setReplyingTo: React.Dispatch<React.SetStateAction<Message | null>>;
  handleOpenForwardModal: (msg: Message) => void;
  handleTogglePin: (msg: Message) => void;
  handleDeleteMessage: (msgId: string) => void;
}

export const ForumMessageStream = React.memo(function ForumMessageStream({
  displayedMessages,
  isLoading = false,
  inChatSearch,
  user,
  directory,
  erpRefs,
  isCurrentUserManager,
  isLoadingNtpPreview,
  loadingDocPreviewId,
  messageRefs,
  messagesEndRef,
  scrollToMessage,
  scrollToMessageHandlerRef,
  setLightboxZoom,
  setLightboxData,
  handleOpenNtpModal,
  handleOpenErpDocModal,
  setAuthModalDoc,
  openShareModal,
  setReplyingTo,
  handleOpenForwardModal,
  handleTogglePin,
  handleDeleteMessage,
}: ForumMessageStreamProps) {
  const navigate = useNavigate();
  const {
    joinMeetingByCode,
    startDirectCall,
    activeSession,
    incomingCall,
    outgoingCall,
  } = useMeetingSession();
  const { showToast } = useToast();
  const [joiningRoomCode, setJoiningRoomCode] = useState<string | null>(null);
  const [copiedRoomCode, setCopiedRoomCode] = useState<string | null>(null);
  const [restartingCallId, setRestartingCallId] = useState<string | null>(null);

  const scrollParentRef = useRef<HTMLDivElement | null>(null);
  const prevThreadHeadRef = useRef<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const hasBusyCall = Boolean(activeSession || incomingCall || outgoingCall);

  const handleJoinSharedRoom = useCallback(
    async (roomCode: string) => {
      if (!roomCode) return;
      setJoiningRoomCode(roomCode);
      try {
        await joinMeetingByCode(roomCode);
      } finally {
        setJoiningRoomCode(null);
      }
    },
    [joinMeetingByCode],
  );

  const handleCopySharedCode = useCallback(
    (roomCode: string) => {
      if (!roomCode) return;
      navigator.clipboard?.writeText(roomCode).catch(() => {});
      setCopiedRoomCode(roomCode);
      showToast(`Copied room code ${roomCode}`, "success");
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(
        () => setCopiedRoomCode(null),
        1800,
      );
    },
    [showToast],
  );

  const virtualizer = useVirtualizer({
    count: displayedMessages.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 124,
    overscan: 6,
    getItemKey: (index) => displayedMessages[index]?.id ?? index,
  });

  // Auto-scroll to newest message on initial thread population
  useEffect(() => {
    const firstId = displayedMessages[0]?.thread_id ?? null;
    if (displayedMessages.length > 0 && prevThreadHeadRef.current !== firstId) {
      prevThreadHeadRef.current = firstId;
      requestAnimationFrame(() => {
        virtualizer.scrollToIndex(displayedMessages.length - 1, {
          align: "end",
        });
      });
    } else if (displayedMessages.length === 0) {
      prevThreadHeadRef.current = null;
    }
  }, [displayedMessages, virtualizer]);

  // Expose virtualized scroll-to-message handler for pinned/reply jumps
  useEffect(() => {
    if (!scrollToMessageHandlerRef) return;
    scrollToMessageHandlerRef.current = (msgId: string) => {
      const idx = displayedMessages.findIndex((m) => m.id === msgId);
      if (idx >= 0) {
        virtualizer.scrollToIndex(idx, { align: "center", behavior: "smooth" });
        window.setTimeout(() => {
          const el = messageRefs.current[msgId];
          if (el) {
            el.classList.add("ring-2", "ring-amber-400", "rounded-2xl");
            window.setTimeout(() => {
              el.classList.remove("ring-2", "ring-amber-400", "rounded-2xl");
            }, 2000);
          }
        }, 120);
      }
    };
    return () => {
      if (scrollToMessageHandlerRef) {
        scrollToMessageHandlerRef.current = null;
      }
    };
  }, [displayedMessages, messageRefs, scrollToMessageHandlerRef, virtualizer]);

  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div
      ref={scrollParentRef}
      data-lenis-prevent=""
      className="flex-1 overflow-y-auto overflow-x-hidden p-3.5 sm:p-6 bg-stone-50/20 relative min-h-0 custom-scrollbar"
    >
      {isLoading && displayedMessages.length === 0 ? (
        <div aria-hidden="true" className="space-y-4 py-4">
          {[false, true, false, true].map((isOwn, idx) => (
            <div
              key={idx}
              className={`flex items-end gap-2.5 ${isOwn ? "justify-end" : "justify-start"}`}
            >
              {!isOwn && <Skeleton rounded="xl" className="w-8 h-8 shrink-0" />}
              <Skeleton
                rounded="2xl"
                className={isOwn ? "h-12 w-52 max-w-[70%]" : "h-16 w-64 max-w-[70%]"}
              />
            </div>
          ))}
        </div>
      ) : displayedMessages.length === 0 ? (
        <div className="text-center py-16 sm:py-24 max-w-sm mx-auto">
          <div className="w-12 h-12 bg-white border border-stone-200/60 shadow-2xs rounded-2xl flex items-center justify-center mx-auto mb-3">
            <MessageSquare className="w-5 h-5 text-stone-500" />
          </div>
          <div className="text-xs font-bold text-stone-900 tracking-wider uppercase">
            {inChatSearch ? "No Matching Messages" : "Conversation Ready"}
          </div>
          <p className="text-[11px] text-stone-400 font-medium mt-1 leading-relaxed">
            {inChatSearch
              ? "Try searching with a different keyword."
              : "Send messages, share images with inline preview, or attach ERP documents for Manager authorization."}
          </p>
        </div>
      ) : (
        <div
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: "100%",
            position: "relative",
          }}
        >
          {virtualItems.map((virtualRow) => {
            const msg = displayedMessages[virtualRow.index];
            if (!msg) return null;
            return (
              <div
                key={msg.id}
                data-index={virtualRow.index}
                ref={virtualizer.measureElement}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${virtualRow.start}px)`,
                  paddingBottom: "16px",
                }}
              >
                <ForumMessageItem
                  msg={msg}
                  user={user}
                  directory={directory}
                  erpRefs={erpRefs}
                  isCurrentUserManager={isCurrentUserManager}
                  isLoadingNtpPreview={isLoadingNtpPreview}
                  loadingDocPreviewId={loadingDocPreviewId}
                  joiningRoomCode={joiningRoomCode}
                  copiedRoomCode={copiedRoomCode}
                  restartingCallId={restartingCallId}
                  hasBusyCall={hasBusyCall}
                  setRestartingCallId={setRestartingCallId}
                  startDirectCall={startDirectCall}
                  handleJoinSharedRoom={handleJoinSharedRoom}
                  handleCopySharedCode={handleCopySharedCode}
                  navigate={navigate}
                  messageRefs={messageRefs}
                  scrollToMessage={scrollToMessage}
                  setLightboxZoom={setLightboxZoom}
                  setLightboxData={setLightboxData}
                  handleOpenNtpModal={handleOpenNtpModal}
                  handleOpenErpDocModal={handleOpenErpDocModal}
                  setAuthModalDoc={setAuthModalDoc}
                  openShareModal={openShareModal}
                  setReplyingTo={setReplyingTo}
                  handleOpenForwardModal={handleOpenForwardModal}
                  handleTogglePin={handleTogglePin}
                  handleDeleteMessage={handleDeleteMessage}
                />
              </div>
            );
          })}
        </div>
      )}
      <div ref={messagesEndRef} />
    </div>
  );
});
