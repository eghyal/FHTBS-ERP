import React, { memo } from "react";
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  AudioWaveform,
  Wifi,
  Volume2,
  Sparkles,
  Loader2,
  Lock,
  Ban,
  Upload,
  Activity,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { cn } from "@/utils/format";
import { UserAvatar } from "@/shared/components/UserAvatar";
import { PostureSkeletonOverlay } from "@/features/workspace/components/team/MeetingVideoTiles";
import type {
  VideoQualityPreset,
  VirtualBackgroundMode,
  VirtualBackgroundStatus,
} from "@/features/workspace/components/team/virtualBackgroundEngine";
import type { TeamMeeting, RoomCheckPreview } from "@/features/workspace/components/team/teamTypes";
import { LobbyMicMeterBar, type MicLevelEmitter } from "./MeetingCallTimers";

interface MeetingLobbyStageProps {
  lobbyVideoRef: React.RefObject<HTMLVideoElement | null>;
  lobbyDisplayStream: MediaStream | null;
  userAvatarUrl?: string | null;
  userName?: string | null;
  userUsername?: string | null;
  audioEnabled: boolean;
  videoEnabled: boolean;
  noiseSuppression: boolean;
  mediaNotice: string | null;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onToggleNoiseSuppression: () => void;
  isSocketConnected: boolean;
  testingSpeaker: boolean;
  onTestSpeaker: () => void;
  micEmitter: MicLevelEmitter;
  audioInputs: MediaDeviceInfo[];
  videoInputs: MediaDeviceInfo[];
  selectedAudioId: string;
  selectedVideoId: string;
  onSelectAudioDevice: (id: string) => void;
  onSelectVideoDevice: (id: string) => void;
  vbStatus: VirtualBackgroundStatus;
  isHostBannerEnforced: boolean;
  bannerSrc: string | null;
  effectiveBgMode: VirtualBackgroundMode;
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
  activeMeeting: TeamMeeting;
  preview: RoomCheckPreview;
  myLiveRole: "HOST" | "CO_HOST" | "PARTICIPANT";
  onEnterMeeting: () => void;
  onCancelLobby: () => void;
}

export const MeetingLobbyStage = memo(function MeetingLobbyStage({
  lobbyVideoRef,
  lobbyDisplayStream,
  userAvatarUrl,
  userName,
  userUsername,
  audioEnabled,
  videoEnabled,
  noiseSuppression,
  mediaNotice,
  onToggleMic,
  onToggleCam,
  onToggleNoiseSuppression,
  isSocketConnected,
  testingSpeaker,
  onTestSpeaker,
  micEmitter,
  audioInputs,
  videoInputs,
  selectedAudioId,
  selectedVideoId,
  onSelectAudioDevice,
  onSelectVideoDevice,
  vbStatus,
  isHostBannerEnforced,
  bannerSrc,
  effectiveBgMode,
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
  activeMeeting,
  preview,
  myLiveRole,
  onEnterMeeting,
  onCancelLobby,
}: MeetingLobbyStageProps) {
  const hasLobbyVideoTrack = Boolean(
    lobbyDisplayStream &&
      videoEnabled &&
      lobbyDisplayStream.getVideoTracks().length > 0,
  );

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-stone-50/40 select-text">
      <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Camera Stage & Quick Hardware Controls */}
        <div className="lg:col-span-7 space-y-3">
          <div className="meeting-video-stage relative aspect-video rounded-2xl overflow-hidden border border-stone-800 flex items-center justify-center">
            <video
              ref={lobbyVideoRef}
              autoPlay
              playsInline
              muted
              className={cn(
                "w-full h-full object-cover scale-x-[-1]",
                !hasLobbyVideoTrack && "hidden",
              )}
            />
            {!hasLobbyVideoTrack && (
              <div className="flex flex-col items-center justify-center text-center p-6 pb-14">
                <UserAvatar
                  src={userAvatarUrl}
                  name={userName}
                  username={userUsername}
                  size="2xl"
                  rounded="2xl"
                  className="w-16 h-16 shadow-sm"
                  fallbackClassName="meeting-video-avatar-box border-0 text-xl tracking-wide"
                />
                <p className="meeting-video-avatar-name mt-2.5 text-[13px] font-semibold">
                  {userName || userUsername}
                </p>
                {mediaNotice && (
                  <p className="meeting-video-avatar-dept text-[11px] mt-0.5">
                    {mediaNotice}
                  </p>
                )}
              </div>
            )}

            {hasLobbyVideoTrack && showSkeletonGuide && enablePostureDetection && (
              <PostureSkeletonOverlay
                keypoints={vbStatus.posture.keypoints}
                status={vbStatus.posture.status}
              />
            )}

            {hasLobbyVideoTrack && (
              <div className="absolute top-3 right-3 pointer-events-none">
                <span className="meeting-name-tag px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5">
                  <span className="meeting-name-tag-name truncate max-w-[180px]">
                    {userName || userUsername}
                  </span>
                  <span className="meeting-name-tag-role text-[11px] font-medium">
                    (You)
                  </span>
                </span>
              </div>
            )}

            {videoEnabled && (effectiveBgMode !== "NONE" || enablePostureDetection) && (
              <div className="absolute top-3 left-3 pointer-events-none">
                <span className="meeting-name-tag inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium">
                  {vbStatus.loading ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : isHostBannerEnforced ? (
                    <Lock className="w-3 h-3 text-amber-400" />
                  ) : effectiveBgMode !== "NONE" ? (
                    <Sparkles className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Activity
                      className={cn(
                        "w-3 h-3",
                        vbStatus.posture.status === "BALANCED"
                          ? "text-emerald-400"
                          : "text-amber-400",
                      )}
                    />
                  )}
                  {vbStatus.loading ? (
                    "Preparing MediaPipe + MMPose..."
                  ) : (
                    <>
                      {effectiveBgMode !== "NONE" && (
                        <span>
                          {isHostBannerEnforced
                            ? "Host Banner"
                            : effectiveBgMode === "BLUR"
                              ? "Background Blur"
                              : "Custom Background"}
                        </span>
                      )}
                      {effectiveBgMode !== "NONE" && enablePostureDetection && (
                        <span className="meeting-name-tag-sep" aria-hidden="true">
                          ·
                        </span>
                      )}
                      {enablePostureDetection && (
                        <span
                          className={cn(
                            "tabular-nums",
                            vbStatus.posture.status === "BALANCED"
                              ? "text-emerald-300"
                              : vbStatus.posture.status === "TILTED" ||
                                  vbStatus.posture.status === "SLOUCHING" ||
                                  vbStatus.posture.status === "OFF_CENTER"
                                ? "text-amber-300"
                                : "text-slate-200",
                          )}
                        >
                          {vbStatus.posture.label}
                          {vbStatus.posture.shoulderTiltDeg >= 1 &&
                          vbStatus.posture.status !== "IDLE" &&
                          vbStatus.posture.status !== "UNAVAILABLE"
                            ? ` (${vbStatus.posture.shoulderTiltDeg}°)`
                            : ""}
                        </span>
                      )}
                    </>
                  )}
                </span>
              </div>
            )}

            <div className="meeting-stage-toolbar absolute bottom-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 p-1 rounded-xl">
              <button
                type="button"
                onClick={onToggleMic}
                className={cn(
                  "h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap",
                  audioEnabled
                    ? "bg-stone-800 hover:bg-stone-700 text-white"
                    : "bg-rose-600 hover:bg-rose-700 text-white",
                )}
              >
                {audioEnabled ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                {audioEnabled ? "Mic On" : "Muted"}
              </button>
              <button
                type="button"
                onClick={onToggleCam}
                className={cn(
                  "h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap",
                  videoEnabled
                    ? "bg-stone-800 hover:bg-stone-700 text-white"
                    : "bg-rose-600 hover:bg-rose-700 text-white",
                )}
              >
                {videoEnabled ? (
                  <Video className="w-3.5 h-3.5" />
                ) : (
                  <VideoOff className="w-3.5 h-3.5" />
                )}
                {videoEnabled ? "Cam On" : "Cam Off"}
              </button>
              <button
                type="button"
                onClick={onToggleNoiseSuppression}
                className={cn(
                  "h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap",
                  noiseSuppression
                    ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                    : "bg-stone-800 hover:bg-stone-700 text-stone-200",
                )}
                title="Filter background fan, keyboard, and ambient noise"
              >
                <AudioWaveform className="w-3.5 h-3.5" />
                {noiseSuppression ? "Noise Filter On" : "Noise Filter Off"}
              </button>
            </div>
          </div>

          <div className="bg-white border border-stone-200/80 rounded-xl p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-stone-900">
                Device &amp; Background Check
              </span>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] text-stone-500">
                  <Wifi
                    className={cn(
                      "w-3.5 h-3.5",
                      isSocketConnected ? "text-emerald-600" : "text-amber-600",
                    )}
                  />
                  {isSocketConnected ? "Signaling Ready" : "Connecting..."}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  leftIcon={<Volume2 className="w-3 h-3" />}
                  onClick={onTestSpeaker}
                  disabled={testingSpeaker}
                >
                  {testingSpeaker ? "Playing..." : "Test Audio"}
                </Button>
              </div>
            </div>

            <LobbyMicMeterBar emitter={micEmitter} enabled={audioEnabled} />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[10.5px] font-semibold text-stone-500">
                  Microphone
                </label>
                <select
                  value={selectedAudioId}
                  onChange={(e) => onSelectAudioDevice(e.target.value)}
                  className="w-full h-8 px-2.5 rounded-xl bg-white border border-stone-200 text-xs text-stone-700"
                >
                  <option value="">Default Microphone</option>
                  {audioInputs.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Mic ${d.deviceId.slice(0, 6)}`}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[10.5px] font-semibold text-stone-500">
                  Camera
                </label>
                <select
                  value={selectedVideoId}
                  onChange={(e) => onSelectVideoDevice(e.target.value)}
                  className="w-full h-8 px-2.5 rounded-xl bg-white border border-stone-200 text-xs text-stone-700"
                >
                  <option value="">Default Camera</option>
                  {videoInputs.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Cam ${d.deviceId.slice(0, 6)}`}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="pt-2.5 border-t border-stone-100 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-semibold text-stone-600 inline-flex items-center gap-1.5">
                  <Sparkles className="w-3 h-3 text-stone-400" />
                  Background &amp; Posture Vision
                </span>
                {vbStatus.loading && (
                  <span className="text-[10px] text-stone-400 inline-flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Initializing MediaPipe + MMPose...
                  </span>
                )}
                {!vbStatus.loading && vbStatus.engine !== "IDLE" && (
                  <span className="text-[10.5px] font-mono tabular-nums text-emerald-700">
                    {vbStatus.compositor === "WebGL2" ? "WebGL2" : "Canvas2D"}
                    {vbStatus.resolutionLabel ? ` · ${vbStatus.resolutionLabel}` : ""}
                    {vbStatus.fps && vbStatus.fps > 0 ? ` · ${vbStatus.fps}fps` : ""}
                  </span>
                )}
              </div>

              {isHostBannerEnforced ? (
                <div className="flex items-center gap-2.5 p-2 rounded-xl bg-stone-50 border border-stone-200/80">
                  {bannerSrc && (
                    <img
                      src={bannerSrc}
                      alt="Host room banner"
                      className="w-14 h-9 rounded-lg object-cover border border-stone-200 shrink-0"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-semibold text-stone-900 flex items-center gap-1">
                      <Lock className="w-3 h-3 text-amber-600 shrink-0" />
                      Host Room Banner enforced as background
                    </div>
                    <p className="text-[10.5px] text-stone-500 mt-0.5">
                      Automatically applied when camera is on. Turn camera off anytime to show your avatar.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onChangeUserBgMode("NONE")}
                    className={cn(
                      "h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border cursor-pointer transition-colors",
                      userBgMode === "NONE"
                        ? "bg-stone-900 text-white border-stone-900"
                        : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50",
                    )}
                  >
                    <Ban className="w-3 h-3" />
                    None
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeUserBgMode("BLUR")}
                    className={cn(
                      "h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border cursor-pointer transition-colors",
                      userBgMode === "BLUR"
                        ? "bg-stone-900 text-white border-stone-900"
                        : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50",
                    )}
                  >
                    <Sparkles className="w-3 h-3" />
                    Blur
                  </button>
                  <button
                    type="button"
                    onClick={onTriggerBgUpload}
                    className={cn(
                      "h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border cursor-pointer transition-colors",
                      userBgMode === "IMAGE"
                        ? "bg-stone-900 text-white border-stone-900"
                        : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50",
                    )}
                  >
                    <Upload className="w-3 h-3" />
                    {customBgUrl ? "Change Image" : "Upload Image"}
                  </button>
                  {customBgUrl && (
                    <div className="inline-flex items-center gap-1.5 pl-1">
                      <img
                        src={customBgUrl}
                        alt="Custom background"
                        className="w-8 h-6 rounded object-cover border border-stone-200"
                      />
                      <button
                        type="button"
                        onClick={onClearCustomBg}
                        className="text-[10.5px] font-medium text-stone-500 hover:text-rose-600 cursor-pointer"
                        title="Remove custom image"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-1 space-y-1.5">
                {effectiveBgMode !== "NONE" && (
                  <label className="flex items-center gap-2 text-[11px] text-stone-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={preserveHeldItems}
                      onChange={(e) => onChangePreserveHeldItems(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-stone-300 accent-stone-900 cursor-pointer"
                    />
                    <span>Keep held items visible (anchored by hand pose)</span>
                  </label>
                )}

                <label className="flex items-center gap-2 text-[11px] text-stone-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={enablePostureDetection}
                    onChange={(e) => onChangeEnablePostureDetection(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-stone-300 accent-stone-900 cursor-pointer"
                  />
                  <span>Detect sitting posture (MMPose)</span>
                </label>

                {enablePostureDetection && (
                  <div className="pl-5 flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-[10.5px] text-stone-500 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showSkeletonGuide}
                        onChange={(e) => onChangeShowSkeletonGuide(e.target.checked)}
                        className="h-3 w-3 rounded border-stone-300 accent-stone-900 cursor-pointer"
                      />
                      <span>Show local alignment guide</span>
                    </label>
                    {vbStatus.posture.status !== "IDLE" && (
                      <span
                        className={cn(
                          "text-[10.5px] font-medium tabular-nums",
                          vbStatus.posture.status === "BALANCED"
                            ? "text-emerald-700"
                            : "text-amber-700",
                        )}
                        title={vbStatus.posture.hint}
                      >
                        {vbStatus.posture.label} · {vbStatus.posture.shoulderTiltDeg}°
                      </span>
                    )}
                  </div>
                )}

                <div className="pt-1 flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-medium text-stone-500">
                    Render Quality (Target 30 FPS)
                  </span>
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
          </div>
        </div>

        {/* Right: Verified Room Summary & Enter Call CTA */}
        <div className="lg:col-span-5 bg-white border border-stone-200/80 rounded-2xl overflow-hidden shadow-2xs">
          {bannerSrc ? (
            <div className="meeting-video-stage relative h-36">
              <img
                src={bannerSrc}
                alt={activeMeeting.title}
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-3.5">
                <h3 className="text-sm font-bold text-white leading-snug">
                  {activeMeeting.title}
                </h3>
                {activeMeeting.subtitle && (
                  <p className="text-xs text-stone-200 mt-0.5 line-clamp-2">
                    {activeMeeting.subtitle}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="p-4 bg-stone-50 border-b border-stone-200/80">
              <h3 className="text-sm font-bold text-stone-900">{activeMeeting.title}</h3>
              {activeMeeting.subtitle && (
                <p className="text-xs text-stone-500 mt-0.5">{activeMeeting.subtitle}</p>
              )}
            </div>
          )}

          <div className="p-4 space-y-3.5">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-stone-50 border border-stone-100">
                <div className="text-[10.5px] text-stone-400">Verified Role</div>
                <div className="font-bold text-stone-900 mt-0.5">
                  {myLiveRole === "CO_HOST"
                    ? "Co-Host"
                    : myLiveRole === "HOST"
                      ? "Host"
                      : "Participant"}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-stone-50 border border-stone-100">
                <div className="text-[10.5px] text-stone-400">Entry Gate</div>
                <div className="font-medium text-stone-800 mt-0.5">
                  {preview.lobby_enabled ? "Gate 2: Approval" : "Direct Entry"}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-stone-50 border border-stone-100">
                <div className="text-[10.5px] text-stone-400">Host</div>
                <div className="font-medium text-stone-800 truncate mt-0.5">
                  {preview.host_name}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-stone-50 border border-stone-100">
                <div className="text-[10.5px] text-stone-400">Audio Processing</div>
                <div className="font-medium text-stone-800 mt-0.5">
                  {noiseSuppression ? "Noise Filter Active" : "Standard Mic"}
                </div>
              </div>
            </div>

            {preview.lobby_enabled && myLiveRole === "PARTICIPANT" && (
              <p className="text-[11px] text-stone-500 bg-stone-50 border border-stone-200/70 rounded-xl px-3 py-2">
                Host waiting lobby is enabled. You will be admitted once the Host or Co-Host approves.
              </p>
            )}

            <div className="space-y-2 pt-1">
              <Button
                type="button"
                variant="primary"
                size="md"
                fullWidth
                disabled={!isSocketConnected}
                onClick={onEnterMeeting}
              >
                {myLiveRole === "HOST"
                  ? "Enter Meeting as Host"
                  : myLiveRole === "CO_HOST"
                    ? "Enter Meeting as Co-Host"
                    : preview.lobby_enabled
                      ? "Request to Enter Room"
                      : "Join Meeting Room"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                fullWidth
                onClick={onCancelLobby}
              >
                Cancel &amp; Close Lobby
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
