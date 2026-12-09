import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export type ChatterboxInferenceDevice = "cuda" | "cpu";

interface ReadAloudPreferencesState {
  readAloudControlsEnabled: boolean;
  chatterboxDevice: ChatterboxInferenceDevice;
  setReadAloudControlsEnabled: (enabled: boolean) => void;
  setChatterboxDevice: (device: ChatterboxInferenceDevice) => void;
}

interface LegacyReadAloudPreferences {
  selectionToolbarEnabled?: boolean;
  turnFooterButtonEnabled?: boolean;
}

function migrateReadAloudPreferences(
  persisted: unknown,
): Pick<ReadAloudPreferencesState, "readAloudControlsEnabled" | "chatterboxDevice"> {
  if (!persisted || typeof persisted !== "object") {
    return { readAloudControlsEnabled: true, chatterboxDevice: "cuda" };
  }
  const legacy = persisted as LegacyReadAloudPreferences & Partial<ReadAloudPreferencesState>;
  const chatterboxDevice = legacy.chatterboxDevice === "cpu" ? "cpu" : "cuda";
  if (typeof legacy.readAloudControlsEnabled === "boolean") {
    return { readAloudControlsEnabled: legacy.readAloudControlsEnabled, chatterboxDevice };
  }
  const selection = legacy.selectionToolbarEnabled !== false;
  const footer = legacy.turnFooterButtonEnabled !== false;
  return { readAloudControlsEnabled: selection || footer, chatterboxDevice };
}

export const useReadAloudPreferencesStore = create<ReadAloudPreferencesState>()(
  persist(
    (set) => ({
      readAloudControlsEnabled: true,
      chatterboxDevice: "cuda",
      setReadAloudControlsEnabled: (readAloudControlsEnabled) => set({ readAloudControlsEnabled }),
      setChatterboxDevice: (chatterboxDevice) => set({ chatterboxDevice }),
    }),
    {
      name: "@paseo:read-aloud-preferences",
      storage: createJSONStorage(() => AsyncStorage),
      version: 2,
      migrate: migrateReadAloudPreferences,
      partialize: (state) => ({
        readAloudControlsEnabled: state.readAloudControlsEnabled,
        chatterboxDevice: state.chatterboxDevice,
      }),
    },
  ),
);