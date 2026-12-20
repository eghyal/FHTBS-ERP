import React, { memo } from "react";
import {
  Phone,
  Mic,
  MicOff,
  VolumeX,
  Volume2,
  PictureInPicture2,
  PhoneOff,
  GripHorizontal,
  Minimize2,
  RefreshCw,
  Square,
  Circle,
  FileText,
  X,
  Plus,
} from "lucide-react";
import { cn } from "@/utils/format";
import { UserAvatar } from "@/shared/components/UserAvatar";
import { RemoteAudioPlayer, SignalBars, type StudioDrawerTab } from "@/features/workspace/components/team/MeetingVideoTiles";
import {
  type LivePeerState,
  type MeetingWindowMode,
  type PeerQualityStats,
  type TranscriptSegment,
  type DirectCallPeerProfile,
  formatClockDuration,
} from "@/features/workspace/components/team/teamTypes";
import {
  CallDurationClock,
  RecordingTimerBadge,
  VoiceMicMeterBar,
  type MicLevelEmitter,
} from "./MeetingCallTimers";

interface DirectVoiceCallViewProps {
  windowRootRef: React.RefObject<HTMLDivElement | null>;
  windowMode: MeetingWindowMode;
  stage: "LOBBY" | "WAITING" | "CONNECTING" | "IN_CALL";
  position: { x: number; y: number };
  meetingTitle: string;
  peerProfile?: DirectCallPeerProfile;
  remotePeers: LivePeerState[];
  remoteStreams: Record<string, MediaStream>;
  speakerMuted: boolean;
  onToggleSpeakerMuted: () => void;
  audioEnabled: boolean;
  onToggleMic: () => void;
  speakingUsers: Record<string, number>;
  overallQuality: PeerQualityStats;
  reconnecting: boolean;
  isSocketConnected: boolean;
  mediaNotice: string | null;
  micEmitter: MicLevelEmitter;
  audioInputs: MediaDeviceInfo[];
  selectedAudioId: string;
  onSelectAudioDevice: (deviceId: string) => void;
  isRecording: boolean;
  remoteRecordingActive: boolean;
  recordingStartedAtMs: number;
  uploadingRecording: boolean;
  onStartRecording: () => void;
  onStopRecording: () => void;
  drawerTab: StudioDrawerTab;
  onChangeDrawerTab: React.Dispatch<React.SetStateAction<StudioDrawerTab>>;
  captionsEnabled: boolean;
  onToggleLiveCaptions: () => void;
  liveTranscript: TranscriptSegment[];
  manualNoteInput: string;
  onManualNoteInputChange: (val: string) => void;
  onAddManualTranscriptNote: (e: React.FormEvent) => void;
  roomStartedAtMs?: number | null;
  onChangeWindowMode: (mode: MeetingWindowMode) => void;
  onHangup: () => void;
  onTitlebarPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onTitlebarPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onTitlebarPointerUp: () => void;
}

export const DirectVoiceCallView = memo(function DirectVoiceCallView({
  windowRootRef,
  windowMode,
  stage,
  position,
  meetingTitle,
  peerProfile,
  remotePeers,
  remoteStreams,
  speakerMuted,
  onToggleSpeakerMuted,
  audioEnabled,
  onToggleMic,
  speakingUsers,
  overallQuality,
  reconnecting,
  isSocketConnected,
  mediaNotice,
  micEmitter,
  audioInputs,
  selectedAudioId,
  onSelectAudioDevice,
  isRecording,
  remoteRecordingActive,
  recordingStartedAtMs,
  uploadingRecording,
  onStartRecording,
  onStopRecording,
  drawerTab,
  onChangeDrawerTab,
  captionsEnabled,
  onToggleLiveCaptions,
  liveTranscript,
  manualNoteInput,
  onManualNoteInputChange,
  onAddManualTranscriptNote,
  roomStartedAtMs,
  onChangeWindowMode,
  onHangup,
  onTitlebarPointerDown,
  onTitlebarPointerMove,
  onTitlebarPointerUp,
}: DirectVoiceCallViewProps) {
  const remotePeer = remotePeers[0];
  const peerName =
    remotePeer?.displayName ||
    peerProfile?.name ||
    meetingTitle.replace(/^Voice Call · /i, "");
  const peerDept = remotePeer?.department || peerProfile?.department || "";
  const peerUsername = remotePeer?.username || peerProfile?.username || "";
  const isPeerSpeaking = Boolean(peerUsername && speakingUsers[peerUsername]);
  const isConnectedVoice = stage === "IN_CALL" && remotePeers.length > 0;

  if (windowMode === "MINIMIZED") {
    return (
      <div
        ref={windowRootRef}
        className="fixed bottom-4 right-4 z-[95] w-[336px] bg-white border border-stone-200/90 rounded-2xl shadow-2xl overflow-hidden"
      >
        {Object.entries(remoteStreams).map(([sid, st]) => (
          <RemoteAudioPlayer key={sid} stream={st} muted={speakerMuted} />
        ))}
        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 bg-white">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <Phone className="w-3 h-3 text-emerald-600 shrink-0" />
              <span className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700 shrink-0">
                {stage === "CONNECTING" ? "Connecting" : isConnectedVoice ? "Voice Call" : "Waiting"}
              </span>
              <span className="text-stone-300" aria-hidden="true">·</span>
              <span className="text-xs font-bold text-stone-900 truncate">{peerName}</span>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-stone-500 mt-0.5">
              <CallDurationClock
                active={stage === "IN_CALL"}
                startedAtMs={roomStartedAtMs}
              />
              <SignalBars
                level={overallQuality.level}
                rttMs={overallQuality.rttMs}
                packetLossPct={overallQuality.packetLossPct}
                compact
              />
              {overallQuality.rttMs !== null && overallQuality.rttMs !== undefined && (
                <span>{Math.round(overallQuality.rttMs)}ms</span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onToggleMic}
              className={cn(
                "h-7 w-7 rounded-lg inline-flex items-center justify-center cursor-pointer transition-colors",
                audioEnabled
                  ? "bg-stone-100 hover:bg-stone-200 text-stone-700"
                  : "bg-rose-600 hover:bg-rose-700 text-white",
              )}
              title={audioEnabled ? "Mute" : "Unmute"}
            >
              {audioEnabled ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={onToggleSpeakerMuted}
              className={cn(
                "h-7 w-7 rounded-lg inline-flex items-center justify-center cursor-pointer transition-colors",
                speakerMuted
                  ? "bg-rose-600 hover:bg-rose-700 text-white"
                  : "bg-stone-100 hover:bg-stone-200 text-stone-700",
              )}
              title={speakerMuted ? "Unmute speaker" : "Mute speaker"}
            >
              {speakerMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => onChangeWindowMode("FLOATING")}
              className="h-7 w-7 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 inline-flex items-center justify-center cursor-pointer"
              title="Expand call card"
            >
              <PictureInPicture2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onHangup}
              className="h-7 w-7 rounded-lg bg-rose-600 hover:bg-rose-700 text-white inline-flex items-center justify-center cursor-pointer transition-colors"
              title="End call"
            >
              <PhoneOff className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  const showDrawer = Boolean(drawerTab === "TRANSCRIPT" || drawerTab === "CHAT");

  return (
    <div
      ref={windowRootRef}
      style={{
        left: `${position.x}px`,
        top: `${position.y}px`,
        width: showDrawer ? "min(680px, calc(100vw - 24px))" : "min(368px, calc(100vw - 24px))",
      }}
      className="fixed z-[95] bg-white border border-stone-200/95 rounded-2xl shadow-2xl overflow-hidden select-none flex flex-col"
    >
      {Object.entries(remoteStreams).map(([sid, st]) => (
        <RemoteAudioPlayer key={sid} stream={st} muted={speakerMuted} />
      ))}

      <div
        onPointerDown={onTitlebarPointerDown}
        onPointerMove={onTitlebarPointerMove}
        onPointerUp={onTitlebarPointerUp}
        className="px-3.5 py-2 bg-stone-50 border-b border-stone-200/90 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing shrink-0"
      >
        <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
          <GripHorizontal className="w-3.5 h-3.5 text-stone-400 shrink-0" />
          <Phone className="w-3 h-3 text-emerald-600 shrink-0" />
          <span className="font-semibold uppercase tracking-wide text-stone-700 shrink-0">
            Voice Call
          </span>
          <span className="text-stone-300" aria-hidden="true">·</span>
          <CallDurationClock
            active={stage === "IN_CALL"}
            startedAtMs={roomStartedAtMs}
            fallbackText={stage === "CONNECTING" ? "Connecting" : undefined}
            className="font-mono tabular-nums text-stone-600 shrink-0"
          />
          {(isRecording || remoteRecordingActive) && (
            <>
              <span className="text-stone-300" aria-hidden="true">·</span>
              <RecordingTimerBadge
                active={isRecording || remoteRecordingActive}
                startedAtMs={recordingStartedAtMs}
              />
            </>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <SignalBars
            level={overallQuality.level}
            rttMs={overallQuality.rttMs}
            packetLossPct={overallQuality.packetLossPct}
            compact
          />
          <button
            type="button"
            onClick={() => onChangeWindowMode("MINIMIZED")}
            className="h-6 w-6 rounded-md inline-flex items-center justify-center text-stone-600 hover:bg-stone-200/70 hover:text-stone-900 cursor-pointer transition-colors"
            title="Minimize"
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {(reconnecting || !isSocketConnected) && (
        <div className="px-3.5 py-1.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 text-[11px] text-amber-900">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <RefreshCw className="w-3 h-3 animate-spin text-amber-700" />
            Reconnecting audio...
          </span>
        </div>
      )}

      <div className="flex flex-1 min-h-0">
        <div className="w-full sm:w-[366px] shrink-0 p-5 flex flex-col justify-between gap-4 bg-white">
          <div className="flex flex-col items-center text-center pt-1">
            <UserAvatar
              src={remotePeer?.avatarUrl || peerProfile?.avatarUrl}
              name={peerName}
              username={peerUsername}
              size="2xl"
              rounded="2xl"
              className={cn(
                "w-16 h-16 shadow-sm transition-all",
                isPeerSpeaking && "ring-2 ring-emerald-500 ring-offset-2",
              )}
              fallbackClassName="bg-stone-900 text-white border-stone-800"
            />
            <h3 className="mt-3 text-sm font-bold text-stone-900 truncate max-w-full">
              {peerName}
            </h3>
            <p className="text-[11.5px] text-stone-500 mt-0.5 truncate max-w-full">
              {peerUsername ? `@${peerUsername}` : ""}
              {peerUsername && peerDept ? " · " : ""}
              {peerDept}
            </p>
            <div className="mt-2 inline-flex items-center gap-2 text-[11px] font-medium text-stone-600">
              <span
                className={cn(
                  "font-semibold",
                  isConnectedVoice ? "text-emerald-700" : "text-stone-600",
                )}
              >
                {stage === "CONNECTING"
                  ? "Joining audio channel..."
                  : isConnectedVoice
                    ? "Audio Connected"
                    : "Waiting for peer audio..."}
              </span>
              {remotePeer && !remotePeer.audioEnabled && (
                <>
                  <span className="text-stone-300" aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-rose-600">
                    <MicOff className="w-3 h-3" /> Peer muted
                  </span>
                </>
              )}
            </div>
            {mediaNotice && (
              <p className="mt-1.5 text-[10.5px] text-amber-700">{mediaNotice}</p>
            )}
          </div>

          <div className="space-y-2 pt-2 border-t border-stone-100">
            <VoiceMicMeterBar emitter={micEmitter} audioEnabled={audioEnabled} />
            {audioInputs.length > 1 && (
              <select
                value={selectedAudioId}
                onChange={(e) => onSelectAudioDevice(e.target.value)}
                className="w-full h-7 px-2 rounded-lg border border-stone-200 bg-stone-50 text-[11px] text-stone-700 focus:outline-none"
              >
                {audioInputs.map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>
                    {d.label || `Microphone ${i + 1}`}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="pt-2 border-t border-stone-100 flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={onToggleMic}
              className={cn(
                "h-9 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0",
                audioEnabled
                  ? "bg-stone-100 hover:bg-stone-200 text-stone-800"
                  : "bg-rose-600 hover:bg-rose-700 text-white",
              )}
              title={audioEnabled ? "Mute mic" : "Unmute mic"}
            >
              {audioEnabled ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
              <span>{audioEnabled ? "Mute" : "Muted"}</span>
            </button>

            <button
              type="button"
              onClick={onToggleSpeakerMuted}
              className={cn(
                "h-9 w-9 rounded-xl inline-flex items-center justify-center cursor-pointer transition-colors shrink-0",
                speakerMuted
                  ? "bg-rose-600 hover:bg-rose-700 text-white"
                  : "bg-stone-100 hover:bg-stone-200 text-stone-700",
              )}
              title={speakerMuted ? "Unmute speaker" : "Mute speaker"}
            >
              {speakerMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={isRecording ? onStopRecording : onStartRecording}
              disabled={uploadingRecording}
              className={cn(
                "h-9 w-9 rounded-xl inline-flex items-center justify-center cursor-pointer transition-colors shrink-0",
                isRecording
                  ? "bg-rose-600 hover:bg-rose-700 text-white"
                  : "bg-stone-100 hover:bg-stone-200 text-stone-700",
              )}
              title={isRecording ? "Stop recording (Minutes)" : "Record audio for optional Minutes"}
            >
              {isRecording ? (
                <Square className="w-3 h-3 fill-white" />
              ) : (
                <Circle className="w-3 h-3 text-rose-600 fill-rose-600" />
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                onChangeDrawerTab((d) => (d === "TRANSCRIPT" ? null : "TRANSCRIPT"))
              }
              className={cn(
                "h-9 w-9 rounded-xl inline-flex items-center justify-center cursor-pointer transition-colors shrink-0",
                drawerTab === "TRANSCRIPT"
                  ? "bg-stone-900 text-white"
                  : "bg-stone-100 hover:bg-stone-200 text-stone-700",
              )}
              title="Optional Notes & Minutes"
            >
              <FileText className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onHangup}
              className="h-9 px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 shadow-xs"
              title="End call"
            >
              <PhoneOff className="w-3.5 h-3.5" />
              <span>End</span>
            </button>
          </div>
        </div>

        {drawerTab === "TRANSCRIPT" && (
          <div className="hidden sm:flex flex-1 flex-col border-l border-stone-200 bg-stone-50/40 max-h-[340px]">
            <div className="px-3 py-2 bg-stone-50 border-b border-stone-200 flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-stone-800">
                Optional Call Notes (Minutes)
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onToggleLiveCaptions}
                  className={cn(
                    "px-2 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer",
                    captionsEnabled
                      ? "bg-stone-900 text-white"
                      : "bg-white border border-stone-200 text-stone-600",
                  )}
                >
                  {captionsEnabled ? "Captions On" : "Captions"}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeDrawerTab(null)}
                  className="p-0.5 rounded text-stone-400 hover:text-stone-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {liveTranscript.length === 0 ? (
                <div className="py-8 text-center text-xs text-stone-400">
                  Add call notes or enable recording to save optional Minutes.
                </div>
              ) : (
                liveTranscript.map((seg) => (
                  <div key={seg.id} className="p-2 rounded-xl bg-white border border-stone-200/80">
                    <div className="flex items-center justify-between text-[10px] text-stone-400">
                      <span className="font-semibold text-stone-800">{seg.speakerName}</span>
                      <span className="font-mono tabular-nums">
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
                placeholder="Add optional call note..."
                className="flex-1 h-8 px-2.5 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-900 focus:outline-none"
              />
              <button
                type="submit"
                className="h-8 w-8 inline-flex items-center justify-center rounded-xl bg-stone-900 hover:bg-stone-800 text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
});
