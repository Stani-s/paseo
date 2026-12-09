import { useSessionStore } from "@/stores/session-store";
import {
  readAloudElapsedBeforeActiveSegment,
  useReadAloudSessionStore,
} from "@/stores/read-aloud-session-store";
import { useReadAloudPreferencesStore } from "@/stores/read-aloud-preferences-store";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type {
  GestureResponderEvent,
  LayoutChangeEvent,
  PointerEvent as RNPointerEvent,
} from "react-native";
import { Text, View } from "react-native";
import { Pause, Play, RotateCcw, SkipBack, SkipForward, Volume2, X } from "lucide-react-native";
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
const ThemedVolume = withUnistyles(Volume2);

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
  volumeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  volumeSlider: {
    flex: 1,
    height: 24,
    accentColor: theme.colors.primary,
  } as unknown as Record<string, unknown>,
  volumeValue: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.xs,
    fontVariant: ["tabular-nums"],
    minWidth: 36,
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

function stopAudioElement(audio: HTMLAudioElement | null): void {
  if (!audio) {
    return;
  }
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  delete audio.dataset.segment;
}

export function ReadAloudDock() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackWidthRef = useRef(1);
  const scrubbingRef = useRef(false);
  const confirmedGroupsRef = useRef(new Set<string>());
  const waitingForNextRef = useRef(false);

  const visible = useReadAloudSessionStore((state) => state.visible);
  const serverId = useReadAloudSessionStore((state) => state.serverId);
  const phase = useReadAloudSessionStore((state) => state.phase);
  const message = useReadAloudSessionStore((state) => state.message);
  const elapsedMs = useReadAloudSessionStore((state) => state.elapsedMs);
  const segmentIndex = useReadAloudSessionStore((state) => state.segmentIndex);
  const segmentTotal = useReadAloudSessionStore((state) => state.segmentTotal);
  const gpuAllocatedMb = useReadAloudSessionStore((state) => state.gpuAllocatedMb);
  const segmentQueue = useReadAloudSessionStore((state) => state.segmentQueue);
  const activeSegmentIndex = useReadAloudSessionStore((state) => state.activeSegmentIndex);
  const currentTimeSec = useReadAloudSessionStore((state) => state.currentTimeSec);
  const durationSec = useReadAloudSessionStore((state) => state.durationSec);
  const isPlaying = useReadAloudSessionStore((state) => state.isPlaying);
  const setPlaybackState = useReadAloudSessionStore((state) => state.setPlaybackState);
  const advanceAfterSegmentEnded = useReadAloudSessionStore(
    (state) => state.advanceAfterSegmentEnded,
  );
  const dismiss = useReadAloudSessionStore((state) => state.dismiss);
  const volume = useReadAloudPreferencesStore((state) => state.playbackVolume);
  const setPlaybackVolume = useReadAloudPreferencesStore((state) => state.setPlaybackVolume);

  const client = useSessionStore((state) =>
    serverId ? (state.sessions[serverId]?.client ?? null) : null,
  );

  const activeSegment = segmentQueue[activeSegmentIndex] ?? null;
  const activeWavUrl = activeSegment?.wavUrl ?? null;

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
    confirmedGroupsRef.current.clear();
    waitingForNextRef.current = false;
    stopAudioElement(audioRef.current);
  }, [serverId]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    audio.volume = Math.min(1, Math.max(0, volume));
  }, [volume]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !activeWavUrl) {
      return;
    }
    if (audio.dataset.segment === activeWavUrl) {
      return;
    }

    waitingForNextRef.current = false;
    stopAudioElement(audio);
    audio.dataset.segment = activeWavUrl;
    audio.volume = Math.min(1, Math.max(0, volume));

    const onLoaded = () => {
      const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
      audio.currentTime = 0;
      const base = readAloudElapsedBeforeActiveSegment();
      setPlaybackState({
        currentTimeSec: base,
        durationSec: Math.max(durationSec, base + duration),
      });
      if (useReadAloudSessionStore.getState().isPlaying) {
        void audio.play().catch((error: unknown) => {
          console.warn("[ReadAloudDock] Autoplay failed:", error);
        });
      }
    };

    audio.addEventListener("loadedmetadata", onLoaded, { once: true });
    audio.src = activeWavUrl;
  }, [activeWavUrl, durationSec, setPlaybackState, volume]);

  useEffect(() => {
    if (!waitingForNextRef.current) {
      return;
    }
    if (!activeSegment || activeSegmentIndex < 0) {
      return;
    }
    if (activeSegmentIndex >= segmentQueue.length) {
      return;
    }
    waitingForNextRef.current = false;
    setPlaybackState({ isPlaying: true });
  }, [activeSegment, activeSegmentIndex, segmentQueue.length, setPlaybackState]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !audio.src) {
      return;
    }
    if (isPlaying && audio.paused && !waitingForNextRef.current) {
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
    setPlaybackState({
      currentTimeSec: readAloudElapsedBeforeActiveSegment() + audio.currentTime,
    });
  }, [setPlaybackState]);

  const handleLoadedMetadata = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(audio.duration)) {
      return;
    }
    const base = readAloudElapsedBeforeActiveSegment();
    setPlaybackState({
      durationSec: Math.max(useReadAloudSessionStore.getState().durationSec, base + audio.duration),
    });
  }, [setPlaybackState]);

  const handleEnded = useCallback(() => {
    const state = useReadAloudSessionStore.getState();
    const finished = state.segmentQueue[state.activeSegmentIndex];
    if (finished && !confirmedGroupsRef.current.has(finished.groupId)) {
      confirmedGroupsRef.current.add(finished.groupId);
      void confirmChunks(finished.chunkIds);
    }

    const next = advanceAfterSegmentEnded();
    if (next) {
      return;
    }

    const after = useReadAloudSessionStore.getState();
    if (after.isPlaying && after.activeSegmentIndex >= after.segmentQueue.length) {
      waitingForNextRef.current = true;
      stopAudioElement(audioRef.current);
      return;
    }

    stopAudioElement(audioRef.current);
  }, [advanceAfterSegmentEnded, confirmChunks]);

  const seekTo = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      const state = useReadAloudSessionStore.getState();
      const limit = state.durationSec;
      const next = Math.min(Math.max(0, seconds), Math.max(0, limit));
      let remaining = next;
      let targetIndex = 0;
      for (let index = 0; index < state.segmentQueue.length; index += 1) {
        const segment = state.segmentQueue[index]!;
        if (remaining <= segment.durationSec || index === state.segmentQueue.length - 1) {
          targetIndex = index;
          break;
        }
        remaining -= segment.durationSec;
        targetIndex = index + 1;
      }
      const target = state.segmentQueue[targetIndex];
      if (!target) {
        setPlaybackState({ currentTimeSec: next });
        return;
      }
      if (targetIndex !== state.activeSegmentIndex) {
        setPlaybackState({ activeSegmentIndex: targetIndex, currentTimeSec: next });
        // Segment effect loads the new URL; seek after metadata via dataset.
        const pendingSeek = Math.min(Math.max(0, remaining), target.durationSec);
        queueMicrotask(() => {
          const element = audioRef.current;
          if (!element) {
            return;
          }
          const applySeek = () => {
            element.currentTime = pendingSeek;
            setPlaybackState({
              currentTimeSec: readAloudElapsedBeforeActiveSegment() + element.currentTime,
            });
          };
          if (element.dataset.segment === target.wavUrl && Number.isFinite(element.duration)) {
            applySeek();
            return;
          }
          element.addEventListener("loadedmetadata", applySeek, { once: true });
        });
        return;
      }
      if (audio) {
        audio.currentTime = Math.min(Math.max(0, remaining), target.durationSec);
      }
      setPlaybackState({ currentTimeSec: next });
    },
    [setPlaybackState],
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
    if (!audio || !audio.src) {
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
    seekTo(currentTimeSec - SKIP_SECONDS);
  }, [currentTimeSec, seekTo]);

  const skipForward = useCallback(() => {
    seekTo(currentTimeSec + SKIP_SECONDS);
  }, [currentTimeSec, seekTo]);

  const restart = useCallback(() => {
    seekTo(0);
    setPlaybackState({ isPlaying: true });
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

  const handleVolumeChange = useCallback(
    (event: { target: EventTarget | null }) => {
      const target = event.target as HTMLInputElement | null;
      if (!target) {
        return;
      }
      const next = Number(target.value);
      if (!Number.isFinite(next)) {
        return;
      }
      setPlaybackVolume(Math.min(1, Math.max(0, next)));
    },
    [setPlaybackVolume],
  );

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
        <Button
          variant="ghost"
          size="sm"
          accessibilityLabel="Skip back 15 seconds"
          onPress={skipBack}
        >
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

      <View style={styles.volumeRow}>
        <ThemedVolume size={16} uniProps={mutedIconColorMapping} />
        {typeof document !== "undefined" ? (
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            aria-label="Read aloud volume"
            onChange={handleVolumeChange}
            style={styles.volumeSlider as unknown as Record<string, string | number>}
          />
        ) : null}
        <Text style={styles.volumeValue}>{Math.round(volume * 100)}%</Text>
      </View>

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
