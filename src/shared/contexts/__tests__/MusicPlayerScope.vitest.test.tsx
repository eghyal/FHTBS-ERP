import React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isErpOrHrisMusicScope,
  isPublicMusicExcludedPath,
} from "@/features/workspace/components/music/musicTypes";
import { GlobalMusicMiniBar } from "@/features/workspace/components/music/GlobalMusicMiniBar";
import { MusicPlayerProvider } from "@/shared/contexts/MusicPlayerContext";

const mockAuthUser = { username: "hr_admin", role: "HR", name: "HR Admin" };
const mockShowToast = vi.fn();
const mockApiFetch = vi.fn();

vi.mock("@/shared/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: mockAuthUser,
    isAuthChecking: false,
  }),
}));

vi.mock("@/shared/contexts/ToastContext", () => ({
  useToast: () => ({
    showToast: mockShowToast,
  }),
}));

vi.mock("@/shared/contexts/MeetingSessionContext", () => ({
  useMeetingSession: () => ({
    socket: null,
    isConnected: false,
    activeSession: null,
    incomingCall: null,
    outgoingCall: null,
  }),
}));

vi.mock("@/utils/api", () => ({
  apiFetch: (...args: any[]) => mockApiFetch(...args),
}));

const NavHarness: React.FC = () => {
  const navigate = useNavigate();
  return (
    <div>
      <button type="button" onClick={() => navigate("/careers")}>
        go-careers
      </button>
      <button type="button" onClick={() => navigate("/")}>
        go-public
      </button>
      <button type="button" onClick={() => navigate("/hr")}>
        go-hr
      </button>
    </div>
  );
};

describe("Music Hub/Player ERP & HRIS scope", () => {
  const audioPlayMock = vi.fn().mockResolvedValue(undefined);
  const audioPauseMock = vi.fn();
  const originalAudio = globalThis.Audio;

  beforeEach(() => {
    vi.clearAllMocks();
    class MockAudio {
      preload = "auto";
      src = "";
      volume = 1;
      muted = false;
      currentTime = 0;
      duration = 120;
      paused = true;
      addEventListener = vi.fn();
      removeAttribute = vi.fn(() => {
        this.src = "";
      });
      play = () => {
        this.paused = false;
        return audioPlayMock();
      };
      pause = () => {
        this.paused = true;
        audioPauseMock();
      };
    }
    vi.stubGlobal("Audio", MockAudio);

    mockApiFetch.mockImplementation(async (url: string) => {
      if (url === "/api/music/rooms") {
        return {
          ok: true,
          status: 200,
          data: {
            success: true,
            rooms: [
              {
                id: "MROOM-LOUNGE",
                name: "Lounge",
                privacyMode: "PUBLIC",
                ownerUsername: "hr_admin",
                hostUsername: "hr_admin",
                hasPassword: false,
                autoplayEnabled: true,
                hasJoined: true,
                isDefaultLounge: true,
                isPersonalPrivate: false,
                currentTrack: null,
                isPlaying: false,
                listenerCount: 1,
                queueCount: 0,
              },
            ],
          },
        };
      }
      if (url === "/api/music/rooms/MROOM-LOUNGE/join") {
        return {
          ok: true,
          status: 200,
          data: {
            success: true,
            roomState: {
              id: "MROOM-LOUNGE",
              name: "Lounge",
              privacyMode: "PUBLIC",
              ownerUsername: "hr_admin",
              hostUsername: "hr_admin",
              hasPassword: false,
              autoplayEnabled: true,
              currentTrack: {
                id: "trk-1",
                trackSource: "DIRECT_AUDIO",
                externalId: "ext-1",
                title: "Office Chill",
                artist: "ERP Radio",
                durationSec: 180,
                streamUrl: "https://example.com/audio.mp3",
              },
              isPlaying: true,
              playbackPositionSec: 5,
              playbackUpdatedAtMs: Date.now(),
              queue: [],
              listeners: [],
              listenerCount: 1,
            },
          },
        };
      }
      if (url === "/api/music/playlists") {
        return { ok: true, status: 200, data: { success: true, playlists: [] } };
      }
      if (url === "/api/music/likes") {
        return { ok: true, status: 200, data: { success: true, tracks: [] } };
      }
      return { ok: true, status: 200, data: { success: true } };
    });
  });

  afterEach(() => {
    vi.stubGlobal("Audio", originalAudio);
  });

  it("excludes all public/auth routes and allows authenticated ERP & HRIS routes", () => {
    expect(isPublicMusicExcludedPath("/")).toBe(true);
    expect(isPublicMusicExcludedPath("/careers")).toBe(true);
    expect(isPublicMusicExcludedPath("/careers/pos-1")).toBe(true);
    expect(isPublicMusicExcludedPath("/shop")).toBe(true);
    expect(isPublicMusicExcludedPath("/shop/paving")).toBe(true);
    expect(isPublicMusicExcludedPath("/login")).toBe(true);
    expect(isPublicMusicExcludedPath("/hr-login")).toBe(true);
    expect(isPublicMusicExcludedPath("/track/INV-1")).toBe(true);

    expect(isPublicMusicExcludedPath("/erp")).toBe(false);
    expect(isPublicMusicExcludedPath("/hr")).toBe(false);
    expect(isPublicMusicExcludedPath("/hr/recruitment")).toBe(false);
    expect(isPublicMusicExcludedPath("/ess")).toBe(false);
    expect(isPublicMusicExcludedPath("/warehouse")).toBe(false);

    expect(isErpOrHrisMusicScope("/", "hr_admin", false)).toBe(false);
    expect(isErpOrHrisMusicScope("/careers", "hr_admin", false)).toBe(false);
    expect(isErpOrHrisMusicScope("/shop", "hr_admin", false)).toBe(false);
    expect(isErpOrHrisMusicScope("/erp", null, false)).toBe(false);
    expect(isErpOrHrisMusicScope("/erp", "hr_admin", true)).toBe(false);
    expect(isErpOrHrisMusicScope("/erp", "hr_admin", false)).toBe(true);
    expect(isErpOrHrisMusicScope("/hr", "hr_admin", false)).toBe(true);
    expect(isErpOrHrisMusicScope("/ess", "hr_admin", false)).toBe(true);
  });

  it("does not fetch, show mini-bar, or play audio when starting on a public route even if logged in", async () => {
    render(
      <MemoryRouter initialEntries={["/careers"]}>
        <MusicPlayerProvider>
          <GlobalMusicMiniBar />
        </MusicPlayerProvider>
      </MemoryRouter>,
    );

    await new Promise((r) => setTimeout(r, 40));
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(audioPlayMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Global music mini-bar" })).toBeNull();
  });

  it("plays and shows mini-bar in ERP & HRIS, and immediately hides and pauses when navigating to public", async () => {
    render(
      <MemoryRouter initialEntries={["/erp"]}>
        <MusicPlayerProvider>
          <NavHarness />
          <GlobalMusicMiniBar />
        </MusicPlayerProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Global music mini-bar" })).toBeTruthy();
    });
    expect(audioPlayMock).toHaveBeenCalled();

    const pauseCountBeforeLeave = audioPauseMock.mock.calls.length;
    await act(async () => {
      screen.getByText("go-public").click();
    });

    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Global music mini-bar" })).toBeNull();
    });
    expect(audioPauseMock.mock.calls.length).toBeGreaterThan(pauseCountBeforeLeave);

    await act(async () => {
      screen.getByText("go-hr").click();
    });

    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Global music mini-bar" })).toBeTruthy();
    });
  });
});
