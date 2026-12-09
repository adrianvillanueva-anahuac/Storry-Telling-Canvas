import { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from './firebase';

const FSMEDIA_PREFIX = 'fsmedia://';
const MAX_MEDIA_CACHE_ENTRIES = 60;
const MAX_MEDIA_CACHE_BYTES = 28 * 1024 * 1024; // ~28 MB cap

const resolvedMediaMap = new Map<string, string>();
let totalCachedBytes = 0;
const inFlightMediaMap = new Map<string, Promise<string | null>>();

function getCachedMedia(url: string): string | undefined {
  const existing = resolvedMediaMap.get(url);
  if (existing === undefined) return undefined;
  // Refresh LRU recency
  resolvedMediaMap.delete(url);
  resolvedMediaMap.set(url, existing);
  return existing;
}

function deleteCachedMedia(url: string): void {
  const existing = resolvedMediaMap.get(url);
  if (existing !== undefined) {
    totalCachedBytes = Math.max(0, totalCachedBytes - existing.length);
    resolvedMediaMap.delete(url);
  }
}

function setCachedMedia(url: string, dataUrl: string): void {
  deleteCachedMedia(url);
  resolvedMediaMap.set(url, dataUrl);
  totalCachedBytes += dataUrl.length;

  while (
    resolvedMediaMap.size > 1 &&
    (resolvedMediaMap.size > MAX_MEDIA_CACHE_ENTRIES || totalCachedBytes > MAX_MEDIA_CACHE_BYTES)
  ) {
    const oldestKey = resolvedMediaMap.keys().next().value;
    if (oldestKey === undefined) break;
    deleteCachedMedia(oldestKey);
  }
}

export function isFirestoreMediaUrl(url?: string | null): url is string {
  return typeof url === 'string' && url.startsWith(FSMEDIA_PREFIX);
}

export function parseFirestoreMediaUrl(
  urlOrPath?: string | null
): { projectId: string; mediaId: string } | null {
  if (!urlOrPath || typeof urlOrPath !== 'string') return null;

  if (urlOrPath.startsWith(FSMEDIA_PREFIX)) {
    const clean = urlOrPath.slice(FSMEDIA_PREFIX.length).split('?')[0].trim();
    const parts = clean.split('/').filter(Boolean);
    if (parts.length === 2) {
      return { projectId: parts[0], mediaId: parts[1] };
    }
    return null;
  }

  const pathMatch = urlOrPath.match(/^projects\/([^/]+)\/media\/([^/?#]+)/);
  if (pathMatch) {
    return { projectId: pathMatch[1], mediaId: pathMatch[2] };
  }

  return null;
}

export function toFirestoreMediaUrl(projectId: string, mediaId: string): string {
  return `${FSMEDIA_PREFIX}${projectId}/${mediaId}`;
}

export function primeMediaCache(url: string, dataUrl: string): void {
  if (!url || !dataUrl) return;
  setCachedMedia(url, dataUrl);
}

export function evictMediaCache(urlOrPath?: string | null): void {
  if (!urlOrPath) return;
  const parsed = parseFirestoreMediaUrl(urlOrPath);
  if (parsed) {
    deleteCachedMedia(toFirestoreMediaUrl(parsed.projectId, parsed.mediaId));
  }
  deleteCachedMedia(urlOrPath);
}

export async function resolveMediaUrl(url?: string | null): Promise<string | null> {
  if (!url) return null;
  if (!isFirestoreMediaUrl(url)) return url;

  const cached = getCachedMedia(url);
  if (cached) return cached;

  const existingInFlight = inFlightMediaMap.get(url);
  if (existingInFlight) return existingInFlight;

  const parsed = parseFirestoreMediaUrl(url);
  if (!parsed) return null;

  const promise = (async () => {
    try {
      const snap = await getDoc(doc(db, 'projects', parsed.projectId, 'media', parsed.mediaId));
      if (!snap.exists()) {
        return null;
      }
      const data = snap.data() as { dataUrl?: unknown };
      if (typeof data?.dataUrl === 'string' && data.dataUrl.startsWith('data:image/')) {
        setCachedMedia(url, data.dataUrl);
        return data.dataUrl;
      }
      return null;
    } catch (err) {
      console.warn('Could not resolve Firestore media asset:', parsed.mediaId, err);
      return null;
    } finally {
      inFlightMediaMap.delete(url);
    }
  })();

  inFlightMediaMap.set(url, promise);
  return promise;
}

export function useResolvedMediaUrl(src?: string | null): {
  resolvedSrc: string | undefined;
  isResolving: boolean;
  isMissing: boolean;
} {
  const normalized = src || '';
  const needsAsyncResolve = isFirestoreMediaUrl(normalized);
  const syncCached = needsAsyncResolve ? getCachedMedia(normalized) : undefined;

  const [asyncState, setAsyncState] = useState<{
    source: string;
    resolved: string | undefined;
    missing: boolean;
  }>(() => ({
    source: normalized,
    resolved: needsAsyncResolve ? syncCached : normalized || undefined,
    missing: false,
  }));

  useEffect(() => {
    if (!normalized) {
      setAsyncState({ source: '', resolved: undefined, missing: false });
      return;
    }

    if (!isFirestoreMediaUrl(normalized)) {
      setAsyncState({ source: normalized, resolved: normalized, missing: false });
      return;
    }

    const immediate = getCachedMedia(normalized);
    if (immediate) {
      setAsyncState({ source: normalized, resolved: immediate, missing: false });
      return;
    }

    let cancelled = false;
    setAsyncState({ source: normalized, resolved: undefined, missing: false });

    resolveMediaUrl(normalized).then((dataUrl) => {
      if (cancelled) return;
      if (dataUrl) {
        setAsyncState({ source: normalized, resolved: dataUrl, missing: false });
      } else {
        setAsyncState({ source: normalized, resolved: undefined, missing: true });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [normalized]);

  if (!normalized) {
    return { resolvedSrc: undefined, isResolving: false, isMissing: false };
  }

  if (!needsAsyncResolve) {
    return { resolvedSrc: normalized, isResolving: false, isMissing: false };
  }

  if (syncCached) {
    return { resolvedSrc: syncCached, isResolving: false, isMissing: false };
  }

  if (asyncState.source !== normalized) {
    return { resolvedSrc: undefined, isResolving: true, isMissing: false };
  }

  return {
    resolvedSrc: asyncState.resolved,
    isResolving: !asyncState.resolved && !asyncState.missing,
    isMissing: asyncState.missing,
  };
}
