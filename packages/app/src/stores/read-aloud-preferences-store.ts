import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export type ChatterboxInferenceDevice = "cuda" | "cpu";

interface ReadAloudPreferencesState {
  readAloudControlsEnabled: boolean;
  chatterboxDevice: ChatterboxInferenceDevice;
  playbackVolume: number;
  setReadAloudControlsEnabled: (enabled: boolean) => void;
  setChatterboxDevice: (device: ChatterboxInferenceDevice) => void;
  setPlaybackVolume: (volume: number) => void;
}

interface LegacyReadAloudPreferences {
  selectionToolbarEnabled?: boolean;
  turnFooterButtonEnabled?: boolean;
}

function clampVolume(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 1;
  }
  return Math.min(1, Math.max(0, value));
}

function migrateReadAloudPreferences(
  persisted: unknown,
): Pick<
  ReadAloudPreferencesState,
  "readAloudControlsEnabled" | "chatterboxDevice" | "playbackVolume"
> {
  if (!persisted || typeof persisted !== "object") {
    return { readAloudControlsEnabled: true, chatterboxDevice: "cuda", playbackVolume: 1 };
  }
  const legacy = persisted as LegacyReadAloudPreferences & Partial<ReadAloudPreferencesState>;
  const chatterboxDevice = legacy.chatterboxDevice === "cpu" ? "cpu" : "cuda";
  const playbackVolume = clampVolume(legacy.playbackVolume);
  if (typeof legacy.readAloudControlsEnabled === "boolean") {
    return {
      readAloudControlsEnabled: legacy.readAloudControlsEnabled,
      chatterboxDevice,
      playbackVolume,
    };
  }
  const selection = legacy.selectionToolbarEnabled !== false;
  const footer = legacy.turnFooterButtonEnabled !== false;
  return {
    readAloudControlsEnabled: selection || footer,
    chatterboxDevice,
    playbackVolume,
  };
}

export const useReadAloudPreferencesStore = create<ReadAloudPreferencesState>()(
  persist(
    (set) => ({
      readAloudControlsEnabled: true,
      chatterboxDevice: "cuda",
      playbackVolume: 1,
      setReadAloudControlsEnabled: (readAloudControlsEnabled) => set({ readAloudControlsEnabled }),
      setChatterboxDevice: (chatterboxDevice) => set({ chatterboxDevice }),
      setPlaybackVolume: (playbackVolume) => set({ playbackVolume: clampVolume(playbackVolume) }),
    }),
    {
      name: "@paseo:read-aloud-preferences",
      storage: createJSONStorage(() => AsyncStorage),
      version: 3,
      migrate: migrateReadAloudPreferences,
      partialize: (state) => ({
        readAloudControlsEnabled: state.readAloudControlsEnabled,
        chatterboxDevice: state.chatterboxDevice,
        playbackVolume: state.playbackVolume,
      }),
    },
  ),
);
