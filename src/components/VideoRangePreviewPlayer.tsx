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

export const VideoRangePreviewPlayer: React.FC<VideoRangePreviewPlayerProps> = ({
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
  const prevRangeKeyRef = useRef(`${videoId}|${safeStart}|${safeEnd ?? ''}`);

  useEffect(() => {
    startRef.current = safeStart;
    endRef.current = safeEnd;
    loopRef.current = loopEnabled;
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

    const startLoopMonitor = () => {
      if (loopInterval !== null) window.clearInterval(loopInterval);
      loopInterval = window.setInterval(() => {
        if (isCancelled || !playerRef.current) return;
        const p = playerRef.current;
        if (typeof p.getCurrentTime !== 'function' || typeof p.getPlayerState !== 'function') {
          return;
        }
        try {
          const state = p.getPlayerState();
          const current = p.getCurrentTime();
          const rangeStart = startRef.current;
          const rangeEnd = endRef.current;
          const shouldLoop = loopRef.current;

          if (!shouldLoop) return;

          if (rangeEnd !== null && rangeEnd > rangeStart + 0.1) {
            if (state === 1 && current >= rangeEnd - 0.08) {
              p.seekTo(rangeStart, true);
            } else if (state === 0) {
              p.seekTo(rangeStart, true);
              if (typeof p.playVideo === 'function') p.playVideo();
            }
          } else if (state === 0) {
            p.seekTo(rangeStart, true);
            if (typeof p.playVideo === 'function') p.playVideo();
          }
        } catch {
          // Ignore transient YT player reads
        }
      }, 120);
    };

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
              startLoopMonitor();
            },
            onStateChange: (event: any) => {
              if (isCancelled) return;
              if (event.data === 0 && loopRef.current && event?.target?.seekTo) {
                event.target.seekTo(startRef.current, true);
                if (typeof event.target.playVideo === 'function') {
                  event.target.playVideo();
                }
              }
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
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      if (loopInterval !== null) window.clearInterval(loopInterval);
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
};
