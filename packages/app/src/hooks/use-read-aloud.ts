import { useCallback, useEffect, useState } from "react";
import { useSessionStore } from "@/stores/session-store";
import { useReadAloudPreferencesStore } from "@/stores/read-aloud-preferences-store";
import { useReadAloudSessionStore } from "@/stores/read-aloud-session-store";
import { resolveVoiceUnavailableMessage } from "@/utils/server-info-capabilities";

export function useReadAloud(serverId: string) {
  const client = useSessionStore((state) => state.sessions[serverId]?.client ?? null);
  const serverInfo = useSessionStore((state) => state.sessions[serverId]?.serverInfo);
  const unavailable = resolveVoiceUnavailableMessage({ serverInfo, mode: "readAloud" });
  const [pending, setPending] = useState(false);
  const beginSession = useReadAloudSessionStore((state) => state.beginSession);
  const endSession = useReadAloudSessionStore((state) => state.endSession);
  const applyProgress = useReadAloudSessionStore((state) => state.applyProgress);
  const chatterboxDevice = useReadAloudPreferencesStore((state) => state.chatterboxDevice);

  const available = Boolean(client) && !unavailable;

  useEffect(() => {
    if (!pending) {
      return;
    }
    const startedAt = Date.now();
    const timer = setInterval(() => {
      useReadAloudSessionStore.setState((state) =>
        state.serverId === serverId ? { elapsedMs: Date.now() - startedAt } : state,
      );
    }, 500);
    return () => clearInterval(timer);
  }, [pending, serverId]);

  useEffect(() => {
    if (!client) {
      return;
    }
    const unsubscribe = client.on("speech.read_aloud.progress", (message) => {
      if (message.type !== "speech.read_aloud.progress") {
        return;
      }
      applyProgress(message.payload);
    });
    return unsubscribe;
  }, [applyProgress, client]);

  const readText = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || !client || unavailable) {
        return;
      }
      const requestId = globalThis.crypto.randomUUID();
      beginSession(serverId, requestId);
      setPending(true);
      try {
        await client.readAloud(trimmed, { requestId, device: chatterboxDevice });
      } finally {
        endSession();
        setPending(false);
      }
    },
    [beginSession, chatterboxDevice, client, endSession, serverId, unavailable],
  );

  const sessionPhase = useReadAloudSessionStore((state) =>
    state.serverId === serverId ? state.phase : "idle",
  );
  const sessionMessage = useReadAloudSessionStore((state) =>
    state.serverId === serverId ? state.message : null,
  );

  return { available, pending, unavailable, readText, sessionPhase, sessionMessage };
}