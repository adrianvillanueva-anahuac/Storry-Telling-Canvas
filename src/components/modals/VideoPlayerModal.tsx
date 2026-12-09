import React, { useEffect, useRef, useState } from 'react';
import { CommentPin, VideoRef, VideoSnapshot } from '../../types/workflow';
import {
  Camera,
  Link2,
  MapPin,
  Play,
  Repeat,
  SlidersHorizontal,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { useLanguage } from '../../hooks/useLanguage';
import {
  NodeLayerKey,
  formatSnapshotRange,
  formatVideoTimestamp,
  getLinkedPinForSnapshot,
  getVideoRefKey,
  hasSnapshotRange,
  isSnapshotLoopEnabled,
} from '../../utils/videoPinLinks';

interface VideoPlayerModalProps {
  videoRef: VideoRef;
  videoTitle: string;
  columnName: NodeLayerKey;
  layerPins: CommentPin[];
  isReadOnly?: boolean;
  initialSeekTime?: number | null;
  onClose: () => void;
  onUpdateSnapshots: (snapshots: VideoSnapshot[]) => void;
  onLinkSnapshotPin: (snapshotId: string, pinId: string | null) => void;
}

const LAYER_ACCENT: Record<
  NodeLayerKey,
  { badge: string; pinDot: string; ring: string; trackFill: string; handleBorder: string }
> = {
  enfoque: {
    badge:
      'bg-blue-600/12 text-blue-800 border-blue-600/30 dark:bg-blue-600/20 dark:text-blue-300 dark:border-blue-500/35',
    pinDot: 'bg-blue-600 text-white',
    ring: 'border-blue-600/35 dark:border-blue-500/40',
    trackFill: 'bg-blue-500/80',
    handleBorder: 'border-blue-500',
  },
  accion: {
    badge:
      'bg-orange-600/12 text-orange-800 border-orange-600/30 dark:bg-orange-600/20 dark:text-orange-300 dark:border-orange-500/35',
    pinDot: 'bg-orange-500 text-white',
    ring: 'border-orange-600/35 dark:border-orange-500/40',
    trackFill: 'bg-orange-500/80',
    handleBorder: 'border-orange-500',
  },
  descripcion: {
    badge:
      'bg-emerald-600/12 text-emerald-800 border-emerald-600/30 dark:bg-emerald-600/20 dark:text-emerald-300 dark:border-emerald-500/35',
    pinDot: 'bg-emerald-600 text-white',
    ring: 'border-emerald-600/35 dark:border-emerald-500/40',
    trackFill: 'bg-emerald-500/80',
    handleBorder: 'border-emerald-500',
  },
};

const MIN_RANGE_GAP = 0.5;

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  videoRef,
  videoTitle,
  columnName,
  layerPins,
  isReadOnly = false,
  initialSeekTime = null,
  onClose,
  onUpdateSnapshots,
  onLinkSnapshotPin,
}) => {
  const { t, tColumn } = useLanguage();
  const [snapshots, setSnapshots] = useState<VideoSnapshot[]>(videoRef.snapshots || []);
  const [isPausedOrEnded, setIsPausedOrEnded] = useState(false);
  const [playerReady, setPlayerReady] = useState(false);
  const [duration, setDuration] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState<number>(
    typeof initialSeekTime === 'number' && Number.isFinite(initialSeekTime) && initialSeekTime > 0
      ? initialSeekTime
      : 0
  );

  // Selected mark whose start/end range is shown on the visual video slider
  const [activeSnapshotId, setActiveSnapshotId] = useState<string | null>(() => {
    if (typeof initialSeekTime === 'number' && Number.isFinite(initialSeekTime)) {
      const initialList = videoRef.snapshots || [];
      const matched = initialList.find((s) => Math.abs(s.time - initialSeekTime) < 0.6);
      return matched ? matched.id : null;
    }
    return null;
  });

  // Read-only local loop overrides so Viewers can still toggle loop while previewing
  const [localLoopOverrides, setLocalLoopOverrides] = useState<Record<string, boolean>>({});

  // Visual range slider drag state
  const [dragMode, setDragMode] = useState<'start' | 'end' | 'move' | null>(null);
  const timelineTrackRef = useRef<HTMLDivElement>(null);
  const dragOriginRef = useRef<{
    clientX: number;
    initStart: number;
    initEnd: number;
    effectiveDuration: number;
  } | null>(null);
  const lastSeekStampRef = useRef<number>(0);

  const playerRef = useRef<any>(null);
  const snapshotsRef = useRef<VideoSnapshot[]>(snapshots);
  const activeSnapshotIdRef = useRef<string | null>(activeSnapshotId);
  const localLoopOverridesRef = useRef<Record<string, boolean>>(localLoopOverrides);
  const dragModeRef = useRef<'start' | 'end' | 'move' | null>(dragMode);
  const onUpdateSnapshotsRef = useRef(onUpdateSnapshots);
  onUpdateSnapshotsRef.current = onUpdateSnapshots;
  const commentSaveTimerRef = useRef<number | null>(null);
  const hasPendingCommentSaveRef = useRef(false);
  const lastReportedTimeRef = useRef<number>(
    typeof initialSeekTime === 'number' && Number.isFinite(initialSeekTime) && initialSeekTime > 0
      ? initialSeekTime
      : 0
  );

  const containerId = 'yt-player-embed';
  const accent = LAYER_ACCENT[columnName];
  const currentVideoKey = getVideoRefKey(videoRef);

  const flushPendingCommentSave = () => {
    if (commentSaveTimerRef.current !== null) {
      window.clearTimeout(commentSaveTimerRef.current);
      commentSaveTimerRef.current = null;
    }
    if (hasPendingCommentSaveRef.current) {
      hasPendingCommentSaveRef.current = false;
      onUpdateSnapshotsRef.current(snapshotsRef.current);
    }
  };

  useEffect(() => {
    return () => {
      flushPendingCommentSave();
    };
  }, []);

  useEffect(() => {
    snapshotsRef.current = snapshots;
  }, [snapshots]);

  useEffect(() => {
    activeSnapshotIdRef.current = activeSnapshotId;
  }, [activeSnapshotId]);

  useEffect(() => {
    localLoopOverridesRef.current = localLoopOverrides;
  }, [localLoopOverrides]);

  useEffect(() => {
    dragModeRef.current = dragMode;
  }, [dragMode]);

  useEffect(() => {
    if (!dragMode && !hasPendingCommentSaveRef.current) {
      setSnapshots(videoRef.snapshots || []);
    }
  }, [videoRef.snapshots, dragMode]);

  const getEffectiveLoopState = (snap: VideoSnapshot): boolean => {
    if (typeof localLoopOverrides[snap.id] === 'boolean') {
      return localLoopOverrides[snap.id];
    }
    return isSnapshotLoopEnabled(snap);
  };

  useEffect(() => {
    let player: any = null;
    let retryTimer: number | null = null;
    let pollTimer: number | null = null;
    let isCancelled = false;
    let isPlaying = false;

    const samplePlayerTime = (p: any, checkLoop: boolean) => {
      if (!p) return;
      try {
        if (typeof p.getDuration === 'function') {
          const d = p.getDuration();
          if (Number.isFinite(d) && d > 0) {
            setDuration((prev) => (Math.abs(prev - d) > 0.2 ? d : prev));
          }
        }
        if (typeof p.getCurrentTime === 'function') {
          const ct = p.getCurrentTime();
          if (Number.isFinite(ct) && ct >= 0) {
            if (Math.abs(ct - lastReportedTimeRef.current) >= 0.1) {
              lastReportedTimeRef.current = ct;
              setCurrentTime(ct);
            }

            // Enforce live loop for the active mark when playing & not dragging slider
            if (checkLoop) {
              const activeId = activeSnapshotIdRef.current;
              if (activeId && !dragModeRef.current) {
                const activeSnap = snapshotsRef.current.find((s) => s.id === activeId);
                if (activeSnap) {
                  const override = localLoopOverridesRef.current[activeSnap.id];
                  const loopOn =
                    typeof override === 'boolean' ? override : isSnapshotLoopEnabled(activeSnap);
                  if (loopOn && hasSnapshotRange(activeSnap) && typeof activeSnap.endTime === 'number') {
                    if (ct >= activeSnap.endTime - 0.08) {
                      p.seekTo(activeSnap.time, true);
                    }
                  }
                }
              }
            }
          }
        }
      } catch {
        // Ignore transient YT API errors
      }
    };

    const stopPolling = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const syncPolling = () => {
      if (isCancelled || !isPlaying || document.hidden || !playerRef.current) {
        stopPolling();
        return;
      }
      if (pollTimer !== null) return;
      pollTimer = window.setInterval(() => {
        if (isCancelled || !playerRef.current || document.hidden) {
          stopPolling();
          return;
        }
        const p = playerRef.current;
        try {
          const state = typeof p.getPlayerState === 'function' ? p.getPlayerState() : -1;
          if (state !== 1) {
            isPlaying = false;
            stopPolling();
            samplePlayerTime(p, false);
            return;
          }
          samplePlayerTime(p, true);
        } catch {
          // Ignore transient YT API errors
        }
      }, 120);
    };

    const handleVisibilityChange = () => {
      syncPolling();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const initPlayer = () => {
      if (isCancelled) return;
      if ((window as any).YT && (window as any).YT.Player) {
        const startSeconds =
          typeof initialSeekTime === 'number' && Number.isFinite(initialSeekTime) && initialSeekTime > 0
            ? Math.floor(initialSeekTime)
            : undefined;

        player = new (window as any).YT.Player(containerId, {
          height: '100%',
          width: '100%',
          videoId: videoRef.globalId,
          playerVars: {
            autoplay: 1,
            modestbranding: 1,
            rel: 0,
            ...(startSeconds !== undefined ? { start: startSeconds } : {}),
          },
          events: {
            onReady: (event: any) => {
              if (isCancelled) return;
              setPlayerReady(true);
              if (event?.target?.getDuration) {
                const d = event.target.getDuration();
                if (Number.isFinite(d) && d > 0) setDuration(d);
              }
              if (
                typeof initialSeekTime === 'number' &&
                Number.isFinite(initialSeekTime) &&
                initialSeekTime > 0 &&
                event?.target?.seekTo
              ) {
                event.target.seekTo(initialSeekTime, true);
              }
              samplePlayerTime(event?.target, false);
              if (typeof event?.target?.getPlayerState === 'function' && event.target.getPlayerState() === 1) {
                isPlaying = true;
                syncPolling();
              }
            },
            onStateChange: (event: any) => {
              if (isCancelled) return;
              isPlaying = event.data === 1;
              // 2: PAUSED, 0: ENDED
              if (event.data === 2 || event.data === 0) {
                setIsPausedOrEnded(true);
                samplePlayerTime(event?.target, false);
              } else {
                setIsPausedOrEnded(false);
              }
              syncPolling();
              // Handle loop restart on ENDED
              if (event.data === 0 && activeSnapshotIdRef.current) {
                const activeSnap = snapshotsRef.current.find(
                  (s) => s.id === activeSnapshotIdRef.current
                );
                if (activeSnap) {
                  const override = localLoopOverridesRef.current[activeSnap.id];
                  const loopOn =
                    typeof override === 'boolean' ? override : isSnapshotLoopEnabled(activeSnap);
                  if (loopOn && event?.target?.seekTo) {
                    event.target.seekTo(activeSnap.time, true);
                    if (typeof event.target.playVideo === 'function') {
                      event.target.playVideo();
                    }
                  }
                }
              }
            },
          },
        });
        playerRef.current = player;
      } else {
        retryTimer = window.setTimeout(initPlayer, 200);
      }
    };

    initPlayer();

    return () => {
      isCancelled = true;
      isPlaying = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      stopPolling();
      if (player && player.destroy) {
        try {
          player.destroy();
        } catch {
          // Ignore cleanup errors
        }
      }
      playerRef.current = null;
    };
  }, [videoRef.globalId, initialSeekTime]);

  const seekThrottled = (timeSec: number) => {
    const now = Date.now();
    if (now - lastSeekStampRef.current < 90) return;
    lastSeekStampRef.current = now;
    if (playerRef.current && typeof playerRef.current.seekTo === 'function') {
      try {
        playerRef.current.seekTo(timeSec, true);
      } catch {
        // Ignore seek errors while loading
      }
    }
  };

  const handleTakeSnapshot = () => {
    if (isReadOnly) return;
    let curTime = currentTime;
    let dur = duration;
    if (playerRef.current) {
      try {
        if (typeof playerRef.current.getCurrentTime === 'function') {
          const ct = playerRef.current.getCurrentTime();
          if (Number.isFinite(ct) && ct >= 0) curTime = ct;
        }
        if (typeof playerRef.current.getDuration === 'function') {
          const d = playerRef.current.getDuration();
          if (Number.isFinite(d) && d > 0) {
            dur = d;
            setDuration(d);
          }
        }
        if (typeof playerRef.current.pauseVideo === 'function') {
          playerRef.current.pauseVideo();
        }
      } catch {
        // Ignore player API read errors
      }
    }

    let startSec = Math.round(Math.max(0, curTime) * 10) / 10;
    let endSec: number;
    if (dur > 0) {
      const defaultSpan = Math.min(6, Math.max(2, Math.round(dur * 0.08 * 10) / 10));
      if (startSec >= dur - MIN_RANGE_GAP) {
        startSec = Math.max(0, Math.round((dur - defaultSpan) * 10) / 10);
        endSec = Math.round(dur * 10) / 10;
      } else {
        endSec = Math.min(Math.round(dur * 10) / 10, Math.round((startSec + defaultSpan) * 10) / 10);
      }
    } else {
      endSec = Math.round((startSec + 5) * 10) / 10;
    }

    const newSnap: VideoSnapshot = {
      id: `snap-${Date.now()}`,
      time: startSec,
      endTime: endSec,
      loop: true,
      comment: t('videoPlayer.defaultComment'),
      linkedPinId: null,
    };

    const next = [...snapshots, newSnap].sort((a, b) => a.time - b.time);
    setSnapshots(next);
    onUpdateSnapshots(next);
    setActiveSnapshotId(newSnap.id);
  };

  const handlePlaySnapshot = (snap: VideoSnapshot) => {
    setActiveSnapshotId(snap.id);
    if (playerRef.current && typeof playerRef.current.seekTo === 'function') {
      playerRef.current.seekTo(snap.time, true);
      if (typeof playerRef.current.playVideo === 'function') {
        playerRef.current.playVideo();
      }
    }
  };

  const handleOpenRangeEditorForSnapshot = (snap: VideoSnapshot) => {
    setActiveSnapshotId(snap.id);
    // If a legacy snapshot didn't have an endTime yet and user can edit, initialize a default range
    if (!isReadOnly && !hasSnapshotRange(snap)) {
      const dur = duration > 0 ? duration : snap.time + 10;
      const defaultSpan = Math.min(6, Math.max(2, Math.round(dur * 0.08 * 10) / 10));
      const nextEnd = Math.min(
        Math.round(dur * 10) / 10,
        Math.round((snap.time + defaultSpan) * 10) / 10
      );
      if (nextEnd > snap.time + 0.1) {
        const next = snapshots.map((s) =>
          s.id === snap.id
            ? { ...s, endTime: nextEnd, loop: typeof s.loop === 'boolean' ? s.loop : true }
            : s
        );
        setSnapshots(next);
        onUpdateSnapshots(next);
      }
    }
    if (playerRef.current && typeof playerRef.current.seekTo === 'function') {
      playerRef.current.seekTo(snap.time, true);
    }
  };

  const handleToggleSnapshotLoop = (snap: VideoSnapshot) => {
    const nextLoop = !getEffectiveLoopState(snap);
    if (isReadOnly) {
      setLocalLoopOverrides((prev) => ({ ...prev, [snap.id]: nextLoop }));
      return;
    }
    setLocalLoopOverrides((prev) => {
      if (!(snap.id in prev)) return prev;
      const copy = { ...prev };
      delete copy[snap.id];
      return copy;
    });
    const next = snapshots.map((s) => (s.id === snap.id ? { ...s, loop: nextLoop } : s));
    setSnapshots(next);
    onUpdateSnapshots(next);
  };

  const handleDeleteSnapshot = (id: string) => {
    if (isReadOnly) return;
    const next = snapshots.filter((s) => s.id !== id);
    setSnapshots(next);
    onUpdateSnapshots(next);
    if (activeSnapshotId === id) {
      setActiveSnapshotId(null);
    }
  };

  const handleCommentChange = (id: string, comment: string) => {
    if (isReadOnly) return;
    const next = snapshotsRef.current.map((s) => (s.id === id ? { ...s, comment } : s));
    snapshotsRef.current = next;
    setSnapshots(next);
    hasPendingCommentSaveRef.current = true;
    if (commentSaveTimerRef.current !== null) {
      window.clearTimeout(commentSaveTimerRef.current);
    }
    commentSaveTimerRef.current = window.setTimeout(() => {
      commentSaveTimerRef.current = null;
      if (hasPendingCommentSaveRef.current) {
        hasPendingCommentSaveRef.current = false;
        onUpdateSnapshotsRef.current(snapshotsRef.current);
      }
    }, 500);
  };

  const handleSelectLinkedPin = (snapshotId: string, nextPinId: string) => {
    if (isReadOnly) return;
    const resolvedPinId = nextPinId ? nextPinId : null;
    setSnapshots((prev) =>
      prev.map((s) => {
        if (s.id === snapshotId) {
          return { ...s, linkedPinId: resolvedPinId };
        }
        if (resolvedPinId && s.linkedPinId === resolvedPinId) {
          return { ...s, linkedPinId: null };
        }
        return s;
      })
    );
    onLinkSnapshotPin(snapshotId, resolvedPinId);
  };

  const activeSnapshot = activeSnapshotId
    ? snapshots.find((s) => s.id === activeSnapshotId) || null
    : null;

  const effectiveDuration = Math.max(
    duration,
    activeSnapshot?.endTime || 0,
    activeSnapshot ? activeSnapshot.time + 10 : 0,
    10
  );

  const activeStart = activeSnapshot ? activeSnapshot.time : 0;
  const activeEnd =
    activeSnapshot && hasSnapshotRange(activeSnapshot) && typeof activeSnapshot.endTime === 'number'
      ? activeSnapshot.endTime
      : activeSnapshot
      ? Math.min(effectiveDuration, Math.round((activeSnapshot.time + 5) * 10) / 10)
      : 0;

  const updateActiveRangeLocal = (nextStart: number, nextEnd: number) => {
    if (!activeSnapshot) return;
    const roundedStart = Math.round(Math.max(0, nextStart) * 10) / 10;
    const roundedEnd = Math.round(Math.max(roundedStart + MIN_RANGE_GAP, nextEnd) * 10) / 10;
    setSnapshots((prev) =>
      prev.map((s) =>
        s.id === activeSnapshot.id ? { ...s, time: roundedStart, endTime: roundedEnd } : s
      )
    );
  };

  const commitActiveRange = (nextList?: VideoSnapshot[]) => {
    const source = nextList || snapshotsRef.current;
    const sorted = [...source].sort((a, b) => a.time - b.time);
    setSnapshots(sorted);
    onUpdateSnapshots(sorted);
  };

  const handleRangePointerDown = (
    e: React.PointerEvent,
    mode: 'start' | 'end' | 'move'
  ) => {
    if (isReadOnly || !activeSnapshot) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragMode(mode);
    dragOriginRef.current = {
      clientX: e.clientX,
      initStart: activeStart,
      initEnd: activeEnd,
      effectiveDuration,
    };
  };

  const handleRangePointerMove = (e: React.PointerEvent) => {
    if (!dragMode || !dragOriginRef.current || !timelineTrackRef.current || !activeSnapshot) return;
    const rect = timelineTrackRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;

    const { clientX: origX, initStart, initEnd, effectiveDuration: maxDur } = dragOriginRef.current;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const pointerSec = ratio * maxDur;

    if (dragMode === 'start') {
      const clampedStart = Math.max(0, Math.min(initEnd - MIN_RANGE_GAP, pointerSec));
      updateActiveRangeLocal(clampedStart, initEnd);
      seekThrottled(clampedStart);
    } else if (dragMode === 'end') {
      const clampedEnd = Math.max(initStart + MIN_RANGE_GAP, Math.min(maxDur, pointerSec));
      updateActiveRangeLocal(initStart, clampedEnd);
      seekThrottled(clampedEnd);
    } else if (dragMode === 'move') {
      const deltaSec = ((e.clientX - origX) / rect.width) * maxDur;
      const span = initEnd - initStart;
      let nextStart = initStart + deltaSec;
      nextStart = Math.max(0, Math.min(maxDur - span, nextStart));
      const nextEnd = nextStart + span;
      updateActiveRangeLocal(nextStart, nextEnd);
      seekThrottled(nextStart);
    }
  };

  const handleRangePointerUp = (e: React.PointerEvent) => {
    if (!dragMode) return;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture already released
    }
    const mode = dragMode;
    setDragMode(null);
    dragOriginRef.current = null;

    commitActiveRange();

    // After adjusting start or moving window, seek cleanly to start so preview plays from there
    const updatedActive = snapshotsRef.current.find((s) => s.id === activeSnapshotIdRef.current);
    if (updatedActive && playerRef.current && typeof playerRef.current.seekTo === 'function') {
      if (mode === 'start' || mode === 'move') {
        playerRef.current.seekTo(updatedActive.time, true);
      } else if (mode === 'end' && typeof updatedActive.endTime === 'number') {
        playerRef.current.seekTo(updatedActive.endTime, true);
      }
    }
  };

  const handleSnapBoundaryToCurrentTime = (edge: 'start' | 'end') => {
    if (isReadOnly || !activeSnapshot) return;
    const tNow = Math.round(Math.max(0, currentTime) * 10) / 10;
    let nextStart = activeStart;
    let nextEnd = activeEnd;

    if (edge === 'start') {
      nextStart = Math.min(tNow, Math.max(0, effectiveDuration - MIN_RANGE_GAP));
      if (nextEnd <= nextStart + MIN_RANGE_GAP) {
        nextEnd = Math.min(effectiveDuration, Math.round((nextStart + 3) * 10) / 10);
      }
    } else {
      nextEnd = Math.max(tNow, Math.min(effectiveDuration, activeStart + MIN_RANGE_GAP));
      if (nextEnd <= nextStart + MIN_RANGE_GAP) {
        nextStart = Math.max(0, Math.round((nextEnd - 3) * 10) / 10);
      }
    }

    const nextList = snapshots.map((s) =>
      s.id === activeSnapshot.id ? { ...s, time: nextStart, endTime: nextEnd } : s
    );
    commitActiveRange(nextList);
  };

  const canAddMark = playerReady || isPausedOrEnded;
  const startPct = Math.max(0, Math.min(100, (activeStart / effectiveDuration) * 100));
  const endPct = Math.max(startPct, Math.min(100, (activeEnd / effectiveDuration) * 100));
  const playheadPct = Math.max(0, Math.min(100, (currentTime / effectiveDuration) * 100));
  const activeLoopOn = activeSnapshot ? getEffectiveLoopState(activeSnapshot) : false;

  return (
    <div className="fixed inset-0 z-50 bg-black/55 dark:bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-[#ebe7de] dark:bg-neutral-900 border border-[#c3beb1] dark:border-neutral-700/80 rounded-2xl w-full max-w-5xl max-h-[92vh] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-[#d4cfc3] dark:border-neutral-800">
          <div>
            <h3 className="font-semibold text-[#2b2924] dark:text-neutral-100 text-sm flex items-center gap-2">
              <span>{videoTitle}</span>
              <span
                className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border ${accent.badge}`}
              >
                {tColumn(columnName)}
              </span>
            </h3>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-[#dcd7cc] hover:bg-[#d2ccbf] dark:bg-neutral-800 dark:hover:bg-neutral-700 flex items-center justify-center text-[#5c584e] hover:text-[#1f1d18] dark:text-neutral-400 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Video & Snapshots layout */}
        <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
          {/* YouTube Player Column + Visual Mark Range Slider */}
          <div className="flex-1 bg-black flex flex-col relative min-h-[360px]">
            <div className="flex-1 relative min-h-[260px]">
              <div id={containerId} className="w-full h-full" />
            </div>

            {/* Visual Start-to-End Range Slider Bar for the Active Mark */}
            {activeSnapshot && (
              <div className="bg-neutral-950/95 border-t border-white/10 px-4 py-3 space-y-2.5 text-neutral-100 shrink-0 select-none">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 text-[11px] min-w-0 flex-wrap">
                    <span className="font-semibold text-neutral-200 flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      <span>{t('videoPlayer.rangeSliderTitle')}</span>
                    </span>

                    <div className="flex items-center gap-1 font-mono text-[11px] tabular-nums">
                      <button
                        type="button"
                        disabled={isReadOnly}
                        onClick={() => handleSnapBoundaryToCurrentTime('start')}
                        title={t('videoPlayer.setStartToCurrent')}
                        className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-blue-300 border border-white/10 transition-colors cursor-pointer disabled:cursor-default disabled:hover:bg-neutral-800"
                      >
                        {formatVideoTimestamp(activeStart)}
                      </button>
                      <span className="text-neutral-500">→</span>
                      <button
                        type="button"
                        disabled={isReadOnly}
                        onClick={() => handleSnapBoundaryToCurrentTime('end')}
                        title={t('videoPlayer.setEndToCurrent')}
                        className="px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-blue-300 border border-white/10 transition-colors cursor-pointer disabled:cursor-default disabled:hover:bg-neutral-800"
                      >
                        {formatVideoTimestamp(activeEnd)}
                      </button>
                      <span className="text-[10px] text-neutral-400 ml-1">
                        ({Math.max(0.1, Math.round((activeEnd - activeStart) * 10) / 10).toFixed(1)}s)
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handlePlaySnapshot(activeSnapshot)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold bg-neutral-800 hover:bg-neutral-700 text-neutral-100 border border-white/10 transition-colors cursor-pointer"
                      title={t('videoPlayer.playRange')}
                    >
                      <Play className="w-2.5 h-2.5 fill-current" />
                      <span>{t('videoPlayer.playRange')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleSnapshotLoop(activeSnapshot)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer ${
                        activeLoopOn
                          ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-400/50 shadow-sm'
                          : 'bg-neutral-800 hover:bg-neutral-700 text-neutral-400 hover:text-neutral-200 border-white/10'
                      }`}
                      title={activeLoopOn ? t('videoPlayer.loopOn') : t('videoPlayer.loopOff')}
                    >
                      <Repeat className="w-3 h-3" />
                      <span>{activeLoopOn ? t('videoPlayer.loopOn') : t('videoPlayer.loopOff')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveSnapshotId(null)}
                      className="p-1 rounded-md text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors cursor-pointer"
                      title={t('common.close')}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Interactive Dual-Handle Timeline Track */}
                <div className="space-y-1">
                  <div
                    ref={timelineTrackRef}
                    onClick={(e) => {
                      if (!timelineTrackRef.current) return;
                      const rect = timelineTrackRef.current.getBoundingClientRect();
                      if (rect.width <= 0) return;
                      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                      const targetSec = pct * effectiveDuration;
                      if (playerRef.current && typeof playerRef.current.seekTo === 'function') {
                        playerRef.current.seekTo(targetSec, true);
                      }
                    }}
                    className="relative h-8 flex items-center cursor-pointer touch-none"
                  >
                    {/* Base Track */}
                    <div className="w-full h-2 rounded-full bg-neutral-800 border border-white/10 relative overflow-hidden">
                      {/* Other marks subtle indicators */}
                      {snapshots
                        .filter((s) => s.id !== activeSnapshot.id)
                        .map((other) => {
                          const oStartPct = Math.max(
                            0,
                            Math.min(100, (other.time / effectiveDuration) * 100)
                          );
                          const oEndPct =
                            hasSnapshotRange(other) && typeof other.endTime === 'number'
                              ? Math.max(
                                  oStartPct + 0.8,
                                  Math.min(100, (other.endTime / effectiveDuration) * 100)
                                )
                              : oStartPct + 0.8;
                          return (
                            <div
                              key={other.id}
                              style={{
                                left: `${oStartPct}%`,
                                width: `${Math.max(0.8, oEndPct - oStartPct)}%`,
                              }}
                              className="absolute inset-y-0 bg-white/20"
                            />
                          );
                        })}
                    </div>

                    {/* Selected Range Segment (draggable as a whole window) */}
                    <div
                      onPointerDown={(e) => handleRangePointerDown(e, 'move')}
                      onPointerMove={handleRangePointerMove}
                      onPointerUp={handleRangePointerUp}
                      onPointerCancel={handleRangePointerUp}
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        left: `${startPct}%`,
                        width: `${Math.max(1.5, endPct - startPct)}%`,
                      }}
                      className={`absolute h-3.5 rounded ${accent.trackFill} border border-white/30 ${
                        !isReadOnly ? 'cursor-grab active:cursor-grabbing' : ''
                      }`}
                      title={t('videoPlayer.dragRangeHint')}
                    />

                    {/* Live Video Playhead */}
                    <div
                      style={{ left: `${playheadPct}%` }}
                      className="absolute top-0.5 bottom-0.5 w-0.5 bg-white/90 pointer-events-none shadow-[0_0_6px_rgba(255,255,255,0.8)]"
                    />

                    {/* Left Handle (Start Time) */}
                    {!isReadOnly && (
                      <div
                        role="slider"
                        aria-label={t('videoPlayer.rangeStartLabel')}
                        aria-valuemin={0}
                        aria-valuemax={activeEnd}
                        aria-valuenow={activeStart}
                        onPointerDown={(e) => handleRangePointerDown(e, 'start')}
                        onPointerMove={handleRangePointerMove}
                        onPointerUp={handleRangePointerUp}
                        onPointerCancel={handleRangePointerUp}
                        onClick={(e) => e.stopPropagation()}
                        style={{ left: `${startPct}%` }}
                        className={`absolute -translate-x-1/2 w-3.5 h-6 rounded-md bg-white border-2 ${accent.handleBorder} shadow-lg flex items-center justify-center cursor-ew-resize hover:scale-110 transition-transform z-10`}
                        title={`${t('videoPlayer.rangeStartLabel')}: ${formatVideoTimestamp(activeStart)}`}
                      >
                        <span className="w-0.5 h-2.5 bg-neutral-700 rounded-full" />
                        {dragMode === 'start' && (
                          <span className="absolute -top-6 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-neutral-900 border border-white/20 text-[10px] font-mono text-white whitespace-nowrap shadow-md">
                            {formatVideoTimestamp(activeStart)}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Right Handle (End Time) */}
                    {!isReadOnly && (
                      <div
                        role="slider"
                        aria-label={t('videoPlayer.rangeEndLabel')}
                        aria-valuemin={activeStart}
                        aria-valuemax={effectiveDuration}
                        aria-valuenow={activeEnd}
                        onPointerDown={(e) => handleRangePointerDown(e, 'end')}
                        onPointerMove={handleRangePointerMove}
                        onPointerUp={handleRangePointerUp}
                        onPointerCancel={handleRangePointerUp}
                        onClick={(e) => e.stopPropagation()}
                        style={{ left: `${endPct}%` }}
                        className={`absolute -translate-x-1/2 w-3.5 h-6 rounded-md bg-white border-2 ${accent.handleBorder} shadow-lg flex items-center justify-center cursor-ew-resize hover:scale-110 transition-transform z-10`}
                        title={`${t('videoPlayer.rangeEndLabel')}: ${formatVideoTimestamp(activeEnd)}`}
                      >
                        <span className="w-0.5 h-2.5 bg-neutral-700 rounded-full" />
                        {dragMode === 'end' && (
                          <span className="absolute -top-6 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-neutral-900 border border-white/20 text-[10px] font-mono text-white whitespace-nowrap shadow-md">
                            {formatVideoTimestamp(activeEnd)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-[10px] font-mono text-neutral-400 tabular-nums">
                    <span>0:00</span>
                    <span className="font-sans text-[10px] text-neutral-400">
                      {!isReadOnly ? t('videoPlayer.dragHandlesHint') : formatSnapshotRange(activeSnapshot)}
                    </span>
                    <span>{formatVideoTimestamp(effectiveDuration)}</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Snapshots Column */}
          <div className="w-full md:w-80 border-t md:border-t-0 md:border-l border-[#d4cfc3] dark:border-neutral-800 flex flex-col bg-[#e0dbd0] dark:bg-neutral-950">
            <div className="p-3 border-b border-[#d4cfc3] dark:border-neutral-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-[#2b2924] dark:text-neutral-200 tabular-nums">
                {t('videoPlayer.marksTitle', { count: snapshots.length })}
              </span>
              <span className="text-[10px] text-[#5c584e] dark:text-neutral-500">
                {t('videoPlayer.rangeMarksHint')}
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              {snapshots.length === 0 ? (
                <div className="text-center py-12 text-xs text-[#6e695d] dark:text-neutral-500 space-y-1">
                  <Camera className="w-6 h-6 mx-auto opacity-30" />
                  <p>{t('videoPlayer.emptyMarks')}</p>
                  <p className="text-[10px] text-[#757065] dark:text-neutral-600">
                    {t('videoPlayer.emptyMarksHint')}
                  </p>
                </div>
              ) : (
                snapshots.map((snap) => {
                  const linkedPin = getLinkedPinForSnapshot(snap, layerPins, columnName, currentVideoKey);
                  const isActive = snap.id === activeSnapshotId;
                  const loopOn = getEffectiveLoopState(snap);

                  return (
                    <div
                      key={snap.id}
                      className={`p-2.5 rounded-xl bg-[#ebe7de] dark:bg-neutral-900 border text-xs space-y-2 group transition-colors ${
                        isActive
                          ? 'border-blue-600 dark:border-blue-400 ring-1 ring-blue-500/35'
                          : linkedPin
                          ? accent.ring
                          : 'border-[#c8c3b6] dark:border-neutral-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1 min-w-0 flex-wrap">
                          <button
                            onClick={() => handlePlaySnapshot(snap)}
                            className={`flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] font-bold border transition-colors cursor-pointer shrink-0 tabular-nums ${
                              isActive
                                ? 'bg-blue-600 text-white border-blue-500'
                                : 'bg-blue-600/12 text-blue-800 hover:bg-blue-600/20 border-blue-600/30 dark:bg-blue-600/20 dark:text-blue-400 dark:hover:bg-blue-600/30 dark:border-blue-500/30'
                            }`}
                            title={t('videoPlayer.seekTooltip')}
                          >
                            <Play className="w-2.5 h-2.5 fill-current" />
                            <span>{formatSnapshotRange(snap)}</span>
                          </button>

                          {linkedPin && (
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold border truncate ${accent.badge}`}
                              title={linkedPin.text}
                            >
                              <MapPin className="w-2.5 h-2.5 shrink-0" />
                              <span className="tabular-nums">#{linkedPin.num}</span>
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleSnapshotLoop(snap)}
                            className={`p-1 rounded transition-colors cursor-pointer ${
                              loopOn
                                ? 'text-emerald-700 bg-emerald-600/15 hover:bg-emerald-600/25 dark:text-emerald-400 dark:bg-emerald-500/20 dark:hover:bg-emerald-500/30'
                                : 'text-[#6e695d] hover:text-[#2b2924] hover:bg-[#dcd7cc] dark:text-neutral-500 dark:hover:text-neutral-300 dark:hover:bg-neutral-800'
                            }`}
                            title={loopOn ? t('videoPlayer.loopOn') : t('videoPlayer.loopOff')}
                          >
                            <Repeat className="w-3.5 h-3.5" />
                          </button>

                          {!isReadOnly && (
                            <button
                              type="button"
                              onClick={() =>
                                isActive
                                  ? setActiveSnapshotId(null)
                                  : handleOpenRangeEditorForSnapshot(snap)
                              }
                              className={`p-1 rounded transition-colors cursor-pointer ${
                                isActive
                                  ? 'text-blue-700 bg-blue-600/15 dark:text-blue-300 dark:bg-blue-500/20'
                                  : 'text-[#5c584e] hover:text-blue-700 hover:bg-[#dcd7cc] dark:text-neutral-500 dark:hover:text-blue-400 dark:hover:bg-neutral-800'
                              }`}
                              title={t('videoPlayer.adjustRangeTooltip')}
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {!isReadOnly && (
                            <button
                              onClick={() => handleDeleteSnapshot(snap.id)}
                              className="text-[#5c584e] hover:text-red-700 p-1 rounded hover:bg-[#dcd7cc] dark:text-neutral-500 dark:hover:text-red-400 dark:hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
                              title={t('videoPlayer.deleteMarkTooltip')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <textarea
                        value={snap.comment}
                        disabled={isReadOnly}
                        onChange={(e) => handleCommentChange(snap.id, e.target.value)}
                        onBlur={flushPendingCommentSave}
                        rows={2}
                        placeholder={t('videoPlayer.commentPlaceholder')}
                        className="w-full bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-800 rounded-lg p-1.5 text-[#2b2924] dark:text-neutral-300 text-[11px] outline-none focus:border-blue-500 resize-none placeholder:text-[#757065] dark:placeholder:text-neutral-600 disabled:opacity-65"
                      />

                      {/* Linked Layer Pin (Complementary Comment) */}
                      <div className="pt-1.5 border-t border-[#d4cfc3] dark:border-neutral-800/80 space-y-1.5">
                        <div className="flex items-center justify-between gap-1.5">
                          <label className="text-[10px] font-semibold text-[#5c584e] dark:text-neutral-400 flex items-center gap-1">
                            <Link2 className="w-3 h-3 shrink-0" />
                            <span>{t('videoPlayer.linkedPinLabel')}</span>
                          </label>
                          {linkedPin && !isReadOnly && (
                            <button
                              type="button"
                              onClick={() => handleSelectLinkedPin(snap.id, '')}
                              className="text-[10px] text-[#5c584e] hover:text-red-700 dark:text-neutral-400 dark:hover:text-red-400 flex items-center gap-0.5 transition-colors cursor-pointer"
                              title={t('videoPlayer.unlinkPin')}
                            >
                              <Unlink className="w-2.5 h-2.5" />
                              <span>{t('videoPlayer.unlinkPin')}</span>
                            </button>
                          )}
                        </div>

                        {layerPins.length === 0 ? (
                          <p className="text-[10px] text-[#6e695d] dark:text-neutral-500 leading-snug">
                            {t('videoPlayer.noLayerPinsHint', { layer: tColumn(columnName) })}
                          </p>
                        ) : (
                          <select
                            value={linkedPin?.id || ''}
                            disabled={isReadOnly}
                            onChange={(e) => handleSelectLinkedPin(snap.id, e.target.value)}
                            className="w-full bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-800 rounded-lg px-2 py-1 text-[11px] text-[#2b2924] dark:text-neutral-200 outline-none focus:border-blue-500 disabled:opacity-65"
                          >
                            <option value="">{t('videoPlayer.noLinkedPin')}</option>
                            {layerPins.map((pin) => {
                              const linkedOtherSnap = snapshots.find(
                                (other) =>
                                  other.id !== snap.id &&
                                  (other.linkedPinId === pin.id ||
                                    (pin.linkedVideoSnapshotId === other.id &&
                                      (!pin.linkedVideoId ||
                                        pin.linkedVideoId === currentVideoKey ||
                                        pin.linkedVideoId === videoRef.globalId)))
                              );
                              const previewText =
                                pin.text.length > 36 ? `${pin.text.slice(0, 36)}…` : pin.text;
                              const otherSuffix = linkedOtherSnap
                                ? ` (${formatSnapshotRange(linkedOtherSnap)})`
                                : '';
                              return (
                                <option key={pin.id} value={pin.id}>
                                  {`#${pin.num} · ${previewText}${otherSuffix}`}
                                </option>
                              );
                            })}
                          </select>
                        )}

                        {linkedPin && (
                          <div className="rounded-lg bg-[#e0dbd0]/85 dark:bg-neutral-950/90 border border-[#c8c3b6] dark:border-neutral-800 px-2 py-1.5 space-y-0.5">
                            <div className="flex items-center justify-between gap-2 text-[10px] text-[#5c584e] dark:text-neutral-400">
                              <span className="font-semibold text-[#2b2924] dark:text-neutral-200 flex items-center gap-1">
                                <span
                                  className={`w-4 h-4 rounded-full text-[9px] font-bold inline-flex items-center justify-center shrink-0 ${accent.pinDot}`}
                                >
                                  {linkedPin.num}
                                </span>
                                <span>{t('videoPlayer.complementaryComment')}</span>
                              </span>
                              <span className="truncate max-w-[100px]">{linkedPin.author}</span>
                            </div>
                            <p className="text-[11px] text-[#3a362e] dark:text-neutral-300 leading-snug break-words">
                              {linkedPin.text}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Snapshot trigger button */}
            {!isReadOnly && (
              <div className="p-3 border-t border-[#d4cfc3] dark:border-neutral-800 bg-[#e5e0d5] dark:bg-neutral-900/60">
                <button
                  disabled={!canAddMark}
                  onClick={handleTakeSnapshot}
                  className={`w-full py-2.5 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all ${
                    canAddMark
                      ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-500/20 scale-[1.01] cursor-pointer'
                      : 'bg-[#d5cfc2] text-[#757065] border-[#c3beb1] dark:bg-neutral-800 dark:text-neutral-500 dark:border-neutral-700/50 cursor-not-allowed border'
                  }`}
                >
                  <Camera className="w-4 h-4" />
                  <span>{canAddMark ? t('videoPlayer.addMarkReady') : t('videoPlayer.timestampDisabled')}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
