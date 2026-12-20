import { create } from "zustand";
import type { PresenceStatus } from "@/features/workspace/components/team/teamTypes";

export interface PresenceEntry {
  status: PresenceStatus;
  roomCode?: string;
}

interface RealtimeState {
  presenceMap: Record<string, PresenceEntry>;
  productionUpdatedSeq: number;
  lastProductionProjectId: string | null;
  setPresenceSnapshot: (snap: Record<string, PresenceEntry>) => void;
  applyPresenceBatch: (batch: Record<string, PresenceEntry>) => void;
  bumpProductionUpdate: (projectId?: string | null) => void;
}

export const useRealtimeStore = create<RealtimeState>((set) => ({
  presenceMap: {},
  productionUpdatedSeq: 0,
  lastProductionProjectId: null,
  setPresenceSnapshot: (snap) => set({ presenceMap: snap }),
  applyPresenceBatch: (batch) =>
    set((state) => ({
      presenceMap: { ...state.presenceMap, ...batch },
    })),
  bumpProductionUpdate: (projectId) =>
    set((state) => ({
      productionUpdatedSeq: state.productionUpdatedSeq + 1,
      lastProductionProjectId: projectId ?? state.lastProductionProjectId,
    })),
}));

let pendingPresenceBatch: Record<string, PresenceEntry> = {};
let presenceFlushTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Coalesces rapid incoming presence updates into a single store commit per 60ms window.
 */
export function enqueueRealtimePresenceUpdate(
  username: string,
  entry: PresenceEntry,
): void {
  if (!username) return;
  pendingPresenceBatch[username] = entry;
  if (presenceFlushTimer !== null) return;

  presenceFlushTimer = setTimeout(() => {
    const batch = pendingPresenceBatch;
    pendingPresenceBatch = {};
    presenceFlushTimer = null;
    useRealtimeStore.getState().applyPresenceBatch(batch);
  }, 60);
}

export function clearPendingRealtimePresence(): void {
  if (presenceFlushTimer !== null) {
    clearTimeout(presenceFlushTimer);
    presenceFlushTimer = null;
  }
  pendingPresenceBatch = {};
}
