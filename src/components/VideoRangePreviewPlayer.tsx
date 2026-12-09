import React, { useEffect, useRef, useState } from 'react';

interface VideoRangePreviewPlayerProps {
  videoId: string;
  title: string;
  startTime: number;
  endTime?: number | null;
  loopEnabled: boolean;
  autoplay?: boolean;
  className?: string;
}

export const VideoRangePreviewPlayer: React.FC<VideoRangePreviewPlayerProps> = React.memo(({
  videoId,
  title,
  startTime,
  endTime = null,
  loopEnabled,
  autoplay = true,
  className = 'w-full h-full',
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any>(null);
  const [fallbackToIframe, setFallbackToIframe] = useState(false);

  const safeStart = Number.isFinite(startTime) && startTime > 0 ? startTime : 0;
  const safeEnd =
    typeof endTime === 'number' && Number.isFinite(endTime) && endTime > safeStart + 0.1
      ? endTime
      : null;

  const startRef = useRef(safeStart);
  const endRef = useRef<number | null>(safeEnd);
  const loopRef = useRef(loopEnabled);
  const isPlayingRef = useRef(false);
  const syncMonitorRef = useRef<(() => void) | null>(null);
  const prevRangeKeyRef = useRef(`${videoId}|${safeStart}|${safeEnd ?? ''}`);

  useEffect(() => {
    startRef.current = safeStart;
    endRef.current = safeEnd;
    loopRef.current = loopEnabled;
    syncMonitorRef.current?.();
  }, [safeStart, safeEnd, loopEnabled]);

  // If the same videoId stays mounted but start/end changes, seek smoothly without remounting
  useEffect(() => {
    const nextKey = `${videoId}|${safeStart}|${safeEnd ?? ''}`;
    if (prevRangeKeyRef.current !== nextKey) {
      prevRangeKeyRef.current = nextKey;
      const p = playerRef.current;
      if (p && typeof p.seekTo === 'function') {
        try {
          p.seekTo(safeStart, true);
          if (autoplay && typeof p.playVideo === 'function') {
            p.playVideo();
          }
        } catch {
          // Ignore transient YT API errors before player is ready
        }
      }
    }
  }, [videoId, safeStart, safeEnd, autoplay]);

  useEffect(() => {
    setFallbackToIframe(false);
    let isCancelled = false;
    let retryTimer: number | null = null;
    let loopInterval: number | null = null;
    let player: any = null;
    let attempts = 0;

    const stopLoopMonitor = () => {
      if (loopInterval !== null) {
        window.clearInterval(loopInterval);
        loopInterval = null;
      }
    };

    const syncLoopMonitor = () => {
      if (isCancelled) {
        stopLoopMonitor();
        return;
      }
      const needsInterval =
        isPlayingRef.current &&
        loopRef.current &&
        endRef.current !== null &&
        endRef.current > startRef.current + 0.1 &&
        !document.hidden &&
        Boolean(playerRef.current);

      if (!needsInterval) {
        stopLoopMonitor();
        return;
      }

      if (loopInterval !== null) return;
      loopInterval = window.setInterval(() => {
        if (isCancelled || !playerRef.current || document.hidden) {
          stopLoopMonitor();
          return;
        }
        const p = playerRef.current;
        if (typeof p.getCurrentTime !== 'function' || typeof p.getPlayerState !== 'function') {
          return;
        }
        try {
          const state = p.getPlayerState();
          if (state !== 1) {
            isPlayingRef.current = false;
            stopLoopMonitor();
            return;
          }
          const rangeStart = startRef.current;
          const rangeEnd = endRef.current;
          if (!loopRef.current || rangeEnd === null || rangeEnd <= rangeStart + 0.1) {
            stopLoopMonitor();
            return;
          }
          const current = p.getCurrentTime();
          if (current >= rangeEnd - 0.08) {
            p.seekTo(rangeStart, true);
          }
        } catch {
          // Ignore transient YT player reads
        }
      }, 120);
    };

    syncMonitorRef.current = syncLoopMonitor;

    const handleVisibilityChange = () => {
      syncLoopMonitor();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const initPlayer = () => {
      if (isCancelled) return;
      const YT = (window as any).YT;
      if (YT && YT.Player && hostRef.current) {
        hostRef.current.innerHTML = '';
        const mountEl = document.createElement('div');
        mountEl.style.width = '100%';
        mountEl.style.height = '100%';
        hostRef.current.appendChild(mountEl);

        player = new YT.Player(mountEl, {
          height: '100%',
          width: '100%',
          videoId,
          playerVars: {
            autoplay: autoplay ? 1 : 0,
            start: Math.max(0, Math.floor(startRef.current)),
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
          },
          events: {
            onReady: (event: any) => {
              if (isCancelled) return;
              const target = event?.target;
              if (target && typeof target.getIframe === 'function') {
                const iframe = target.getIframe() as HTMLIFrameElement | null;
                if (iframe) {
                  iframe.title = title;
                  iframe.style.width = '100%';
                  iframe.style.height = '100%';
                  iframe.style.border = '0';
                  iframe.setAttribute(
                    'allow',
                    'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen'
                  );
                  iframe.setAttribute('allowfullscreen', 'true');
                }
              }
              if (target && typeof target.seekTo === 'function' && startRef.current > 0) {
                target.seekTo(startRef.current, true);
              }
              if (autoplay && target && typeof target.playVideo === 'function') {
                target.playVideo();
              }
              syncLoopMonitor();
            },
            onStateChange: (event: any) => {
              if (isCancelled) return;
              isPlayingRef.current = event.data === 1;
              if (event.data === 0 && loopRef.current && event?.target?.seekTo) {
                event.target.seekTo(startRef.current, true);
                if (typeof event.target.playVideo === 'function') {
                  event.target.playVideo();
                }
              }
              syncLoopMonitor();
            },
          },
        });

        playerRef.current = player;
      } else {
        attempts += 1;
        if (attempts > 25) {
          setFallbackToIframe(true);
          return;
        }
        retryTimer = window.setTimeout(initPlayer, 150);
      }
    };

    initPlayer();

    return () => {
      isCancelled = true;
      isPlayingRef.current = false;
      syncMonitorRef.current = null;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      stopLoopMonitor();
      if (playerRef.current && typeof playerRef.current.destroy === 'function') {
        try {
          playerRef.current.destroy();
        } catch {
          // Ignore cleanup errors
        }
      }
      playerRef.current = null;
    };
  }, [videoId, autoplay]);

  if (fallbackToIframe) {
    const startParam = Math.max(0, Math.floor(safeStart));
    const endParam = safeEnd !== null ? `&end=${Math.ceil(safeEnd)}` : '';
    return (
      <iframe
        src={`https://www.youtube.com/embed/${encodeURIComponent(
          videoId
        )}?start=${startParam}${endParam}&autoplay=${autoplay ? 1 : 0}&rel=0&modestbranding=1&playsinline=1`}
        title={title}
        className={`${className} border-0`}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowFullScreen
      />
    );
  }

  return <div ref={hostRef} className={className} />;
});

VideoRangePreviewPlayer.displayName = 'VideoRangePreviewPlayer';
