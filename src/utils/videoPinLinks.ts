import { CommentPin, LayerVideoEntry, VideoRef, VideoSnapshot, WorkflowNode } from '../types/workflow';

export type NodeLayerKey = 'enfoque' | 'accion' | 'descripcion';

export interface LinkedVideoMatch {
  videoRef: VideoRef;
  videoKey: string;
  snapshot: VideoSnapshot;
}

export function getVideoRefKey(videoRef: VideoRef): string {
  return videoRef.id || videoRef.globalId;
}

export function normalizeLayerVideoEntry(entry: LayerVideoEntry | undefined): VideoRef[] {
  if (!entry) return [];
  if (Array.isArray(entry)) {
    return entry.filter(
      (item): item is VideoRef =>
        Boolean(item && typeof item === 'object' && typeof item.globalId === 'string' && item.globalId.length > 0)
    );
  }
  if (typeof entry === 'object' && typeof entry.globalId === 'string' && entry.globalId.length > 0) {
    return [entry];
  }
  return [];
}

export function getLayerVideos(
  videos: WorkflowNode['videos'] | null | undefined,
  layer: NodeLayerKey
): VideoRef[] {
  return normalizeLayerVideoEntry(videos?.[layer]);
}

export function setLayerVideos(
  videos: WorkflowNode['videos'] | null | undefined,
  layer: NodeLayerKey,
  nextList: VideoRef[]
): WorkflowNode['videos'] {
  return {
    enfoque: videos?.enfoque ?? null,
    accion: videos?.accion ?? null,
    descripcion: videos?.descripcion ?? null,
    [layer]: nextList,
  };
}

export function findLayerVideo(
  videos: WorkflowNode['videos'] | null | undefined,
  layer: NodeLayerKey,
  videoKey: string
): VideoRef | null {
  const list = getLayerVideos(videos, layer);
  return list.find((v) => getVideoRefKey(v) === videoKey || v.globalId === videoKey) || null;
}

export function addVideoToLayer(
  videos: WorkflowNode['videos'] | null | undefined,
  layer: NodeLayerKey,
  globalId: string
): { videos: WorkflowNode['videos']; addedVideo: VideoRef; alreadyExists: boolean } {
  const existingList = getLayerVideos(videos, layer);
  const existing = existingList.find((v) => v.globalId === globalId);
  if (existing) {
    return {
      videos: setLayerVideos(videos, layer, existingList),
      addedVideo: existing,
      alreadyExists: true,
    };
  }

  const newRef: VideoRef = {
    id: `vref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    globalId,
    snapshots: [],
  };

  return {
    videos: setLayerVideos(videos, layer, [...existingList, newRef]),
    addedVideo: newRef,
    alreadyExists: false,
  };
}

export function removeVideoFromLayer(params: {
  videos: WorkflowNode['videos'] | null | undefined;
  pins: CommentPin[];
  layer: NodeLayerKey;
  videoKey: string;
}): { videos: WorkflowNode['videos']; pins: CommentPin[] } {
  const { videos, pins, layer, videoKey } = params;
  const list = getLayerVideos(videos, layer);
  const target = list.find((v) => getVideoRefKey(v) === videoKey || v.globalId === videoKey);
  if (!target) {
    return {
      videos: setLayerVideos(videos, layer, list),
      pins,
    };
  }

  const targetKey = getVideoRefKey(target);
  const removedSnapshotIds = new Set((target.snapshots || []).map((s) => s.id));
  const nextList = list.filter((v) => v !== target);

  let pinsChanged = false;
  const nextPins = pins.map((pin) => {
    if (pin.type !== layer) return pin;
    const matchesVideo =
      pin.linkedVideoId === targetKey || pin.linkedVideoId === target.globalId;
    const matchesSnapshot =
      Boolean(pin.linkedVideoSnapshotId && removedSnapshotIds.has(pin.linkedVideoSnapshotId));
    if (matchesVideo || matchesSnapshot) {
      pinsChanged = true;
      return { ...pin, linkedVideoId: null, linkedVideoSnapshotId: null };
    }
    return pin;
  });

  return {
    videos: setLayerVideos(videos, layer, nextList),
    pins: pinsChanged ? nextPins : pins,
  };
}

export function formatVideoTimestamp(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalSec = Math.floor(safe);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  }
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export function hasSnapshotRange(snapshot: VideoSnapshot | null | undefined): boolean {
  if (!snapshot) return false;
  return (
    typeof snapshot.endTime === 'number' &&
    Number.isFinite(snapshot.endTime) &&
    snapshot.endTime > snapshot.time + 0.1
  );
}

export function isSnapshotLoopEnabled(snapshot: VideoSnapshot | null | undefined): boolean {
  if (!snapshot) return false;
  if (typeof snapshot.loop === 'boolean') return snapshot.loop;
  return hasSnapshotRange(snapshot);
}

export function formatSnapshotRange(snapshot: VideoSnapshot): string {
  if (hasSnapshotRange(snapshot) && typeof snapshot.endTime === 'number') {
    return `${formatVideoTimestamp(snapshot.time)} – ${formatVideoTimestamp(snapshot.endTime)}`;
  }
  return formatVideoTimestamp(snapshot.time);
}

export function parseVideoTimestamp(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = parseFloat(trimmed);
    return Number.isFinite(num) && num >= 0 ? Math.round(num * 10) / 10 : null;
  }

  const parts = trimmed.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3) return null;

  for (let i = 0; i < parts.length; i++) {
    const isLast = i === parts.length - 1;
    const validPart = isLast ? /^\d+(?:\.\d+)?$/.test(parts[i]) : /^\d+$/.test(parts[i]);
    if (!validPart) return null;
  }

  if (parts.length === 2) {
    const mins = parseInt(parts[0], 10);
    const secs = parseFloat(parts[1]);
    if (secs >= 60) return null;
    return Math.round((mins * 60 + secs) * 10) / 10;
  }

  const hours = parseInt(parts[0], 10);
  const mins = parseInt(parts[1], 10);
  const secs = parseFloat(parts[2]);
  if (mins >= 60 || secs >= 60) return null;
  return Math.round((hours * 3600 + mins * 60 + secs) * 10) / 10;
}

export function getLinkedPinForSnapshot(
  snapshot: VideoSnapshot,
  pins: CommentPin[],
  layer: NodeLayerKey,
  videoKey?: string
): CommentPin | null {
  if (snapshot.linkedPinId) {
    const direct = pins.find((p) => p.id === snapshot.linkedPinId && p.type === layer);
    if (direct) return direct;
  }
  return (
    pins.find(
      (p) =>
        p.type === layer &&
        p.linkedVideoSnapshotId === snapshot.id &&
        (!videoKey || !p.linkedVideoId || p.linkedVideoId === videoKey)
    ) || null
  );
}

export function getLinkedSnapshotForPin(
  pin: CommentPin,
  videoRef: VideoRef | null | undefined
): VideoSnapshot | null {
  const snaps = videoRef?.snapshots;
  if (!videoRef?.globalId || !Array.isArray(snaps) || snaps.length === 0) return null;

  const refKey = getVideoRefKey(videoRef);
  const videoMatches = !pin.linkedVideoId || pin.linkedVideoId === refKey || pin.linkedVideoId === videoRef.globalId;

  if (pin.linkedVideoSnapshotId && videoMatches) {
    const direct = snaps.find((s) => s.id === pin.linkedVideoSnapshotId);
    if (direct) return direct;
  }
  return snaps.find((s) => s.linkedPinId === pin.id) || null;
}

export function getLinkedVideoAndSnapshotForPin(
  pin: CommentPin,
  videos: WorkflowNode['videos'] | null | undefined
): LinkedVideoMatch | null {
  const layerVideos = getLayerVideos(videos, pin.type);
  if (layerVideos.length === 0) return null;

  if (pin.linkedVideoId) {
    const preferred = layerVideos.find(
      (v) => getVideoRefKey(v) === pin.linkedVideoId || v.globalId === pin.linkedVideoId
    );
    if (preferred) {
      const snap = getLinkedSnapshotForPin(pin, preferred);
      if (snap) {
        return { videoRef: preferred, videoKey: getVideoRefKey(preferred), snapshot: snap };
      }
    }
  }

  for (const videoRef of layerVideos) {
    const snap = getLinkedSnapshotForPin(pin, videoRef);
    if (snap) {
      return { videoRef, videoKey: getVideoRefKey(videoRef), snapshot: snap };
    }
  }

  return null;
}

export function syncLayerVideoSnapshotPinLink(params: {
  pins: CommentPin[];
  videos: WorkflowNode['videos'] | null | undefined;
  layer: NodeLayerKey;
  videoKey: string;
  snapshotId: string;
  pinId: string | null;
}): { pins: CommentPin[]; videos: WorkflowNode['videos'] } {
  const { pins, videos, layer, videoKey, snapshotId, pinId } = params;
  const layerVideos = getLayerVideos(videos, layer);

  const targetVideo = layerVideos.find(
    (v) => getVideoRefKey(v) === videoKey || v.globalId === videoKey
  );
  if (!targetVideo) {
    return { pins, videos: setLayerVideos(videos, layer, layerVideos) };
  }

  const resolvedVideoKey = getVideoRefKey(targetVideo);
  const targetPinExists = pinId
    ? pins.some((p) => p.id === pinId && p.type === layer)
    : false;
  const resolvedPinId = targetPinExists ? pinId : null;

  const nextLayerVideos = layerVideos.map((v) => {
    const isTargetVideo = v === targetVideo;
    const nextSnapshots = (v.snapshots || []).map((snap) => {
      if (isTargetVideo && snap.id === snapshotId) {
        return { ...snap, linkedPinId: resolvedPinId };
      }
      if (resolvedPinId && snap.linkedPinId === resolvedPinId) {
        return { ...snap, linkedPinId: null };
      }
      return snap;
    });
    return { ...v, snapshots: nextSnapshots };
  });

  const nextPins = pins.map((pin) => {
    if (pin.type !== layer) return pin;
    if (resolvedPinId && pin.id === resolvedPinId) {
      return {
        ...pin,
        linkedVideoId: resolvedVideoKey,
        linkedVideoSnapshotId: snapshotId,
      };
    }
    const pointedToTargetSnap =
      pin.linkedVideoSnapshotId === snapshotId &&
      (!pin.linkedVideoId ||
        pin.linkedVideoId === resolvedVideoKey ||
        pin.linkedVideoId === targetVideo.globalId);
    if (pointedToTargetSnap) {
      return { ...pin, linkedVideoId: null, linkedVideoSnapshotId: null };
    }
    return pin;
  });

  return {
    pins: nextPins,
    videos: setLayerVideos(videos, layer, nextLayerVideos),
  };
}

export function unlinkPinFromLayerVideos(params: {
  pins: CommentPin[];
  videos: WorkflowNode['videos'] | null | undefined;
  pinId: string;
  layer: NodeLayerKey;
}): { pins: CommentPin[]; videos: WorkflowNode['videos'] } {
  const { pins, videos, pinId, layer } = params;
  const targetPin = pins.find((p) => p.id === pinId);
  const layerVideos = getLayerVideos(videos, layer);

  const nextLayerVideos = layerVideos.map((v) => {
    const refKey = getVideoRefKey(v);
    const nextSnapshots = (v.snapshots || []).map((snap) => {
      const matchesBySnap = snap.linkedPinId === pinId;
      const matchesByPin =
        targetPin &&
        targetPin.linkedVideoSnapshotId === snap.id &&
        (!targetPin.linkedVideoId ||
          targetPin.linkedVideoId === refKey ||
          targetPin.linkedVideoId === v.globalId);
      if (matchesBySnap || matchesByPin) {
        return { ...snap, linkedPinId: null };
      }
      return snap;
    });
    return { ...v, snapshots: nextSnapshots };
  });

  const nextPins = pins.map((pin) =>
    pin.id === pinId ? { ...pin, linkedVideoId: null, linkedVideoSnapshotId: null } : pin
  );

  return {
    pins: nextPins,
    videos: setLayerVideos(videos, layer, nextLayerVideos),
  };
}

export function createSnapshotAndLinkPin(params: {
  pins: CommentPin[];
  videos: WorkflowNode['videos'] | null | undefined;
  layer: NodeLayerKey;
  videoKey: string;
  time: number;
  comment: string;
  pinId: string;
}): { pins: CommentPin[]; videos: WorkflowNode['videos']; snapshot: VideoSnapshot | null } {
  const { pins, videos, layer, videoKey, time, comment, pinId } = params;
  const layerVideos = getLayerVideos(videos, layer);
  const targetVideo = layerVideos.find(
    (v) => getVideoRefKey(v) === videoKey || v.globalId === videoKey
  );
  if (!targetVideo) {
    return { pins, videos: setLayerVideos(videos, layer, layerVideos), snapshot: null };
  }

  const resolvedVideoKey = getVideoRefKey(targetVideo);
  const newSnap: VideoSnapshot = {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    time: Math.round(Math.max(0, time) * 10) / 10,
    comment,
    linkedPinId: pinId,
  };

  const nextLayerVideos = layerVideos.map((v) => {
    const cleaned = (v.snapshots || []).map((s) =>
      s.linkedPinId === pinId ? { ...s, linkedPinId: null } : s
    );
    if (v === targetVideo) {
      return {
        ...v,
        snapshots: [...cleaned, newSnap].sort((a, b) => a.time - b.time),
      };
    }
    return { ...v, snapshots: cleaned };
  });

  const nextPins = pins.map((pin) =>
    pin.id === pinId
      ? {
          ...pin,
          linkedVideoId: resolvedVideoKey,
          linkedVideoSnapshotId: newSnap.id,
        }
      : pin
  );

  return {
    pins: nextPins,
    videos: setLayerVideos(videos, layer, nextLayerVideos),
    snapshot: newSnap,
  };
}

export function updateLayerVideoSnapshots(params: {
  pins: CommentPin[];
  videos: WorkflowNode['videos'] | null | undefined;
  layer: NodeLayerKey;
  videoKey: string;
  snapshots: VideoSnapshot[];
}): { pins: CommentPin[]; videos: WorkflowNode['videos'] } {
  const { pins, videos, layer, videoKey, snapshots } = params;
  const layerVideos = getLayerVideos(videos, layer);
  const targetVideo = layerVideos.find(
    (v) => getVideoRefKey(v) === videoKey || v.globalId === videoKey
  );
  if (!targetVideo) {
    return { pins, videos: setLayerVideos(videos, layer, layerVideos) };
  }

  const targetKey = getVideoRefKey(targetVideo);
  const prevSnapIds = new Set((targetVideo.snapshots || []).map((s) => s.id));
  const remainingIds = new Set(snapshots.map((s) => s.id));

  const nextLayerVideos = layerVideos.map((v) =>
    v === targetVideo ? { ...v, snapshots } : v
  );

  let pinsChanged = false;
  const nextPins = pins.map((pin) => {
    if (pin.type !== layer || !pin.linkedVideoSnapshotId) return pin;
    const belongsToTarget =
      pin.linkedVideoId === targetKey ||
      pin.linkedVideoId === targetVideo.globalId ||
      (!pin.linkedVideoId && prevSnapIds.has(pin.linkedVideoSnapshotId));
    if (belongsToTarget && !remainingIds.has(pin.linkedVideoSnapshotId)) {
      pinsChanged = true;
      return { ...pin, linkedVideoId: null, linkedVideoSnapshotId: null };
    }
    return pin;
  });

  return {
    videos: setLayerVideos(videos, layer, nextLayerVideos),
    pins: pinsChanged ? nextPins : pins,
  };
}

export function unlinkDeletedPinFromVideos(
  videos: WorkflowNode['videos'] | null | undefined,
  deletedPin: CommentPin
): WorkflowNode['videos'] {
  const layer = deletedPin.type;
  const list = getLayerVideos(videos, layer);
  if (list.length === 0) {
    return videos || { enfoque: null, accion: null, descripcion: null };
  }

  let changed = false;
  const nextList = list.map((v) => {
    const nextSnapshots = (v.snapshots || []).map((snap) => {
      if (snap.linkedPinId === deletedPin.id) {
        changed = true;
        return { ...snap, linkedPinId: null };
      }
      return snap;
    });
    return changed ? { ...v, snapshots: nextSnapshots } : v;
  });

  if (!changed) {
    return videos || { enfoque: null, accion: null, descripcion: null };
  }
  return setLayerVideos(videos, layer, nextList);
}

export function clearAllLinkedPinsFromVideos(
  videos: WorkflowNode['videos'] | null | undefined
): WorkflowNode['videos'] {
  const cleanLayer = (layer: NodeLayerKey): VideoRef[] =>
    getLayerVideos(videos, layer).map((v) => ({
      ...v,
      snapshots: (v.snapshots || []).map((s) => (s.linkedPinId ? { ...s, linkedPinId: null } : s)),
    }));

  return {
    enfoque: cleanLayer('enfoque'),
    accion: cleanLayer('accion'),
    descripcion: cleanLayer('descripcion'),
  };
}

export function updateLayerVideoSnapshotLoop(params: {
  videos: WorkflowNode['videos'] | null | undefined;
  layer: NodeLayerKey;
  videoKey: string;
  snapshotId: string;
  loop: boolean;
}): WorkflowNode['videos'] {
  const { videos, layer, videoKey, snapshotId, loop } = params;
  const layerVideos = getLayerVideos(videos, layer);
  const targetVideo = layerVideos.find(
    (v) => getVideoRefKey(v) === videoKey || v.globalId === videoKey
  );
  if (!targetVideo) {
    return setLayerVideos(videos, layer, layerVideos);
  }

  const nextLayerVideos = layerVideos.map((v) => {
    if (v !== targetVideo) return v;
    return {
      ...v,
      snapshots: (v.snapshots || []).map((snap) =>
        snap.id === snapshotId ? { ...snap, loop } : snap
      ),
    };
  });

  return setLayerVideos(videos, layer, nextLayerVideos);
}
