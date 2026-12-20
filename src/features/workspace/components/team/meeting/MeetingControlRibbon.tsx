import React, { memo } from "react";
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  AudioWaveform,
  Loader2,
  Lock,
  Sparkles,
  Image as ImageIcon,
  X,
  Ban,
  Check,
  Upload,
  MonitorOff,
  MonitorUp,
  Hand,
  Square,
  Circle,
  Subtitles,
  MessageSquare,
  FileText,
  Users,
  Link2,
  ListChecks,
  Shield,
  VolumeX,
  Unlock,
  PhoneOff,
  LogOut,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { cn } from "@/utils/format";
import type { StudioDrawerTab } from "@/features/workspace/components/team/MeetingVideoTiles";
import type {
  VideoQualityPreset,
  VirtualBackgroundMode,
  VirtualBackgroundStatus,
} from "@/features/workspace/components/team/virtualBackgroundEngine";
import type { LiveRoomState } from "@/features/workspace/components/team/teamTypes";

const DRAWER_BUTTONS = [
  { id: "CHAT", icon: MessageSquare, label: "Chat" },
  { id: "TRANSCRIPT", icon: FileText, label: "Notes" },
  { id: "PEOPLE", icon: Users, label: "People" },
  { id: "DOCS", icon: Link2, label: "Docs" },
  { id: "AGENDA", icon: ListChecks, label: "Agenda" },
] as const;

interface MeetingControlRibbonProps {
  audioEnabled: boolean;
  onToggleMic: () => void;
  videoEnabled: boolean;
  onToggleCam: () => void;
  noiseSuppression: boolean;
  onToggleNoiseSuppression: () => void;
  showBgMenu: boolean;
  onToggleBgMenu: () => void;
  onCloseBgMenu: () => void;
  effectiveBgMode: VirtualBackgroundMode;
  isHostBannerEnforced: boolean;
  bannerSrc: string | null;
  vbStatus: VirtualBackgroundStatus;
  userBgMode: "NONE" | "BLUR" | "IMAGE";
  onChangeUserBgMode: (mode: "NONE" | "BLUR" | "IMAGE") => void;
  customBgUrl: string | null;
  onTriggerBgUpload: () => void;
  onClearCustomBg: () => void;
  preserveHeldItems: boolean;
  onChangePreserveHeldItems: (val: boolean) => void;
  enablePostureDetection: boolean;
  onChangeEnablePostureDetection: (val: boolean) => void;
  showSkeletonGuide: boolean;
  onChangeShowSkeletonGuide: (val: boolean) => void;
  qualityPreset: VideoQualityPreset;
  onChangeQualityPreset: (preset: VideoQualityPreset) => void;
  screenSharing: boolean;
  onToggleScreenShare: () => void;
  handRaised: boolean;
  onToggleHand: () => void;
  isRecording: boolean;
  onStartRecording: () => void;
  onStopRecording: () => void;
  captionsEnabled: boolean;
  onToggleLiveCaptions: () => void;
  captionLanguage: "id" | "en";
  onSwitchCaptionLanguage: (lang: "id" | "en") => void;
  drawerTab: StudioDrawerTab;
  onToggleDrawerTab: (tab: Exclude<StudioDrawerTab, null>) => void;
  isDirectSession: boolean;
  isHostOrCoHost: boolean;
  showModMenu: boolean;
  onToggleModMenu: () => void;
  onCloseModMenu: () => void;
  roomState: LiveRoomState | null;
  onModerate: (
    action: "MUTE_ALL" | "LOWER_HANDS" | "TOGGLE_LOCK" | "TOGGLE_LOBBY",
  ) => void;
  endingSession: boolean;
  onEndMeetingForAll: (openMinutesAfter?: boolean) => void;
  onLeaveOrClose: () => void;
}

export const MeetingControlRibbon = memo(function MeetingControlRibbon({
  audioEnabled,
  onToggleMic,
  videoEnabled,
  onToggleCam,
  noiseSuppression,
  onToggleNoiseSuppression,
  showBgMenu,
  onToggleBgMenu,
  onCloseBgMenu,
  effectiveBgMode,
  isHostBannerEnforced,
  bannerSrc,
  vbStatus,
  userBgMode,
  onChangeUserBgMode,
  customBgUrl,
  onTriggerBgUpload,
  onClearCustomBg,
  preserveHeldItems,
  onChangePreserveHeldItems,
  enablePostureDetection,
  onChangeEnablePostureDetection,
  showSkeletonGuide,
  onChangeShowSkeletonGuide,
  qualityPreset,
  onChangeQualityPreset,
  screenSharing,
  onToggleScreenShare,
  handRaised,
  onToggleHand,
  isRecording,
  onStartRecording,
  onStopRecording,
  captionsEnabled,
  onToggleLiveCaptions,
  captionLanguage,
  onSwitchCaptionLanguage,
  drawerTab,
  onToggleDrawerTab,
  isDirectSession,
  isHostOrCoHost,
  showModMenu,
  onToggleModMenu,
  onCloseModMenu,
  roomState,
  onModerate,
  endingSession,
  onEndMeetingForAll,
  onLeaveOrClose,
}: MeetingControlRibbonProps) {
  return (
    <div className="px-3.5 py-2.5 bg-white border-t border-stone-200/90 flex flex-wrap items-center justify-between gap-2 shrink-0">
      {/* Left Clusters: Media + Capture/Captions */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-stone-100/90 border border-stone-200/80">
          <button
            type="button"
            onClick={onToggleMic}
            className={cn(
              "h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors",
              audioEnabled
                ? "bg-white text-stone-800 shadow-2xs hover:bg-stone-50"
                : "bg-rose-600 text-white hover:bg-rose-700",
            )}
          >
            {audioEnabled ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
            {audioEnabled ? "Mic" : "Muted"}
          </button>

          <button
            type="button"
            onClick={onToggleCam}
            className={cn(
              "h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors",
              videoEnabled
                ? "bg-white text-stone-800 shadow-2xs hover:bg-stone-50"
                : "bg-rose-600 text-white hover:bg-rose-700",
            )}
          >
            {videoEnabled ? <Video className="w-3.5 h-3.5" /> : <VideoOff className="w-3.5 h-3.5" />}
            {videoEnabled ? "Cam" : "Off"}
          </button>

          <button
            type="button"
            onClick={onToggleNoiseSuppression}
            className={cn(
              "h-7 px-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors",
              noiseSuppression
                ? "bg-emerald-600 text-white"
                : "text-stone-600 hover:bg-white/80",
            )}
            title={noiseSuppression ? "Noise suppression active" : "Enable noise suppression"}
          >
            <AudioWaveform className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">NS</span>
          </button>

          {/* Virtual Background / Host Banner Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={onToggleBgMenu}
              className={cn(
                "h-7 px-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors",
                effectiveBgMode !== "NONE"
                  ? isHostBannerEnforced
                    ? "bg-stone-900 text-white"
                    : "bg-emerald-600 text-white"
                  : "text-stone-700 hover:bg-white/80",
              )}
              title={
                isHostBannerEnforced
                  ? "Host Room Banner enforced as background"
                  : "Virtual background settings"
              }
            >
              {vbStatus.loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : isHostBannerEnforced ? (
                <Lock className="w-3.5 h-3.5" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span className="hidden xl:inline">BG</span>
            </button>

            {showBgMenu && (
              <div className="absolute bottom-full left-0 mb-2 w-68 bg-white border border-stone-200 rounded-xl shadow-xl p-2.5 z-50 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-stone-100">
                  <div className="min-w-0">
                    <span className="font-bold text-stone-900 inline-flex items-center gap-1.5">
                      <ImageIcon className="w-3.5 h-3.5 text-stone-500" />
                      Vision &amp; Background
                    </span>
                    <div className="text-[10px] font-mono tabular-nums text-stone-500 mt-0.5">
                      {vbStatus.loading
                        ? "Initializing MediaPipe + MMPose..."
                        : vbStatus.engine !== "IDLE"
                          ? `${vbStatus.compositor === "WebGL2" ? "WebGL2" : "Canvas2D"}${vbStatus.resolutionLabel ? ` · ${vbStatus.resolutionLabel}` : ""}${vbStatus.fps && vbStatus.fps > 0 ? ` · ${vbStatus.fps}fps` : ""}`
                          : "MediaPipe + MMPose · Standby"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onCloseBgMenu}
                    className="p-0.5 rounded text-stone-400 hover:text-stone-700 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {isHostBannerEnforced ? (
                  <div className="space-y-2">
                    {bannerSrc && (
                      <img
                        src={bannerSrc}
                        alt="Enforced host banner"
                        className="w-full h-20 rounded-lg object-cover border border-stone-200"
                      />
                    )}
                    <div className="p-2 rounded-lg bg-stone-50 border border-stone-200/80 text-[11px] text-stone-600 space-y-0.5">
                      <div className="font-semibold text-stone-900 flex items-center gap-1">
                        <Lock className="w-3 h-3 text-amber-600" />
                        Host Room Banner Enforced
                      </div>
                      <p className="text-[10.5px] text-stone-500">
                        Applied automatically whenever your camera is on. Turn camera off to show your avatar.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onChangeUserBgMode("NONE");
                        onCloseBgMenu();
                      }}
                      className={cn(
                        "w-full px-2.5 py-1.5 rounded-lg text-left font-medium flex items-center justify-between cursor-pointer transition-colors",
                        userBgMode === "NONE"
                          ? "bg-stone-900 text-white"
                          : "text-stone-700 hover:bg-stone-100",
                      )}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Ban className="w-3.5 h-3.5" />
                        None (Original)
                      </span>
                      {userBgMode === "NONE" && <Check className="w-3.5 h-3.5" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onChangeUserBgMode("BLUR");
                        onCloseBgMenu();
                      }}
                      className={cn(
                        "w-full px-2.5 py-1.5 rounded-lg text-left font-medium flex items-center justify-between cursor-pointer transition-colors",
                        userBgMode === "BLUR"
                          ? "bg-stone-900 text-white"
                          : "text-stone-700 hover:bg-stone-100",
                      )}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Sparkles className="w-3.5 h-3.5" />
                        Background Blur
                      </span>
                      {userBgMode === "BLUR" && <Check className="w-3.5 h-3.5" />}
                    </button>

                    <button
                      type="button"
                      onClick={onTriggerBgUpload}
                      className={cn(
                        "w-full px-2.5 py-1.5 rounded-lg text-left font-medium flex items-center justify-between cursor-pointer transition-colors",
                        userBgMode === "IMAGE"
                          ? "bg-stone-900 text-white"
                          : "text-stone-700 hover:bg-stone-100",
                      )}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Upload className="w-3.5 h-3.5" />
                        {customBgUrl ? "Change Custom Image" : "Upload Custom Image"}
                      </span>
                      {userBgMode === "IMAGE" && <Check className="w-3.5 h-3.5" />}
                    </button>

                    {customBgUrl && (
                      <div className="pt-1.5 border-t border-stone-100 flex items-center justify-between gap-2">
                        <img
                          src={customBgUrl}
                          alt="Selected custom background"
                          className="w-12 h-8 rounded object-cover border border-stone-200"
                        />
                        <button
                          type="button"
                          onClick={onClearCustomBg}
                          className="px-2 py-1 rounded-md text-[10.5px] font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
                        >
                          Remove Image
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className="pt-2 border-t border-stone-100 space-y-1.5">
                  {effectiveBgMode !== "NONE" && (
                    <label className="flex items-start gap-2 text-[11px] text-stone-600 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={preserveHeldItems}
                        onChange={(e) => onChangePreserveHeldItems(e.target.checked)}
                        className="mt-0.5 h-3.5 w-3.5 rounded border-stone-300 accent-stone-900 cursor-pointer shrink-0"
                      />
                      <span className="leading-snug">
                        Keep held items visible (hand-anchored)
                      </span>
                    </label>
                  )}

                  <label className="flex items-start gap-2 text-[11px] text-stone-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={enablePostureDetection}
                      onChange={(e) => onChangeEnablePostureDetection(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 rounded border-stone-300 accent-stone-900 cursor-pointer shrink-0"
                    />
                    <span className="leading-snug">
                      Detect sitting posture (MMPose)
                    </span>
                  </label>

                  {enablePostureDetection && (
                    <div className="pl-5 space-y-1">
                      <label className="flex items-center gap-2 text-[10.5px] text-stone-500 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={showSkeletonGuide}
                          onChange={(e) => onChangeShowSkeletonGuide(e.target.checked)}
                          className="h-3 w-3 rounded border-stone-300 accent-stone-900 cursor-pointer shrink-0"
                        />
                        <span>Show local alignment guide</span>
                      </label>
                      {vbStatus.posture.status !== "IDLE" && (
                        <div
                          className={cn(
                            "text-[10.5px] font-medium tabular-nums",
                            vbStatus.posture.status === "BALANCED"
                              ? "text-emerald-700"
                              : "text-amber-700",
                          )}
                        >
                          {vbStatus.posture.label} · {vbStatus.posture.shoulderTiltDeg}°
                        </div>
                      )}
                    </div>
                  )}

                  <div className="pt-1 flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-medium text-stone-500">Quality</span>
                    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-stone-100 border border-stone-200/80">
                      {(
                        [
                          { id: "AUTO", label: "Auto" },
                          { id: "PERFORMANCE_540P", label: "540p" },
                          { id: "HD_720P", label: "720p" },
                        ] as const
                      ).map((q) => (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => onChangeQualityPreset(q.id)}
                          className={cn(
                            "h-5 px-2 rounded-md text-[10px] font-semibold cursor-pointer transition-colors",
                            qualityPreset === q.id
                              ? "bg-stone-900 text-white"
                              : "text-stone-600 hover:text-stone-900",
                          )}
                        >
                          {q.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleScreenShare}
            className={cn(
              "h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors",
              screenSharing
                ? "bg-stone-900 text-white"
                : "text-stone-700 hover:bg-white/80",
            )}
          >
            {screenSharing ? (
              <MonitorOff className="w-3.5 h-3.5" />
            ) : (
              <MonitorUp className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">{screenSharing ? "Stop" : "Share"}</span>
          </button>

          <button
            type="button"
            onClick={onToggleHand}
            className={cn(
              "h-7 px-2 rounded-lg text-xs font-semibold inline-flex items-center cursor-pointer transition-colors",
              handRaised ? "bg-amber-500 text-white" : "text-stone-600 hover:bg-white/80",
            )}
            title="Raise hand"
          >
            <Hand className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-stone-100/90 border border-stone-200/80">
          <button
            type="button"
            onClick={isRecording ? onStopRecording : onStartRecording}
            className={cn(
              "h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors",
              isRecording
                ? "bg-rose-600 text-white hover:bg-rose-700"
                : "text-stone-700 hover:bg-white/80",
            )}
          >
            {isRecording ? (
              <Square className="w-3 h-3 fill-white" />
            ) : (
              <Circle className="w-3 h-3 text-rose-600 fill-rose-600" />
            )}
            {isRecording ? "Stop" : "Record"}
          </button>

          <span className="h-4 w-px bg-stone-200" aria-hidden="true" />

          <button
            type="button"
            onClick={onToggleLiveCaptions}
            className={cn(
              "h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors",
              captionsEnabled
                ? "bg-stone-900 text-white"
                : "text-stone-700 hover:bg-white/80",
            )}
          >
            <Subtitles className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Captions</span>
          </button>

          <div className="inline-flex items-center gap-0.5 pl-0.5">
            {(["id", "en"] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => onSwitchCaptionLanguage(lang)}
                className={cn(
                  "h-6 px-1.5 rounded-md text-[10.5px] font-mono font-semibold uppercase cursor-pointer transition-colors",
                  captionLanguage === lang
                    ? "bg-white text-stone-900 shadow-2xs"
                    : "text-stone-500 hover:text-stone-800",
                )}
                title={lang === "id" ? "Indonesian (KBBI-V)" : "English"}
              >
                {lang}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right Clusters: Workspace Drawers + Host/Exit */}
      <div className="flex flex-wrap items-center gap-1.5 relative">
        <div className="inline-flex items-center gap-0.5 p-1 rounded-xl bg-stone-100/90 border border-stone-200/80">
          {DRAWER_BUTTONS.map((item) => {
            const Icon = item.icon;
            const active = drawerTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onToggleDrawerTab(item.id)}
                className={cn(
                  "h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors",
                  active
                    ? "bg-white text-stone-900 shadow-2xs"
                    : "text-stone-600 hover:text-stone-900 hover:bg-white/60",
                )}
                title={item.label}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="hidden 2xl:inline">{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="inline-flex items-center gap-1.5">
          {!isDirectSession && isHostOrCoHost && (
            <div className="relative">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={<Shield className="w-3.5 h-3.5" />}
                onClick={onToggleModMenu}
              >
                Host
              </Button>
              {showModMenu && (
                <div className="absolute bottom-full right-0 mb-2 w-48 bg-white border border-stone-200 rounded-xl shadow-lg py-1 z-50 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      onCloseModMenu();
                      onModerate("MUTE_ALL");
                    }}
                    className="w-full px-3 py-2 text-left text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer"
                  >
                    <VolumeX className="w-3.5 h-3.5 text-stone-400" />
                    Mute All
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onCloseModMenu();
                      onModerate("LOWER_HANDS");
                    }}
                    className="w-full px-3 py-2 text-left text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer"
                  >
                    <Hand className="w-3.5 h-3.5 text-stone-400" />
                    Lower Hands
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onCloseModMenu();
                      onModerate("TOGGLE_LOCK");
                    }}
                    className="w-full px-3 py-2 text-left text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer"
                  >
                    {roomState?.isLocked ? (
                      <Unlock className="w-3.5 h-3.5 text-stone-400" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 text-stone-400" />
                    )}
                    {roomState?.isLocked ? "Unlock Room" : "Lock Room"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onCloseModMenu();
                      onModerate("TOGGLE_LOBBY");
                    }}
                    className="w-full px-3 py-2 text-left text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer"
                  >
                    <Shield className="w-3.5 h-3.5 text-stone-400" />
                    {roomState?.lobbyEnabled ? "Disable Lobby" : "Enable Lobby"}
                  </button>
                  <button
                    type="button"
                    onClick={() => onEndMeetingForAll(true)}
                    disabled={endingSession}
                    className="w-full px-3 py-2 text-left text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer border-t border-stone-100 mt-1 pt-2"
                  >
                    <FileText className="w-3.5 h-3.5 text-stone-400" />
                    End &amp; Open Minutes
                  </button>
                </div>
              )}
            </div>
          )}

          {isDirectSession ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              leftIcon={<PhoneOff className="w-3.5 h-3.5" />}
              onClick={onLeaveOrClose}
            >
              End Call
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={<LogOut className="w-3.5 h-3.5" />}
                onClick={onLeaveOrClose}
              >
                Leave
              </Button>

              {isHostOrCoHost && (
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  isLoading={endingSession}
                  leftIcon={<PhoneOff className="w-3.5 h-3.5" />}
                  onClick={() => onEndMeetingForAll(false)}
                >
                  End
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
});
