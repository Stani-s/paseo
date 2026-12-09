import { useSessionStore } from "@/stores/session-store";
import { useReadAloudSessionStore } from "@/stores/read-aloud-session-store";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type {
  GestureResponderEvent,
  LayoutChangeEvent,
  PointerEvent as RNPointerEvent,
} from "react-native";
import { Text, View } from "react-native";
import { Pause, Play, RotateCcw, SkipBack, SkipForward, X } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { foregroundIconColorMapping, mutedIconColorMapping } from "@/components/ui/icon-color";
import { PressHighlight } from "@/components/ui/press-highlight";

const SKIP_SECONDS = 15;
const hiddenAudioStyle = { display: "none" } as const;

const ThemedX = withUnistyles(X);
const ThemedSkipBack = withUnistyles(SkipBack);
const ThemedSkipForward = withUnistyles(SkipForward);
const ThemedRotateCcw = withUnistyles(RotateCcw);
const ThemedPause = withUnistyles(Pause);
const ThemedPlay = withUnistyles(Play);

const styles = StyleSheet.create((theme) => ({
  root: {
    position: "fixed" as unknown as "absolute",
    bottom: theme.spacing[6],
    right: theme.spacing[6],
    width: 360,
    maxWidth: "92vw" as unknown as number,
    borderRadius: theme.borderRadius.lg,
    backgroundColor: theme.colors.surface2,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    padding: theme.spacing[3],
    gap: theme.spacing[2],
    zIndex: 10_000,
    ...theme.shadow.md,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  title: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.semibold,
    flex: 1,
  },
  message: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.xs,
  },
  meta: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.xs,
    fontVariant: ["tabular-nums"],
  },
  progressHit: {
    height: 16,
    justifyContent: "center",
  },
  progressTrack: {
    height: 4,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.surface3,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: theme.colors.primary,
  },
  time: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.xs,
    fontVariant: ["tabular-nums"],
    minWidth: 88,
    textAlign: "right",
  },
}));

function formatClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const remainder = Math.floor(safe % 60);
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function phaseLabel(phase: string): string {
  switch (phase) {
    case "started":
      return "Read aloud";
    case "loading_worker":
      return "Loading Chatterbox";
    case "worker_ready":
      return "Model ready";
    case "synthesizing":
      return "Synthesizing";
    case "playing":
      return "Playing";
    case "complete":
      return "Done";
    case "cancelled":
      return "Cancelled";
    default:
      return "Read aloud";
  }
}

export function ReadAloudDock() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const confirmRef = useRef<((chunkIds: string[]) => Promise<void>) | null>(null);
  const trackWidthRef = useRef(1);
  const scrubbingRef = useRef(false);
  const tailHoldRef = useRef(false);
  const confirmedGroupsRef = useRef(new Set<string>());

  const visible = useReadAloudSessionStore((state) => state.visible);
  const serverId = useReadAloudSessionStore((state) => state.serverId);
  const phase = useReadAloudSessionStore((state) => state.phase);
  const message = useReadAloudSessionStore((state) => state.message);
  const elapsedMs = useReadAloudSessionStore((state) => state.elapsedMs);
  const segmentIndex = useReadAloudSessionStore((state) => state.segmentIndex);
  const segmentTotal = useReadAloudSessionStore((state) => state.segmentTotal);
  const gpuAllocatedMb = useReadAloudSessionStore((state) => state.gpuAllocatedMb);
  const segmentQueue = useReadAloudSessionStore((state) => state.segmentQueue);
  const timelineWavUrl = useReadAloudSessionStore((state) => state.timelineWavUrl);
  const currentTimeSec = useReadAloudSessionStore((state) => state.currentTimeSec);
  const durationSec = useReadAloudSessionStore((state) => state.durationSec);
  const isPlaying = useReadAloudSessionStore((state) => state.isPlaying);
  const setPlaybackState = useReadAloudSessionStore((state) => state.setPlaybackState);
  const dismiss = useReadAloudSessionStore((state) => state.dismiss);

  const client = useSessionStore((state) =>
    serverId ? (state.sessions[serverId]?.client ?? null) : null,
  );

  const confirmChunks = useCallback(
    async (chunkIds: string[]) => {
      if (!client) {
        return;
      }
      await Promise.all(
        chunkIds.map((chunkId) =>
          client.audioPlayed(chunkId).catch((error: unknown) => {
            console.warn("[ReadAloudDock] Failed to confirm chunk:", error);
          }),
        ),
      );
    },
    [client],
  );

  useEffect(() => {
    confirmRef.current = confirmChunks;
  }, [confirmChunks]);

  useEffect(() => {
    confirmedGroupsRef.current.clear();
    tailHoldRef.current = false;
  }, [serverId]);

  useEffect(() => {
    if (!client) {
      return;
    }
    for (const segment of segmentQueue) {
      if (confirmedGroupsRef.current.has(segment.groupId)) {
        continue;
      }
      confirmedGroupsRef.current.add(segment.groupId);
      void confirmChunks(segment.chunkIds);
    }
  }, [client, confirmChunks, segmentQueue]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !timelineWavUrl || audio.dataset.timeline === timelineWavUrl) {
      return;
    }
    const resumeAt = tailHoldRef.current
      ? Number(audio.dataset.duration || audio.currentTime || 0)
      : audio.currentTime || useReadAloudSessionStore.getState().currentTimeSec;
    const shouldPlay = useReadAloudSessionStore.getState().isPlaying || tailHoldRef.current;
    audio.dataset.timeline = timelineWavUrl;
    const onLoaded = () => {
      const duration = Number.isFinite(audio.duration) ? audio.duration : resumeAt;
      const maxTime = Math.max(0, duration - 0.05);
      audio.currentTime = Math.min(Math.max(0, resumeAt), maxTime);
      audio.dataset.duration = String(duration);
      setPlaybackState({ currentTimeSec: audio.currentTime, durationSec: duration });
      tailHoldRef.current = false;
      if (shouldPlay) {
        void audio.play().catch((error: unknown) => {
          console.warn("[ReadAloudDock] Autoplay failed:", error);
        });
        setPlaybackState({ isPlaying: true });
      }
    };
    audio.addEventListener("loadedmetadata", onLoaded, { once: true });
    audio.src = timelineWavUrl;
  }, [setPlaybackState, timelineWavUrl]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !audio.src) {
      return;
    }
    if (isPlaying && audio.paused) {
      if (tailHoldRef.current) {
        return;
      }
      void audio.play().catch((error: unknown) => {
        console.warn("[ReadAloudDock] Autoplay failed:", error);
      });
      return;
    }
    if (!isPlaying && !audio.paused) {
      audio.pause();
    }
  }, [isPlaying]);

  const synthesizedPercent = useMemo(() => {
    if (!segmentTotal || segmentIndex == null) {
      return null;
    }
    return Math.min(100, Math.round(((segmentIndex + 1) / segmentTotal) * 100));
  }, [segmentIndex, segmentTotal]);

  const playbackPercent = useMemo(() => {
    if (durationSec <= 0) {
      return 0;
    }
    return Math.min(100, (currentTimeSec / durationSec) * 100);
  }, [currentTimeSec, durationSec]);

  const handleTimeUpdate = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    setPlaybackState({ currentTimeSec: audio.currentTime });
  }, [setPlaybackState]);

  const handleLoadedMetadata = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    setPlaybackState({ durationSec: Math.max(durationSec, audio.duration || 0) });
  }, [durationSec, setPlaybackState]);

  const moreAudioPending = useCallback(() => {
    const state = useReadAloudSessionStore.getState();
    if (
      state.phase === "started" ||
      state.phase === "loading_worker" ||
      state.phase === "worker_ready" ||
      state.phase === "synthesizing"
    ) {
      return true;
    }
    return state.segmentTotal != null && state.segmentQueue.length < state.segmentTotal;
  }, []);

  const handleEnded = useCallback(() => {
    if (moreAudioPending()) {
      tailHoldRef.current = true;
      setPlaybackState({ isPlaying: true });
      return;
    }
    const audio = audioRef.current;
    setPlaybackState({
      isPlaying: false,
      currentTimeSec: audio && Number.isFinite(audio.duration) ? audio.duration : durationSec,
    });
  }, [durationSec, moreAudioPending, setPlaybackState]);

  const seekTo = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      const limit = audio && Number.isFinite(audio.duration) ? audio.duration : durationSec;
      const next = Math.min(Math.max(0, seconds), Math.max(0, limit));
      if (audio) {
        audio.currentTime = next;
      }
      setPlaybackState({ currentTimeSec: next });
    },
    [durationSec, setPlaybackState],
  );

  const seekFromLocation = useCallback(
    (locationX: number) => {
      const width = trackWidthRef.current;
      if (width <= 0 || durationSec <= 0) {
        return;
      }
      const ratio = Math.min(1, Math.max(0, locationX / width));
      seekTo(ratio * durationSec);
    },
    [durationSec, seekTo],
  );

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) {
      setPlaybackState({ isPlaying: !isPlaying });
      return;
    }
    if (audio.paused) {
      void audio.play();
      setPlaybackState({ isPlaying: true });
      return;
    }
    audio.pause();
    setPlaybackState({ isPlaying: false });
  }, [isPlaying, setPlaybackState]);

  const skipBack = useCallback(() => {
    const audio = audioRef.current;
    seekTo((audio?.currentTime ?? currentTimeSec) - SKIP_SECONDS);
  }, [currentTimeSec, seekTo]);

  const skipForward = useCallback(() => {
    const audio = audioRef.current;
    seekTo((audio?.currentTime ?? currentTimeSec) + SKIP_SECONDS);
  }, [currentTimeSec, seekTo]);

  const restart = useCallback(() => {
    seekTo(0);
    setPlaybackState({ isPlaying: true });
    void audioRef.current?.play();
  }, [seekTo, setPlaybackState]);

  const handleTrackLayout = useCallback((event: LayoutChangeEvent) => {
    trackWidthRef.current = event.nativeEvent.layout.width;
  }, []);

  const pointerX = useCallback((event: RNPointerEvent) => event.nativeEvent.offsetX, []);

  const handleSeekPress = useCallback(
    (event: GestureResponderEvent) => {
      seekFromLocation(event.nativeEvent.locationX);
    },
    [seekFromLocation],
  );

  const handleScrubStart = useCallback(
    (event: RNPointerEvent) => {
      scrubbingRef.current = true;
      seekFromLocation(pointerX(event));
    },
    [pointerX, seekFromLocation],
  );

  const handleScrubMove = useCallback(
    (event: RNPointerEvent) => {
      if (!scrubbingRef.current) {
        return;
      }
      seekFromLocation(pointerX(event));
    },
    [pointerX, seekFromLocation],
  );

  const handleScrubEnd = useCallback(() => {
    scrubbingRef.current = false;
  }, []);

  if (!visible) {
    return null;
  }

  return (
    <View style={styles.root} testID="read-aloud-dock">
      <View style={styles.row}>
        <Text style={styles.title}>{phaseLabel(phase)}</Text>
        <Button
          variant="ghost"
          size="sm"
          accessibilityLabel="Dismiss read aloud panel"
          onPress={dismiss}
        >
          <ThemedX size={16} uniProps={mutedIconColorMapping} />
        </Button>
      </View>

      {message ? <Text style={styles.message}>{message}</Text> : null}

      <Text style={styles.meta}>
        {Math.round(elapsedMs / 1000)}s elapsed
        {synthesizedPercent != null
          ? ` · segment ${segmentIndex! + 1}/${segmentTotal} (${synthesizedPercent}%)`
          : ""}
        {gpuAllocatedMb != null ? ` · GPU ${gpuAllocatedMb} MB` : ""}
      </Text>

      {durationSec > 0 ? (
        <PressHighlight
          style={styles.progressHit}
          accessibilityRole="adjustable"
          accessibilityLabel="Seek read aloud"
          onLayout={handleTrackLayout}
          onPress={handleSeekPress}
          onPointerDown={handleScrubStart}
          onPointerMove={handleScrubMove}
          onPointerUp={handleScrubEnd}
          onPointerCancel={handleScrubEnd}
        >
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${playbackPercent}%` }]} />
          </View>
        </PressHighlight>
      ) : (
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${synthesizedPercent ?? 8}%` }]} />
        </View>
      )}

      <View style={styles.row}>
        <Button variant="ghost" size="sm" accessibilityLabel="Skip back 15 seconds" onPress={skipBack}>
          <ThemedSkipBack size={18} uniProps={foregroundIconColorMapping} />
        </Button>
        <Button variant="ghost" size="sm" accessibilityLabel="Restart" onPress={restart}>
          <ThemedRotateCcw size={18} uniProps={foregroundIconColorMapping} />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          accessibilityLabel="Skip forward 15 seconds"
          onPress={skipForward}
        >
          <ThemedSkipForward size={18} uniProps={foregroundIconColorMapping} />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          accessibilityLabel={isPlaying ? "Pause" : "Play"}
          onPress={togglePlay}
        >
          {isPlaying ? (
            <ThemedPause size={18} uniProps={foregroundIconColorMapping} />
          ) : (
            <ThemedPlay size={18} uniProps={foregroundIconColorMapping} />
          )}
        </Button>
        <Text style={styles.time}>
          {formatClock(currentTimeSec)} / {formatClock(durationSec)}
        </Text>
      </View>

      {/* Web-only audio element for seekable playback */}
      {typeof document !== "undefined" ? (
        <audio
          ref={audioRef}
          style={hiddenAudioStyle}
          onTimeUpdate={handleTimeUpdate}
          onLoadedMetadata={handleLoadedMetadata}
          onEnded={handleEnded}
        />
      ) : null}
    </View>
  );
}
