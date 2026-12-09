import React, { useEffect, useRef, useState } from 'react';
import { CommentPin, DrawingElement, GlobalVideo, WorkflowNode } from '../../types/workflow';
import { ExternalLink, Link2, Play, Repeat, Unlink, Video, X } from 'lucide-react';
import { DrawingToolsBar } from './DrawingToolsBar';
import { ResolvedImg } from '../ResolvedImg';
import { VideoRangePreviewPlayer } from '../VideoRangePreviewPlayer';
import { resolveMediaUrl } from '../../services/mediaCache';
import { useLanguage } from '../../hooks/useLanguage';
import {
  NodeLayerKey,
  createSnapshotAndLinkPin,
  formatSnapshotRange,
  getLayerVideos,
  getLinkedVideoAndSnapshotForPin,
  getVideoRefKey,
  isSnapshotLoopEnabled,
  parseVideoTimestamp,
  syncLayerVideoSnapshotPinLink,
  unlinkPinFromLayerVideos,
  updateLayerVideoSnapshotLoop,
} from '../../utils/videoPinLinks';
import {
  DrawingToolType,
  SvgPoint,
  buildArrowPath,
  buildEllipsePath,
  buildFreehandPath,
  buildLinePath,
  buildMeasureData,
  buildPreviewPathForTool,
  buildRectPath,
  getMeasurePointsFromDrawing,
} from '../../utils/drawingTools';

interface PinningModalProps {
  node: WorkflowNode;
  globalVideos: GlobalVideo[];
  currentUserName: string;
  isReadOnly: boolean;
  onClose: () => void;
  onUpdateNode: (nodeId: string, updates: Partial<WorkflowNode>) => void;
  onRequestReplaceImage: () => void;
  onOpenVideoAtTimestamp?: (layer: NodeLayerKey, videoKey: string, seekTime: number) => void;
}

const LAYER_COLORS = {
  enfoque: '#2563eb',
  accion: '#f97316',
  descripcion: '#10b981',
};

const DEFAULT_FIGURE_BBOX = { x: -60, y: -60, width: 120, height: 120, cx: 0, cy: 0, radius: 60 };
const FIGURE_BBOX_CACHE = new Map<string, typeof DEFAULT_FIGURE_BBOX>();
const MAX_BBOX_CACHE = 400;

export const getFigureBBox = (fig: DrawingElement | undefined) => {
  if (!fig || !fig.d) return DEFAULT_FIGURE_BBOX;
  const cached = FIGURE_BBOX_CACHE.get(fig.d);
  if (cached) return cached;

  const matches = fig.d.match(/[-+]?(?:\d*\.\d+|\d+)/g);
  if (!matches || matches.length < 2) {
    return DEFAULT_FIGURE_BBOX;
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < matches.length - 1; i += 2) {
    const x = parseFloat(matches[i]);
    const y = parseFloat(matches[i + 1]);
    if (!isNaN(x) && !isNaN(y)) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (minX === Infinity || maxX === -Infinity || minY === Infinity || maxY === -Infinity) {
    return DEFAULT_FIGURE_BBOX;
  }
  const pad = 12;
  const w = Math.max(30, maxX - minX);
  const h = Math.max(30, maxY - minY);
  const x = minX - pad;
  const y = minY - pad;
  const width = w + pad * 2;
  const height = h + pad * 2;
  const cx = minX + w / 2;
  const cy = minY + h / 2;
  const radius = Math.max(30, Math.sqrt((w / 2) * (w / 2) + (h / 2) * (h / 2)));
  const result = { x, y, width, height, cx, cy, radius };
  if (FIGURE_BBOX_CACHE.size >= MAX_BBOX_CACHE) {
    const oldestKey = FIGURE_BBOX_CACHE.keys().next().value;
    if (oldestKey !== undefined) FIGURE_BBOX_CACHE.delete(oldestKey);
  }
  FIGURE_BBOX_CACHE.set(fig.d, result);
  return result;
};

export const PinningModal: React.FC<PinningModalProps> = ({
  node,
  globalVideos,
  currentUserName,
  isReadOnly,
  onClose,
  onUpdateNode,
  onRequestReplaceImage,
  onOpenVideoAtTimestamp,
}) => {
  const { t, tColumn } = useLanguage();
  const [activeLayer, setActiveLayer] = useState<NodeLayerKey>('enfoque');
  const [activeTool, setActiveTool] = useState<DrawingToolType>('none');
  const [pencilThickness, setPencilThickness] = useState(4);
  const [strokeColor, setStrokeColor] = useState<string>(LAYER_COLORS.enfoque);
  const [figureMenuOpen, setFigureMenuOpen] = useState(false);

  // Pin creation popup state
  const [popupPos, setPopupPos] = useState<{ x: number; y: number; pctX: number; pctY: number } | null>(null);
  const [popupText, setPopupText] = useState('');
  const [popupSelectedVideoKey, setPopupSelectedVideoKey] = useState<string>('');
  const [popupSelectedSnapshotId, setPopupSelectedSnapshotId] = useState<string>('');
  const [popupNewTimestamp, setPopupNewTimestamp] = useState<string>('0:00');
  const [popupNewMarkNote, setPopupNewMarkNote] = useState<string>('');
  const [popupTimestampError, setPopupTimestampError] = useState<string | null>(null);

  // Existing pin video-link edit popover state
  const [editingLinkPin, setEditingLinkPin] = useState<{ pinId: string; x: number; y: number } | null>(null);
  const [editLinkSelectedVideoKey, setEditLinkSelectedVideoKey] = useState<string>('');
  const [editLinkSnapshotId, setEditLinkSnapshotId] = useState<string>('');
  const [editLinkNewTimestamp, setEditLinkNewTimestamp] = useState<string>('0:00');
  const [editLinkNewMarkNote, setEditLinkNewMarkNote] = useState<string>('');
  const [editLinkError, setEditLinkError] = useState<string | null>(null);

  // Hover tooltip / roll-over video preview state for pins
  const [hoveredPin, setHoveredPin] = useState<{
    pinId: string;
    x: number;
    y: number;
    pinBottomY: number;
  } | null>(null);
  const [previewLoopOverrides, setPreviewLoopOverrides] = useState<Record<string, boolean>>({});
  const hoverCloseTimerRef = useRef<number | null>(null);

  const cancelHoverClose = () => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  };

  const scheduleHoverClose = () => {
    cancelHoverClose();
    hoverCloseTimerRef.current = window.setTimeout(() => {
      setHoveredPin(null);
      hoverCloseTimerRef.current = null;
    }, 240);
  };

  useEffect(() => {
    return () => {
      if (hoverCloseTimerRef.current !== null) {
        window.clearTimeout(hoverCloseTimerRef.current);
      }
    };
  }, []);

  // Drawing path / drag-shape state
  const [isDrawingPath, setIsDrawingPath] = useState(false);
  const [currentPathPoints, setCurrentPathPoints] = useState<SvgPoint[]>([]);
  const [dragStartPoint, setDragStartPoint] = useState<SvgPoint | null>(null);
  const [dragCurrentPoint, setDragCurrentPoint] = useState<SvgPoint | null>(null);
  const [tempMeasureDrawing, setTempMeasureDrawing] = useState<DrawingElement | null>(null);

  // Figure manipulation state
  const [activeFigureId, setActiveFigureId] = useState<string | null>(null);
  const [manipAction, setManipAction] = useState<'move' | 'rotate' | 'scale' | null>(null);
  const [startManipCoords, setStartManipCoords] = useState<{ x: number; y: number } | null>(null);

  // Pin dragging state
  const [draggingPinId, setDraggingPinId] = useState<string | null>(null);

  // Local state for smooth, unthrottled real-time rendering
  const [pins, setPins] = useState<CommentPin[]>(node.pins || []);
  const [drawings, setDrawings] = useState<DrawingElement[]>(node.drawings || []);

  // Image dimensions state to eliminate viewBox coordinate shifts
  const [imageDims, setImageDims] = useState<{ width: number; height: number }>({
    width: node.imageWidth || 0,
    height: node.imageHeight || 0,
  });
  const [imageLoadError, setImageLoadError] = useState(false);

  useEffect(() => {
    setImageLoadError(false);
  }, [node.image]);

  const initialTransformRef = useRef<{
    x: number;
    y: number;
    rotate: number;
    scale: number;
    cx: number;
    cy: number;
  } | null>(null);
  const initialDistRef = useRef<number>(1);
  const initialAngleRef = useRef<number>(0);
  const suppressPinClickRef = useRef<boolean>(false);
  const pinPointerDownRef = useRef<{
    pinId: string;
    clientX: number;
    clientY: number;
    moved: boolean;
    rectX: number;
    rectY: number;
  } | null>(null);

  const pinDragRectRef = useRef<DOMRect | null>(null);
  const pointerMoveRafRef = useRef<number | null>(null);
  const pendingFreehandPtsRef = useRef<SvgPoint[]>([]);
  const pendingPointerPosRef = useRef<{ clientX: number; clientY: number } | null>(null);

  useEffect(() => {
    return () => {
      if (pointerMoveRafRef.current !== null) {
        cancelAnimationFrame(pointerMoveRafRef.current);
        pointerMoveRafRef.current = null;
      }
    };
  }, []);

  const activeLayerVideos = getLayerVideos(node.videos, activeLayer);
  const hasActiveLayerVideos = activeLayerVideos.length > 0;
  const getVideoTitleByGlobalId = (globalId: string) =>
    globalVideos.find((g) => g.id === globalId)?.name || t('dashboard.videoRef');

  // Preload image dimensions immediately so viewBox is stable from frame 0 (resolving fsmedia:// safely)
  useEffect(() => {
    if (!node.image) return;
    let cancelled = false;
    resolveMediaUrl(node.image).then((resolved) => {
      if (cancelled || !resolved) return;
      const img = new Image();
      const onDims = () => {
        if (cancelled) return;
        if (img.naturalWidth && img.naturalHeight) {
          setImageDims({ width: img.naturalWidth, height: img.naturalHeight });
          if (node.imageWidth !== img.naturalWidth || node.imageHeight !== img.naturalHeight) {
            onUpdateNode(node.id, {
              imageWidth: img.naturalWidth,
              imageHeight: img.naturalHeight,
            });
          }
        }
      };
      img.onload = onDims;
      img.src = resolved;
      if (img.complete && img.naturalWidth) {
        onDims();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [node.image, node.id]);

  useEffect(() => {
    if (node.pins && !draggingPinId) {
      setPins(node.pins);
    }
  }, [node.pins, draggingPinId]);

  useEffect(() => {
    if (node.drawings && !manipAction && !isDrawingPath) {
      setDrawings(node.drawings);
    }
  }, [node.drawings, manipAction, isDrawingPath]);

  const imageWrapperRef = useRef<HTMLDivElement>(null);
  const svgOverlayRef = useRef<SVGSVGElement>(null);
  const fullSizeImageRef = useRef<HTMLImageElement>(null);

  const getSVGPoint = (clientX: number, clientY: number) => {
    if (!svgOverlayRef.current) return { x: 0, y: 0 };
    const pt = svgOverlayRef.current.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svgOverlayRef.current.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    return pt.matrixTransform(ctm.inverse());
  };

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth, naturalHeight } = e.currentTarget;
    if (naturalWidth && naturalHeight) {
      setImageDims({ width: naturalWidth, height: naturalHeight });
      if (node.imageWidth !== naturalWidth || node.imageHeight !== naturalHeight) {
        onUpdateNode(node.id, {
          imageWidth: naturalWidth,
          imageHeight: naturalHeight,
        });
      }
    }
  };

  const vbWidth = imageDims.width || fullSizeImageRef.current?.naturalWidth || 800;
  const vbHeight = imageDims.height || fullSizeImageRef.current?.naturalHeight || 600;
  const svgUnit = Math.max(1, Math.max(vbWidth, vbHeight) / 900);

  // Helper to detect and scale legacy drawings made when viewBox was 800x600
  const getScalePrefix = (draw: DrawingElement) => {
    let baseW = draw.baseWidth;
    let baseH = draw.baseHeight;

    if (!baseW || !baseH) {
      const bbox = getFigureBBox(draw);
      const maxX = Math.max(bbox.x + bbox.width, (draw.transform?.x || 0) + bbox.cx);
      const maxY = Math.max(bbox.y + bbox.height, (draw.transform?.y || 0) + bbox.cy);

      if (vbWidth > 950 && maxX <= 850 && maxY <= 650) {
        baseW = 800;
        baseH = 600;
      } else {
        baseW = vbWidth;
        baseH = vbHeight;
      }
    }

    const sx = baseW > 0 ? vbWidth / baseW : 1;
    const sy = baseH > 0 ? vbHeight / baseH : 1;

    if (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001) {
      return `scale(${sx}, ${sy}) `;
    }
    return '';
  };

  // Image wrapper click: create pin if tool is none and not just dragging
  const handleImageClick = (e: React.MouseEvent) => {
    if (activeTool !== 'none' || isReadOnly) return;

    if (suppressPinClickRef.current || manipAction || draggingPinId) {
      suppressPinClickRef.current = false;
      return;
    }

    const target = e.target as HTMLElement;
    if (target.closest('.comment-pin, #manipulatorGroup, [data-drawing], .manipulator-handle')) {
      return;
    }

    if (hoveredPin) {
      cancelHoverClose();
      setHoveredPin(null);
    }

    if (editingLinkPin) {
      setEditingLinkPin(null);
      return;
    }

    // Deselect figure when clicking canvas
    if (activeFigureId) {
      setActiveFigureId(null);
      return;
    }

    if (!imageWrapperRef.current) return;
    const rect = imageWrapperRef.current.getBoundingClientRect();
    const pctX = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    const pctY = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));

    setPopupPos({ x: e.clientX, y: e.clientY, pctX, pctY });
    setPopupText('');
    setPopupSelectedVideoKey(activeLayerVideos[0] ? getVideoRefKey(activeLayerVideos[0]) : '');
    setPopupSelectedSnapshotId('');
    setPopupNewTimestamp('0:00');
    setPopupNewMarkNote('');
    setPopupTimestampError(null);
  };

  const openExistingPinLinkPopover = (pin: CommentPin, x: number, y: number) => {
    if (isReadOnly || !hasActiveLayerVideos) return;
    const currentMatch = getLinkedVideoAndSnapshotForPin(pin, node.videos);
    cancelHoverClose();
    setHoveredPin(null);
    setPopupPos(null);
    setEditingLinkPin({ pinId: pin.id, x, y });
    setEditLinkSelectedVideoKey(
      currentMatch?.videoKey || (activeLayerVideos[0] ? getVideoRefKey(activeLayerVideos[0]) : '')
    );
    setEditLinkSnapshotId(currentMatch?.snapshot.id || '');
    setEditLinkNewTimestamp('0:00');
    setEditLinkNewMarkNote('');
    setEditLinkError(null);
  };

  const handleSavePin = () => {
    if (!popupPos || !popupText.trim()) return;

    const nextCounter = (node.pinCounter || 0) + 1;
    const newPin: CommentPin = {
      id: `pin-${node.id}-${nextCounter}`,
      num: nextCounter,
      type: activeLayer,
      text: popupText.trim(),
      author: currentUserName,
      x: popupPos.pctX,
      y: popupPos.pctY,
      replies: [],
      review: false,
      done: false,
      edited: false,
      linkedVideoId: null,
      linkedVideoSnapshotId: null,
    };

    const selectedVideoKey =
      popupSelectedVideoKey || (activeLayerVideos[0] ? getVideoRefKey(activeLayerVideos[0]) : '');

    if (hasActiveLayerVideos && selectedVideoKey && popupSelectedSnapshotId) {
      const basePins = [...pins, newPin];
      if (popupSelectedSnapshotId === '__new__') {
        const parsedTime = parseVideoTimestamp(popupNewTimestamp);
        if (parsedTime === null) {
          setPopupTimestampError(t('pinning.invalidTimestamp'));
          return;
        }
        const { pins: syncedPins, videos: syncedVideos } = createSnapshotAndLinkPin({
          pins: basePins,
          videos: node.videos,
          layer: activeLayer,
          videoKey: selectedVideoKey,
          time: parsedTime,
          comment: popupNewMarkNote.trim() || newPin.text,
          pinId: newPin.id,
        });
        setPins(syncedPins);
        onUpdateNode(node.id, {
          pins: syncedPins,
          pinCounter: nextCounter,
          videos: syncedVideos,
        });
      } else {
        const { pins: syncedPins, videos: syncedVideos } = syncLayerVideoSnapshotPinLink({
          pins: basePins,
          videos: node.videos,
          layer: activeLayer,
          videoKey: selectedVideoKey,
          snapshotId: popupSelectedSnapshotId,
          pinId: newPin.id,
        });
        setPins(syncedPins);
        onUpdateNode(node.id, {
          pins: syncedPins,
          pinCounter: nextCounter,
          videos: syncedVideos,
        });
      }
    } else {
      const nextPins = [...pins, newPin];
      setPins(nextPins);
      onUpdateNode(node.id, {
        pins: nextPins,
        pinCounter: nextCounter,
      });
    }

    setPopupPos(null);
    setPopupText('');
    setPopupSelectedSnapshotId('');
    setPopupNewTimestamp('0:00');
    setPopupNewMarkNote('');
    setPopupTimestampError(null);
  };

  const handleSaveExistingPinLink = () => {
    if (!editingLinkPin || !hasActiveLayerVideos) return;
    const targetPin = pins.find((p) => p.id === editingLinkPin.pinId);
    if (!targetPin) {
      setEditingLinkPin(null);
      return;
    }

    if (!editLinkSnapshotId) {
      const { pins: nextPins, videos: nextVideos } = unlinkPinFromLayerVideos({
        pins,
        videos: node.videos,
        pinId: targetPin.id,
        layer: activeLayer,
      });
      setPins(nextPins);
      onUpdateNode(node.id, { pins: nextPins, videos: nextVideos });
      setEditingLinkPin(null);
      return;
    }

    const selectedVideoKey =
      editLinkSelectedVideoKey ||
      (activeLayerVideos[0] ? getVideoRefKey(activeLayerVideos[0]) : '');
    if (!selectedVideoKey) {
      setEditingLinkPin(null);
      return;
    }

    if (editLinkSnapshotId === '__new__') {
      const parsedTime = parseVideoTimestamp(editLinkNewTimestamp);
      if (parsedTime === null) {
        setEditLinkError(t('pinning.invalidTimestamp'));
        return;
      }
      const { pins: nextPins, videos: nextVideos } = createSnapshotAndLinkPin({
        pins,
        videos: node.videos,
        layer: activeLayer,
        videoKey: selectedVideoKey,
        time: parsedTime,
        comment: editLinkNewMarkNote.trim() || targetPin.text,
        pinId: targetPin.id,
      });
      setPins(nextPins);
      onUpdateNode(node.id, { pins: nextPins, videos: nextVideos });
      setEditingLinkPin(null);
      return;
    }

    const { pins: syncedPins, videos: syncedVideos } = syncLayerVideoSnapshotPinLink({
      pins,
      videos: node.videos,
      layer: activeLayer,
      videoKey: selectedVideoKey,
      snapshotId: editLinkSnapshotId,
      pinId: targetPin.id,
    });
    setPins(syncedPins);
    onUpdateNode(node.id, { pins: syncedPins, videos: syncedVideos });
    setEditingLinkPin(null);
  };

  // Spawn Figure Stamp
  const spawnFigure = (shape: string) => {
    const cx = vbWidth / 2;
    const cy = vbHeight / 2;
    const color = LAYER_COLORS[activeLayer];
    const drawId = `fig-${Date.now()}`;

    let pathD = '';
    if (shape === 'square') {
      pathD = 'M -50 -50 L 50 -50 L 50 50 L -50 50 Z';
    } else if (shape === 'circle') {
      pathD = 'M 0 -50 C 27 -50, 50 -27, 50 0 C 50 27, 27 50, 0 50 C -27 50, -50 27, -50 0 C -50 -27, -27 -50, 0 -50 Z';
    } else if (shape === 'arrow') {
      pathD = 'M -30 -15 L 10 -15 L 10 -30 L 40 0 L 10 30 L 10 15 L -30 15 Z';
    } else if (shape === 'line-arrow') {
      pathD = 'M -40 0 L 30 0 M 15 -15 L 40 0 L 15 15';
    } else if (shape === 'speaker') {
      pathD = 'M 0 -10 L 0 10 L 15 20 L 15 -20 Z M -10 -10 L 0 -10 L 0 10 L -10 10 Z M 22 -10 Q 30 0 22 10 M 28 -20 Q 45 0 28 20';
    } else if (shape === 'zoom-in') {
      pathD = 'M -20 -20 L -30 -30 M -30 -30 L -15 -30 M -30 -30 L -30 -15 M 20 -20 L 30 -30 M 30 -30 L 15 -30 M 30 -30 L 30 -15 M -20 20 L -30 30 M -30 30 L -15 30 M -30 30 L -30 15 M 20 20 L 30 30 M 30 30 L 15 30 M 30 30 L 30 15';
    } else if (shape === 'zoom-out') {
      pathD = 'M -30 -30 L -20 -20 M -20 -20 L -35 -20 M -20 -20 L -20 -35 M 30 -30 L 20 -20 M 20 -20 L 35 -20 M 20 -20 L 20 -35 M -30 30 L -20 20 M -20 20 L -35 20 M -20 20 L -20 35 M 30 30 L 20 20 M 20 20 L 35 20 M 20 20 L 20 35';
    } else if (shape === 'hand-cube') {
      pathD = 'M -15 0 L 0 -10 L 15 0 L 0 10 Z M -15 0 L -15 15 L 0 25 L 0 10 M 15 0 L 15 15 L 0 25 M 5 20 L 5 8 A 4 4 0 0 1 13 8 L 13 25 M 13 15 A 4 4 0 0 1 20 15 L 20 28 M 20 18 A 4 4 0 0 1 27 18 L 27 30 M 27 22 A 4 4 0 0 1 34 22 L 34 35 A 15 15 0 0 1 5 35 Z';
    } else if (shape === 'human-circle') {
      pathD = 'M -25 35 A 25 8 0 1 0 25 35 A 25 8 0 1 0 -25 35 M 0 -25 A 7 7 0 1 0 0 -39 A 7 7 0 1 0 0 -25 M 0 -25 L 0 10 M -15 -10 L 15 -10 M 0 10 L -10 32 M 0 10 L 10 32';
    }

    const newFig: DrawingElement = {
      id: drawId,
      layer: activeLayer,
      type: 'figure',
      shape,
      d: pathD,
      stroke: strokeColor || color,
      baseWidth: vbWidth,
      baseHeight: vbHeight,
      transform: { x: cx, y: cy, scale: 1, rotate: 0, cx: 0, cy: 0 },
    };

    const next = [...drawings, newFig];
    setDrawings(next);
    onUpdateNode(node.id, { drawings: next });
    setActiveFigureId(drawId);
    setActiveTool('none');
    setFigureMenuOpen(false);
  };

  const deleteDrawing = (id: string) => {
    const next = drawings.filter((d) => d.id !== id);
    setDrawings(next);
    onUpdateNode(node.id, { drawings: next });
    if (activeFigureId === id) setActiveFigureId(null);
  };

  const handleUndoLastDrawing = () => {
    if (isReadOnly) return;
    let lastIdx = -1;
    for (let i = drawings.length - 1; i >= 0; i--) {
      if (drawings[i].layer === activeLayer) {
        lastIdx = i;
        break;
      }
    }
    if (lastIdx === -1) return;
    const removed = drawings[lastIdx];
    const next = drawings.filter((_, idx) => idx !== lastIdx);
    setDrawings(next);
    onUpdateNode(node.id, { drawings: next });
    if (activeFigureId === removed.id) setActiveFigureId(null);
  };

  // Start manipulation of active figure / path
  const startAction = (
    action: 'move' | 'rotate' | 'scale',
    clientX: number,
    clientY: number,
    fig: DrawingElement
  ) => {
    suppressPinClickRef.current = true;
    const pt = getSVGPoint(clientX, clientY);
    const bbox = getFigureBBox(fig);
    const originX = fig.type === 'figure' ? 0 : bbox.cx;
    const originY = fig.type === 'figure' ? 0 : bbox.cy;
    const currentTx = fig.transform?.x ?? 0;
    const currentTy = fig.transform?.y ?? 0;
    const currentRot = fig.transform?.rotate ?? 0;
    const currentScale = fig.transform?.scale ?? 1;

    const objCenterX = currentTx + originX;
    const objCenterY = currentTy + originY;
    const dx = pt.x - objCenterX;
    const dy = pt.y - objCenterY;

    setManipAction(action);
    setStartManipCoords(pt);
    initialTransformRef.current = {
      x: currentTx,
      y: currentTy,
      rotate: currentRot,
      scale: currentScale,
      cx: originX,
      cy: originY,
    };
    initialDistRef.current = Math.max(10, Math.sqrt(dx * dx + dy * dy));
    initialAngleRef.current = Math.atan2(dy, dx) * (180 / Math.PI);
  };

  // SVG drawing & drag-shape mouse events
  const isDragShapeTool = (t: DrawingToolType) =>
    t === 'line' || t === 'arrow' || t === 'rect' || t === 'ellipse' || t === 'measure';

  const handlePointerDownSVG = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (activeTool === 'eraser' || activeTool === 'none' || activeTool === 'figure') return;
    if (isReadOnly && activeTool !== 'measure') return;

    const pt = getSVGPoint(e.clientX, e.clientY);
    setActiveFigureId(null);
    setFigureMenuOpen(false);
    setTempMeasureDrawing(null);

    if (activeTool === 'pencil' || activeTool === 'highlighter') {
      setIsDrawingPath(true);
      setCurrentPathPoints([pt]);
      return;
    }

    if (isDragShapeTool(activeTool)) {
      setIsDrawingPath(true);
      setDragStartPoint(pt);
      setDragCurrentPoint(pt);
      return;
    }
  };

  const flushPointerMoveSVG = () => {
    pointerMoveRafRef.current = null;

    if (isDrawingPath && (activeTool === 'pencil' || activeTool === 'highlighter')) {
      const queued = pendingFreehandPtsRef.current;
      if (queued.length > 0) {
        pendingFreehandPtsRef.current = [];
        setCurrentPathPoints((prev) => [...prev, ...queued]);
      }
      return;
    }

    const pos = pendingPointerPosRef.current;
    pendingPointerPosRef.current = null;
    if (!pos) return;

    if (isDrawingPath && isDragShapeTool(activeTool)) {
      const pt = getSVGPoint(pos.clientX, pos.clientY);
      setDragCurrentPoint(pt);
      return;
    }

    if (manipAction && activeFigureId && startManipCoords && initialTransformRef.current) {
      suppressPinClickRef.current = true;
      const activeFig = drawings.find((d) => d.id === activeFigureId);
      if (!activeFig) return;

      const pt = getSVGPoint(pos.clientX, pos.clientY);
      const init = initialTransformRef.current;
      const bbox = getFigureBBox(activeFig);
      const originX = activeFig.type === 'figure' ? 0 : bbox.cx;
      const originY = activeFig.type === 'figure' ? 0 : bbox.cy;
      const objCenterX = init.x + originX;
      const objCenterY = init.y + originY;
      const dx = pt.x - objCenterX;
      const dy = pt.y - objCenterY;

      if (manipAction === 'move') {
        const deltaX = pt.x - startManipCoords.x;
        const deltaY = pt.y - startManipCoords.y;
        const nextX = init.x + deltaX;
        const nextY = init.y + deltaY;
        setDrawings((prev) =>
          prev.map((d) =>
            d.id === activeFigureId
              ? {
                  ...d,
                  transform: {
                    ...d.transform,
                    x: nextX,
                    y: nextY,
                    cx: originX,
                    cy: originY,
                  },
                }
              : d
          )
        );
      } else if (manipAction === 'rotate') {
        const currentAngle = Math.atan2(dy, dx) * (180 / Math.PI);
        const angleDelta = currentAngle - initialAngleRef.current;
        let nextRotate = (init.rotate + angleDelta) % 360;
        if (isNaN(nextRotate)) nextRotate = 0;
        setDrawings((prev) =>
          prev.map((d) =>
            d.id === activeFigureId
              ? {
                  ...d,
                  transform: {
                    ...d.transform,
                    rotate: nextRotate,
                    cx: originX,
                    cy: originY,
                  },
                }
              : d
          )
        );
      } else if (manipAction === 'scale') {
        const currentDist = Math.sqrt(dx * dx + dy * dy);
        const scaleRatio = currentDist / Math.max(10, initialDistRef.current);
        let nextScale = Math.max(0.1, Math.min(10, init.scale * scaleRatio));
        if (isNaN(nextScale)) nextScale = 1;
        setDrawings((prev) =>
          prev.map((d) =>
            d.id === activeFigureId
              ? {
                  ...d,
                  transform: {
                    ...d.transform,
                    scale: nextScale,
                    cx: originX,
                    cy: originY,
                  },
                }
              : d
          )
        );
      }
      return;
    }

    if (draggingPinId && imageWrapperRef.current) {
      const down = pinPointerDownRef.current;
      if (down && down.pinId === draggingPinId) {
        const dist = Math.hypot(pos.clientX - down.clientX, pos.clientY - down.clientY);
        if (!down.moved && dist < 5) {
          return;
        }
        down.moved = true;
      }
      if (isReadOnly) return;
      suppressPinClickRef.current = true;
      const rect = pinDragRectRef.current ?? (pinDragRectRef.current = imageWrapperRef.current.getBoundingClientRect());
      if (rect.width <= 0 || rect.height <= 0) return;
      const pctX = Math.max(0, Math.min(100, ((pos.clientX - rect.left) / rect.width) * 100));
      const pctY = Math.max(0, Math.min(100, ((pos.clientY - rect.top) / rect.height) * 100));

      setPins((prev) => prev.map((p) => (p.id === draggingPinId ? { ...p, x: pctX, y: pctY } : p)));
    }
  };

  const handlePointerMoveSVG = (e: React.PointerEvent) => {
    if (isDrawingPath && (activeTool === 'pencil' || activeTool === 'highlighter')) {
      const pt = getSVGPoint(e.clientX, e.clientY);
      pendingFreehandPtsRef.current.push(pt);
      if (pointerMoveRafRef.current === null) {
        pointerMoveRafRef.current = requestAnimationFrame(flushPointerMoveSVG);
      }
      return;
    }

    if (
      (isDrawingPath && isDragShapeTool(activeTool)) ||
      (manipAction && activeFigureId && startManipCoords && initialTransformRef.current) ||
      (draggingPinId && imageWrapperRef.current)
    ) {
      pendingPointerPosRef.current = { clientX: e.clientX, clientY: e.clientY };
      if (pointerMoveRafRef.current === null) {
        pointerMoveRafRef.current = requestAnimationFrame(flushPointerMoveSVG);
      }
    }
  };

  const handlePointerUpSVG = () => {
    pinDragRectRef.current = null;
    if (pointerMoveRafRef.current !== null) {
      cancelAnimationFrame(pointerMoveRafRef.current);
      pointerMoveRafRef.current = null;
    }
    const extraFreehandPts = pendingFreehandPtsRef.current;
    pendingFreehandPtsRef.current = [];
    pendingPointerPosRef.current = null;

    if (isDrawingPath) {
      setIsDrawingPath(false);
      const finalPathPoints =
        extraFreehandPts.length > 0 ? [...currentPathPoints, ...extraFreehandPts] : currentPathPoints;

      if ((activeTool === 'pencil' || activeTool === 'highlighter') && finalPathPoints.length > 0) {
        const d = buildFreehandPath(finalPathPoints);
        const isHighlighter = activeTool === 'highlighter';
        const effectiveWidth = isHighlighter
          ? Math.round(Math.max(14, pencilThickness * 2.8) * svgUnit)
          : Math.round(pencilThickness * svgUnit);

        const newPath: DrawingElement = {
          id: `draw-${Date.now()}`,
          layer: activeLayer,
          type: 'path',
          shape: isHighlighter ? 'highlighter' : 'freehand',
          d,
          stroke: strokeColor,
          width: String(effectiveWidth),
          opacity: isHighlighter ? 0.42 : 1,
          baseWidth: vbWidth,
          baseHeight: vbHeight,
          transform: { x: 0, y: 0, scale: 1, rotate: 0, cx: 0, cy: 0 },
        };

        const nextDrawings = [...drawings, newPath];
        setDrawings(nextDrawings);
        onUpdateNode(node.id, { drawings: nextDrawings });
        setCurrentPathPoints([]);
      } else if (isDragShapeTool(activeTool) && dragStartPoint && dragCurrentPoint) {
        const dragDist = Math.hypot(
          dragCurrentPoint.x - dragStartPoint.x,
          dragCurrentPoint.y - dragStartPoint.y
        );

        if (dragDist >= 4) {
          let newEl: DrawingElement | null = null;
          const scaledWidth = String(Math.round(Math.max(2, pencilThickness) * svgUnit));

          if (activeTool === 'line') {
            newEl = {
              id: `draw-${Date.now()}`,
              layer: activeLayer,
              type: 'path',
              shape: 'line',
              d: buildLinePath(dragStartPoint, dragCurrentPoint),
              stroke: strokeColor,
              width: scaledWidth,
              baseWidth: vbWidth,
              baseHeight: vbHeight,
              transform: { x: 0, y: 0, scale: 1, rotate: 0, cx: 0, cy: 0 },
            };
          } else if (activeTool === 'arrow') {
            newEl = {
              id: `draw-${Date.now()}`,
              layer: activeLayer,
              type: 'path',
              shape: 'arrow-draw',
              d: buildArrowPath(dragStartPoint, dragCurrentPoint, 16 * svgUnit),
              stroke: strokeColor,
              width: scaledWidth,
              baseWidth: vbWidth,
              baseHeight: vbHeight,
              transform: { x: 0, y: 0, scale: 1, rotate: 0, cx: 0, cy: 0 },
            };
          } else if (activeTool === 'rect') {
            newEl = {
              id: `draw-${Date.now()}`,
              layer: activeLayer,
              type: 'path',
              shape: 'rect',
              d: buildRectPath(dragStartPoint, dragCurrentPoint),
              stroke: strokeColor,
              width: scaledWidth,
              baseWidth: vbWidth,
              baseHeight: vbHeight,
              transform: { x: 0, y: 0, scale: 1, rotate: 0, cx: 0, cy: 0 },
            };
          } else if (activeTool === 'ellipse') {
            newEl = {
              id: `draw-${Date.now()}`,
              layer: activeLayer,
              type: 'path',
              shape: 'ellipse',
              d: buildEllipsePath(dragStartPoint, dragCurrentPoint),
              stroke: strokeColor,
              width: scaledWidth,
              baseWidth: vbWidth,
              baseHeight: vbHeight,
              transform: { x: 0, y: 0, scale: 1, rotate: 0, cx: 0, cy: 0 },
            };
          } else if (activeTool === 'measure') {
            const mData = buildMeasureData(
              dragStartPoint,
              dragCurrentPoint,
              vbWidth,
              vbHeight,
              10 * svgUnit
            );
            newEl = {
              id: `measure-${Date.now()}`,
              layer: activeLayer,
              type: 'measure',
              shape: 'measure',
              d: mData.d,
              stroke: strokeColor,
              width: String(Math.round(Math.max(2, pencilThickness * 0.65) * svgUnit)),
              measureLabel: mData.measureLabel,
              measurePoints: mData.measurePoints,
              baseWidth: vbWidth,
              baseHeight: vbHeight,
              transform: { x: 0, y: 0, scale: 1, rotate: 0, cx: 0, cy: 0 },
            };
          }

          if (newEl) {
            if (isReadOnly && newEl.type === 'measure') {
              setTempMeasureDrawing(newEl);
            } else if (!isReadOnly) {
              const nextDrawings = [...drawings, newEl];
              setDrawings(nextDrawings);
              onUpdateNode(node.id, { drawings: nextDrawings });
            }
          }
        }

        setDragStartPoint(null);
        setDragCurrentPoint(null);
      }

      suppressPinClickRef.current = true;
      setTimeout(() => {
        suppressPinClickRef.current = false;
      }, 300);
      return;
    }

    if (manipAction) {
      setManipAction(null);
      setStartManipCoords(null);
      initialTransformRef.current = null;
      suppressPinClickRef.current = true;
      onUpdateNode(node.id, { drawings });
      setTimeout(() => {
        suppressPinClickRef.current = false;
      }, 300);
    }

    if (draggingPinId) {
      const down = pinPointerDownRef.current;
      const wasMoved = Boolean(down && down.pinId === draggingPinId && down.moved);
      const clickedPin = !wasMoved ? pins.find((p) => p.id === draggingPinId) || null : null;

      setDraggingPinId(null);
      pinPointerDownRef.current = null;
      suppressPinClickRef.current = true;

      if (wasMoved && !isReadOnly) {
        onUpdateNode(node.id, { pins });
      } else if (clickedPin && !isReadOnly && hasActiveLayerVideos && down) {
        openExistingPinLinkPopover(clickedPin, down.rectX, down.rectY);
      }

      setTimeout(() => {
        suppressPinClickRef.current = false;
      }, 300);
    }
  };

  const activeFigure = drawings.find((d) => d.id === activeFigureId);
  const canUndoOnLayer = drawings.some((d) => d.layer === activeLayer);

  const previewPathD = isDrawingPath
    ? buildPreviewPathForTool(
        activeTool,
        currentPathPoints,
        dragStartPoint,
        dragCurrentPoint,
        vbWidth,
        vbHeight,
        svgUnit
      )
    : '';

  const liveMeasurePreview =
    isDrawingPath && activeTool === 'measure' && dragStartPoint && dragCurrentPoint
      ? buildMeasureData(dragStartPoint, dragCurrentPoint, vbWidth, vbHeight, 10 * svgUnit)
      : null;

  const renderMeasureBadge = (
    pts: { x1: number; y1: number; x2: number; y2: number },
    label: string,
    color: string
  ) => {
    const mx = (pts.x1 + pts.x2) / 2;
    const my = (pts.y1 + pts.y2) / 2;
    const fontSize = Math.round(12 * svgUnit);
    const charW = fontSize * 0.62;
    const boxW = Math.max(58 * svgUnit, label.length * charW + 14 * svgUnit);
    const boxH = fontSize + 10 * svgUnit;

    return (
      <g className="pointer-events-none select-none">
        <rect
          x={mx - boxW / 2}
          y={my - boxH / 2}
          width={boxW}
          height={boxH}
          rx={4 * svgUnit}
          fill="rgba(15, 23, 42, 0.92)"
          stroke={color}
          strokeWidth={1.5 * svgUnit}
        />
        <text
          x={mx}
          y={my}
          textAnchor="middle"
          dominantBaseline="central"
          fill="#ffffff"
          fontSize={fontSize}
          fontWeight="700"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          {label}
        </text>
      </g>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#c9c6bd]/95 dark:bg-black/90 flex items-center justify-center pb-14 select-none touch-canvas"
      onPointerMove={handlePointerMoveSVG}
      onPointerUp={handlePointerUpSVG}
      onPointerCancel={handlePointerUpSVG}
    >
      {/* Top Left Controls: Layer Buttons & Replace Image */}
      <div className="absolute top-3 left-3 sm:top-4 sm:left-4 z-50 flex flex-wrap items-center gap-1.5 sm:gap-2 max-w-[calc(100vw-5.5rem)] bg-[#ebe7de]/95 dark:bg-neutral-900/90 backdrop-blur-md px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl border border-[#c3beb1] dark:border-neutral-700/80 shadow-2xl">
        {(['enfoque', 'accion', 'descripcion'] as const).map((layer) => {
          const count = pins.filter((p) => p.type === layer).length;
          const isActive = activeLayer === layer;
          const color = LAYER_COLORS[layer];

          return (
            <button
              key={layer}
              onClick={() => {
                setActiveLayer(layer);
                setStrokeColor(LAYER_COLORS[layer]);
                setActiveFigureId(null);
                setPopupPos(null);
                setEditingLinkPin(null);
                cancelHoverClose();
                setHoveredPin(null);
              }}
              style={{
                backgroundColor: isActive ? color : 'transparent',
                borderColor: color,
              }}
              className={`touch-target px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold uppercase tracking-wider transition-all border cursor-pointer whitespace-nowrap shrink-0 ${
                isActive
                  ? 'text-white shadow-lg scale-105 ring-2 ring-black/15 dark:ring-white/70'
                  : 'text-[#3a362e] hover:text-[#1f1d18] dark:text-neutral-300 dark:hover:text-white'
              }`}
            >
              {tColumn(layer)} ({count})
            </button>
          );
        })}

        <div className="hidden sm:block w-px h-5 bg-[#c3beb1] dark:bg-neutral-700 mx-1" />

        <button
          onClick={onRequestReplaceImage}
          className="touch-target px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-red-700 hover:text-white dark:text-red-400 dark:hover:text-white bg-red-600/10 hover:bg-red-600 border border-red-600/35 dark:border-red-500/30 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          🔄 {t('pinning.replaceImage')}
        </button>
      </div>

      {/* Top Right Close Button */}
      <button
        onClick={onClose}
        className="touch-target absolute top-3 right-3 sm:top-4 sm:right-4 z-50 w-10 h-10 rounded-full bg-[#ebe7de]/95 hover:bg-[#dcd7cc] dark:bg-neutral-900/90 dark:hover:bg-neutral-800 border border-[#c3beb1] dark:border-neutral-700 text-[#433f37] hover:text-[#1f1d18] dark:text-neutral-300 dark:hover:text-white flex items-center justify-center shadow-xl transition-all cursor-pointer"
      >
        <X className="w-5 h-5" />
      </button>

      {/* Image & SVG Wrapper */}
      <div
        ref={imageWrapperRef}
        onClick={handleImageClick}
        className={`touch-canvas relative max-w-[92vw] sm:max-w-[88vw] max-h-[75vh] sm:max-h-[78vh] inline-block shadow-2xl rounded-xl overflow-hidden ${
          activeTool !== 'none' ? 'cursor-crosshair' : ''
        }`}
      >
        {imageLoadError ? (
          <div className="w-[70vw] max-w-xl aspect-video rounded-xl bg-neutral-900 border border-amber-500/50 flex items-center justify-center p-6 text-center text-xs text-amber-200">
            {t('pinning.imageUnavailable')}
          </div>
        ) : (
          <ResolvedImg
            ref={fullSizeImageRef}
            src={node.image || ''}
            alt={node.title}
            referrerPolicy="no-referrer"
            onLoad={handleImageLoad}
            onError={() => setImageLoadError(true)}
            className="block max-w-[92vw] sm:max-w-[88vw] max-h-[75vh] sm:max-h-[78vh] object-contain select-none pointer-events-none"
          />
        )}

        {/* SVG Drawing & Manipulation Layer */}
        <svg
          ref={svgOverlayRef}
          viewBox={`0 0 ${vbWidth} ${vbHeight}`}
          onPointerDown={handlePointerDownSVG}
          className={`touch-canvas absolute inset-0 w-full h-full pointer-events-auto overflow-visible ${
            activeTool !== 'none' ? 'cursor-crosshair' : ''
          }`}
        >
          {/* Catch area for drawing tools and eraser */}
          <rect
            id="drawingCatch"
            x={-Math.max(2000, vbWidth)}
            y={-Math.max(2000, vbHeight)}
            width={Math.max(5000, vbWidth * 3)}
            height={Math.max(5000, vbHeight * 3)}
            fill="transparent"
            className={activeTool !== 'none' ? 'pointer-events-auto cursor-crosshair' : 'pointer-events-none'}
          />

          {/* Render Vector Drawings & Paths */}
          {drawings.map((draw) => {
            const isVisible = draw.layer === activeLayer;
            if (!isVisible) return null;

            const bbox = getFigureBBox(draw);
            const originX = draw.type === 'figure' ? 0 : bbox.cx;
            const originY = draw.type === 'figure' ? 0 : bbox.cy;
            const tx = draw.transform?.x ?? 0;
            const ty = draw.transform?.y ?? 0;
            const rot = draw.transform?.rotate ?? 0;
            const scl = draw.transform?.scale ?? 1;

            const scalePrefix = getScalePrefix(draw);

            const transformStr =
              draw.type === 'figure'
                ? `${scalePrefix}translate(${tx}, ${ty}) rotate(${rot}) scale(${scl})`
                : `${scalePrefix}translate(${tx}, ${ty}) translate(${originX}, ${originY}) rotate(${rot}) scale(${scl}) translate(${-originX}, ${-originY})`;

            const canInteractWithDrawings = activeTool === 'none' || activeTool === 'eraser';

            return (
              <g
                key={draw.id}
                id={draw.id}
                data-drawing="true"
                transform={transformStr}
                className={canInteractWithDrawings ? 'cursor-pointer' : 'pointer-events-none'}
                onPointerDown={(e) => {
                  if (!canInteractWithDrawings) return;
                  if (e.pointerType === 'mouse' && e.button !== 0) return;
                  e.stopPropagation();
                  suppressPinClickRef.current = true;
                  if (activeTool === 'eraser') {
                    deleteDrawing(draw.id);
                  } else if (activeTool === 'none') {
                    setActiveFigureId(draw.id);
                    startAction('move', e.clientX, e.clientY, draw);
                  }
                }}
                onClick={(e) => {
                  if (!canInteractWithDrawings) return;
                  e.stopPropagation();
                  suppressPinClickRef.current = true;
                }}
              >
                {/* Thick hit path for eraser and click detection */}
                <path
                  d={draw.d}
                  stroke="transparent"
                  strokeWidth="24"
                  fill="none"
                  className={canInteractWithDrawings ? 'pointer-events-auto' : 'pointer-events-none'}
                />

                <path
                  d={draw.d}
                  stroke={draw.stroke}
                  strokeWidth={draw.type === 'path' || draw.type === 'measure' ? draw.width || '4' : '4'}
                  strokeOpacity={draw.opacity ?? 1}
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={canInteractWithDrawings ? undefined : 'pointer-events-none'}
                />

                {draw.type === 'measure' &&
                  draw.measureLabel &&
                  (() => {
                    const pts = getMeasurePointsFromDrawing(draw);
                    return pts ? renderMeasureBadge(pts, draw.measureLabel, draw.stroke) : null;
                  })()}
              </g>
            );
          })}

          {/* Render temporary read-only measurement if any */}
          {tempMeasureDrawing && tempMeasureDrawing.layer === activeLayer && (
            <g className="pointer-events-none">
              <path
                d={tempMeasureDrawing.d}
                stroke={tempMeasureDrawing.stroke}
                strokeWidth={tempMeasureDrawing.width || '3'}
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {tempMeasureDrawing.measureLabel &&
                tempMeasureDrawing.measurePoints &&
                renderMeasureBadge(
                  tempMeasureDrawing.measurePoints,
                  tempMeasureDrawing.measureLabel,
                  tempMeasureDrawing.stroke
                )}
            </g>
          )}

          {/* Render in-progress drawing / shape / measure preview */}
          {isDrawingPath && previewPathD && (
            <g className="pointer-events-none">
              <path
                d={previewPathD}
                stroke={strokeColor}
                strokeWidth={
                  activeTool === 'highlighter'
                    ? Math.round(Math.max(14, pencilThickness * 2.8) * svgUnit)
                    : activeTool === 'measure'
                    ? Math.round(Math.max(2, pencilThickness * 0.65) * svgUnit)
                    : Math.round(pencilThickness * svgUnit)
                }
                strokeOpacity={activeTool === 'highlighter' ? 0.42 : 1}
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {liveMeasurePreview &&
                renderMeasureBadge(
                  liveMeasurePreview.measurePoints,
                  liveMeasurePreview.measureLabel,
                  strokeColor
                )}
            </g>
          )}

          {/* Manipulator Group for selected figure */}
          {activeFigure && (() => {
            const bbox = getFigureBBox(activeFigure);
            const originX = activeFigure.type === 'figure' ? 0 : bbox.cx;
            const originY = activeFigure.type === 'figure' ? 0 : bbox.cy;
            const tx = activeFigure.transform?.x ?? 0;
            const ty = activeFigure.transform?.y ?? 0;
            const rot = activeFigure.transform?.rotate ?? 0;
            const scl = activeFigure.transform?.scale ?? 1;

            const scalePrefix = getScalePrefix(activeFigure);

            const transformStr =
              activeFigure.type === 'figure'
                ? `${scalePrefix}translate(${tx}, ${ty}) rotate(${rot})`
                : `${scalePrefix}translate(${tx}, ${ty}) translate(${originX}, ${originY}) rotate(${rot}) translate(${-originX}, ${-originY})`;

            const scaledX = originX + (bbox.x - originX) * scl;
            const scaledY = originY + (bbox.y - originY) * scl;
            const scaledWidth = bbox.width * scl;
            const scaledHeight = bbox.height * scl;
            const scaledCx = originX + (bbox.cx - originX) * scl;

            return (
              <g
                id="manipulatorGroup"
                data-drawing="true"
                transform={transformStr}
                className={activeTool !== 'none' ? 'pointer-events-none' : undefined}
                onClick={(e) => {
                  if (activeTool !== 'none') return;
                  e.stopPropagation();
                  suppressPinClickRef.current = true;
                }}
              >
                {/* Box */}
                <rect
                  x={scaledX}
                  y={scaledY}
                  width={scaledWidth}
                  height={scaledHeight}
                  className="figure-manipulator"
                  style={{ stroke: '#9f2727', borderColor: '#9f2727' }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    startAction('move', e.clientX, e.clientY, activeFigure);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    suppressPinClickRef.current = true;
                  }}
                />
                {/* Rotate arm and handle */}
                <line
                  x1={scaledCx}
                  y1={scaledY}
                  x2={scaledCx}
                  y2={scaledY - 30}
                  className="figure-manipulator"
                  style={{ stroke: '#9f2727' }}
                />
                <circle
                  cx={scaledCx}
                  cy={scaledY - 30}
                  r="20"
                  fill="transparent"
                  className="manipulator-handle cursor-crosshair"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    startAction('rotate', e.clientX, e.clientY, activeFigure);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    suppressPinClickRef.current = true;
                  }}
                />
                <circle
                  cx={scaledCx}
                  cy={scaledY - 30}
                  r="8"
                  className="manipulator-handle cursor-crosshair pointer-events-none"
                  style={{ stroke: '#9f2727', borderColor: '#9f2727' }}
                />
                {/* Scale corner */}
                <rect
                  x={scaledX + scaledWidth - 18}
                  y={scaledY + scaledHeight - 18}
                  width="36"
                  height="36"
                  fill="transparent"
                  className="manipulator-handle cursor-nwse-resize"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    startAction('scale', e.clientX, e.clientY, activeFigure);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    suppressPinClickRef.current = true;
                  }}
                />
                <rect
                  x={scaledX + scaledWidth - 7}
                  y={scaledY + scaledHeight - 7}
                  width="14"
                  height="14"
                  className="manipulator-handle cursor-nwse-resize pointer-events-none"
                  style={{ stroke: '#9f2727', borderColor: '#9f2727' }}
                />
              </g>
            );
          })()}
        </svg>

        {/* Render Comment Pins */}
        {pins.map((pin) => {
          const isVisible = pin.type === activeLayer;
          if (!isVisible) return null;
          const isPinInteractive = activeTool === 'none';
          const linkedMatch = getLinkedVideoAndSnapshotForPin(pin, node.videos);
          const hasLinkedVideo = Boolean(linkedMatch);

          return (
            <div
              key={pin.id}
              style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
              onMouseEnter={(e) => {
                if (!isPinInteractive) return;
                cancelHoverClose();
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setHoveredPin({
                  pinId: pin.id,
                  x: rect.left + rect.width / 2,
                  y: rect.top - 8,
                  pinBottomY: rect.bottom,
                });
              }}
              onMouseLeave={() => {
                if (!isPinInteractive) return;
                if (hasLinkedVideo) {
                  scheduleHoverClose();
                } else {
                  cancelHoverClose();
                  setHoveredPin(null);
                }
              }}
              onPointerDown={(e) => {
                if (!isPinInteractive) return;
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                e.stopPropagation();
                cancelHoverClose();
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                pinPointerDownRef.current = {
                  pinId: pin.id,
                  clientX: e.clientX,
                  clientY: e.clientY,
                  moved: false,
                  rectX: rect.left + rect.width / 2,
                  rectY: rect.top - 8,
                };
                setDraggingPinId(pin.id);
              }}
              onClick={(e) => {
                if (!isPinInteractive) return;
                e.stopPropagation();
              }}
              className={`comment-pin pin-${pin.type} absolute w-7 h-7 sm:w-6 sm:h-6 rounded-full text-white text-xs font-bold flex items-center justify-center border-2 border-white shadow-xl z-20 -translate-x-1/2 -translate-y-full transition-transform ${
                isPinInteractive
                  ? 'cursor-grab active:cursor-grabbing hover:scale-125 pointer-events-auto'
                  : 'pointer-events-none'
              }`}
            >
              <span>{pin.num}</span>
              {hasLinkedVideo && linkedMatch && (
                <span
                  className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-neutral-950 text-white border border-white flex items-center justify-center shadow"
                  title={`${formatSnapshotRange(linkedMatch.snapshot)} · ${getVideoTitleByGlobalId(linkedMatch.videoRef.globalId)}`}
                >
                  <Play className="w-2 h-2 fill-current ml-0.5" />
                </span>
              )}
            </div>
          );
        })}
      </div>

      {/* Always-Visible Bottom-Centered Drawing Tools Bar */}
      <DrawingToolsBar
        activeTool={activeTool}
        onSelectTool={(tool) => {
          setActiveTool(tool);
          setFigureMenuOpen(false);
          if (tool !== 'none') {
            setActiveFigureId(null);
            cancelHoverClose();
            setHoveredPin(null);
            setPopupPos(null);
            setEditingLinkPin(null);
          }
        }}
        figureMenuOpen={figureMenuOpen}
        onToggleFigureMenu={() => {
          setActiveTool('figure');
          setFigureMenuOpen((prev) => !prev);
          setActiveFigureId(null);
          cancelHoverClose();
          setHoveredPin(null);
          setPopupPos(null);
          setEditingLinkPin(null);
        }}
        onSpawnFigure={spawnFigure}
        strokeThickness={pencilThickness}
        onChangeThickness={setPencilThickness}
        strokeColor={strokeColor}
        layerDefaultColor={LAYER_COLORS[activeLayer]}
        onChangeColor={setStrokeColor}
        canUndo={canUndoOnLayer}
        onUndo={handleUndoLastDrawing}
        isReadOnly={isReadOnly}
      />

      {/* Pin Creation Popup Dialog */}
      {popupPos && (() => {
        const selectedPopupVideo =
          activeLayerVideos.find((v) => getVideoRefKey(v) === popupSelectedVideoKey) ||
          activeLayerVideos[0] ||
          null;
        const selectedPopupSnapshots = selectedPopupVideo?.snapshots || [];

        return (
          <>
            <div className="fixed inset-0 z-50" onPointerDown={() => setPopupPos(null)} onClick={() => setPopupPos(null)} />
            <div
              onPointerDown={(e) => e.stopPropagation()}
              style={{
                left: typeof window !== 'undefined' ? Math.max(168, Math.min(popupPos.x, window.innerWidth - 168)) : popupPos.x,
                top: typeof window !== 'undefined' ? Math.max(hasActiveLayerVideos ? 360 : 220, popupPos.y) : popupPos.y,
              }}
              className="fixed z-50 w-80 max-w-[calc(100vw-1rem)] bg-[#ebe7de] dark:bg-neutral-900 border border-[#c3beb1] dark:border-neutral-700/80 rounded-2xl shadow-2xl p-3.5 space-y-3 backdrop-blur-md -translate-x-1/2 -translate-y-full mb-3"
            >
              <div className="flex items-center justify-between border-b border-[#d4cfc3] dark:border-neutral-800 pb-2">
                <span className="font-semibold text-xs text-[#2b2924] dark:text-neutral-200">
                  {t('pinning.createPinTitle', { layer: tColumn(activeLayer).toUpperCase() })}
                </span>
                <span className="text-[10px] text-[#5c584e] dark:text-neutral-400">
                  {t('pinning.byAuthor', { author: currentUserName })}
                </span>
              </div>

              <textarea
                value={popupText}
                onChange={(e) => setPopupText(e.target.value)}
                placeholder={t('pinning.notePlaceholder')}
                rows={3}
                autoFocus
                className="w-full bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-700 rounded-xl p-2 text-xs text-[#2b2924] dark:text-neutral-200 placeholder:text-[#757065] dark:placeholder:text-neutral-600 outline-none focus:border-blue-500 resize-none"
              />

              {hasActiveLayerVideos && selectedPopupVideo && (
                <div className="space-y-1.5 pt-2 border-t border-[#d4cfc3] dark:border-neutral-800">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-[#3a362e] dark:text-neutral-300 flex items-center gap-1 shrink-0">
                      <Video className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                      <span>{t('pinning.linkVideoLabel')}</span>
                    </span>
                    {activeLayerVideos.length === 1 && (
                      <span className="text-[10px] text-[#5c584e] dark:text-neutral-400 truncate">
                        {getVideoTitleByGlobalId(selectedPopupVideo.globalId)}
                      </span>
                    )}
                  </div>

                  {activeLayerVideos.length > 1 && (
                    <select
                      value={getVideoRefKey(selectedPopupVideo)}
                      onChange={(e) => {
                        setPopupSelectedVideoKey(e.target.value);
                        setPopupSelectedSnapshotId('');
                        setPopupTimestampError(null);
                      }}
                      className="w-full bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-700 rounded-lg px-2 py-1.5 text-[11px] text-[#2b2924] dark:text-neutral-200 outline-none focus:border-blue-500"
                    >
                      {activeLayerVideos.map((vRef) => {
                        const vKey = getVideoRefKey(vRef);
                        return (
                          <option key={vKey} value={vKey}>
                            {getVideoTitleByGlobalId(vRef.globalId)}
                          </option>
                        );
                      })}
                    </select>
                  )}

                  <select
                    value={popupSelectedSnapshotId}
                    onChange={(e) => {
                      setPopupSelectedSnapshotId(e.target.value);
                      setPopupTimestampError(null);
                    }}
                    className="w-full bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-700 rounded-lg px-2 py-1.5 text-[11px] text-[#2b2924] dark:text-neutral-200 outline-none focus:border-blue-500"
                  >
                    <option value="">{t('pinning.noVideoMark')}</option>
                    {selectedPopupSnapshots.map((snap) => {
                      const snapComment =
                        snap.comment.length > 34 ? `${snap.comment.slice(0, 34)}…` : snap.comment;
                      const linkedOtherPin = snap.linkedPinId
                        ? pins.find((p) => p.id === snap.linkedPinId)
                        : null;
                      const pinSuffix = linkedOtherPin ? ` (#${linkedOtherPin.num})` : '';
                      return (
                        <option key={snap.id} value={snap.id}>
                          {`${formatSnapshotRange(snap)} · ${snapComment}${pinSuffix}`}
                        </option>
                      );
                    })}
                    <option value="__new__">{t('pinning.createNewMarkOption')}</option>
                  </select>

                  {popupSelectedSnapshotId === '__new__' && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={popupNewTimestamp}
                          onChange={(e) => {
                            setPopupNewTimestamp(e.target.value);
                            setPopupTimestampError(null);
                          }}
                          placeholder={t('pinning.timestampPlaceholder')}
                          className="w-24 bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-700 rounded-lg px-2 py-1 text-[11px] font-mono text-[#2b2924] dark:text-neutral-200 outline-none focus:border-blue-500"
                        />
                        <input
                          type="text"
                          value={popupNewMarkNote}
                          onChange={(e) => setPopupNewMarkNote(e.target.value)}
                          placeholder={t('pinning.markNotePlaceholder')}
                          className="flex-1 min-w-0 bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-700 rounded-lg px-2 py-1 text-[11px] text-[#2b2924] dark:text-neutral-200 placeholder:text-[#757065] dark:placeholder:text-neutral-600 outline-none focus:border-blue-500"
                        />
                      </div>
                      {popupTimestampError && (
                        <p className="text-[10px] text-red-600 dark:text-red-400">{popupTimestampError}</p>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1 border-t border-[#d4cfc3] dark:border-neutral-800">
                <button
                  onClick={() => setPopupPos(null)}
                  className="px-3 py-1 text-xs text-[#5c584e] hover:text-[#1f1d18] dark:text-neutral-400 dark:hover:text-neutral-200 font-medium cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  onClick={handleSavePin}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg shadow-sm transition-colors cursor-pointer"
                >
                  {t('pinning.savePin')}
                </button>
              </div>
            </div>
          </>
        );
      })()}

      {/* Existing Pin Video-Link Popover */}
      {editingLinkPin && hasActiveLayerVideos && (() => {
        const targetPin = pins.find((p) => p.id === editingLinkPin.pinId);
        if (!targetPin) return null;
        const currentMatch = getLinkedVideoAndSnapshotForPin(targetPin, node.videos);
        const selectedEditVideo =
          activeLayerVideos.find((v) => getVideoRefKey(v) === editLinkSelectedVideoKey) ||
          activeLayerVideos[0];
        const selectedEditSnapshots = selectedEditVideo?.snapshots || [];

        return (
          <>
            <div
              className="fixed inset-0 z-50"
              onPointerDown={() => setEditingLinkPin(null)}
              onClick={() => setEditingLinkPin(null)}
            />
            <div
              onPointerDown={(e) => e.stopPropagation()}
              style={{
                left:
                  typeof window !== 'undefined'
                    ? Math.max(168, Math.min(editingLinkPin.x, window.innerWidth - 168))
                    : editingLinkPin.x,
                top: typeof window !== 'undefined' ? Math.max(300, editingLinkPin.y) : editingLinkPin.y,
              }}
              className="fixed z-50 w-80 max-w-[calc(100vw-1rem)] bg-[#ebe7de] dark:bg-neutral-900 border border-[#c3beb1] dark:border-neutral-700/80 rounded-2xl shadow-2xl p-3.5 space-y-2.5 backdrop-blur-md -translate-x-1/2 -translate-y-full mb-3"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[#d4cfc3] dark:border-neutral-800 pb-2">
                <span className="font-semibold text-xs text-[#2b2924] dark:text-neutral-200 flex items-center gap-1.5 truncate">
                  <Link2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="truncate">
                    {t('pinning.linkExistingPinTitle', { num: targetPin.num })}
                  </span>
                </span>
                {activeLayerVideos.length === 1 && selectedEditVideo && (
                  <span className="text-[10px] text-[#5c584e] dark:text-neutral-400 truncate max-w-[120px]">
                    {getVideoTitleByGlobalId(selectedEditVideo.globalId)}
                  </span>
                )}
              </div>

              <p className="text-[11px] text-[#3a362e] dark:text-neutral-300 line-clamp-2">
                {targetPin.text}
              </p>

              {activeLayerVideos.length > 1 && selectedEditVideo && (
                <select
                  value={getVideoRefKey(selectedEditVideo)}
                  onChange={(e) => {
                    setEditLinkSelectedVideoKey(e.target.value);
                    setEditLinkSnapshotId('');
                    setEditLinkError(null);
                  }}
                  className="w-full bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-700 rounded-lg px-2 py-1.5 text-[11px] text-[#2b2924] dark:text-neutral-200 outline-none focus:border-blue-500"
                >
                  {activeLayerVideos.map((vRef) => {
                    const vKey = getVideoRefKey(vRef);
                    return (
                      <option key={vKey} value={vKey}>
                        {getVideoTitleByGlobalId(vRef.globalId)}
                      </option>
                    );
                  })}
                </select>
              )}

              <select
                value={editLinkSnapshotId}
                onChange={(e) => {
                  setEditLinkSnapshotId(e.target.value);
                  setEditLinkError(null);
                }}
                className="w-full bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-700 rounded-lg px-2 py-1.5 text-[11px] text-[#2b2924] dark:text-neutral-200 outline-none focus:border-blue-500"
              >
                <option value="">{t('pinning.noVideoMark')}</option>
                {selectedEditSnapshots.map((snap) => {
                  const snapComment =
                    snap.comment.length > 34 ? `${snap.comment.slice(0, 34)}…` : snap.comment;
                  const linkedOtherPin =
                    snap.linkedPinId && snap.linkedPinId !== targetPin.id
                      ? pins.find((p) => p.id === snap.linkedPinId)
                      : null;
                  const pinSuffix = linkedOtherPin ? ` (#${linkedOtherPin.num})` : '';
                  return (
                    <option key={snap.id} value={snap.id}>
                      {`${formatSnapshotRange(snap)} · ${snapComment}${pinSuffix}`}
                    </option>
                  );
                })}
                <option value="__new__">{t('pinning.createNewMarkOption')}</option>
              </select>

              {editLinkSnapshotId === '__new__' && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={editLinkNewTimestamp}
                      onChange={(e) => {
                        setEditLinkNewTimestamp(e.target.value);
                        setEditLinkError(null);
                      }}
                      placeholder={t('pinning.timestampPlaceholder')}
                      className="w-24 bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-700 rounded-lg px-2 py-1 text-[11px] font-mono text-[#2b2924] dark:text-neutral-200 outline-none focus:border-blue-500"
                    />
                    <input
                      type="text"
                      value={editLinkNewMarkNote}
                      onChange={(e) => setEditLinkNewMarkNote(e.target.value)}
                      placeholder={t('pinning.markNotePlaceholder')}
                      className="flex-1 min-w-0 bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-700 rounded-lg px-2 py-1 text-[11px] text-[#2b2924] dark:text-neutral-200 placeholder:text-[#757065] dark:placeholder:text-neutral-600 outline-none focus:border-blue-500"
                    />
                  </div>
                  {editLinkError && (
                    <p className="text-[10px] text-red-600 dark:text-red-400">{editLinkError}</p>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#d4cfc3] dark:border-neutral-800">
                {currentMatch ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditLinkSnapshotId('');
                      const { pins: nextPins, videos: nextVideos } = unlinkPinFromLayerVideos({
                        pins,
                        videos: node.videos,
                        pinId: targetPin.id,
                        layer: activeLayer,
                      });
                      setPins(nextPins);
                      onUpdateNode(node.id, { pins: nextPins, videos: nextVideos });
                      setEditingLinkPin(null);
                    }}
                    className="text-[11px] text-red-700 hover:text-red-900 dark:text-red-400 dark:hover:text-red-300 flex items-center gap-1 font-medium cursor-pointer"
                  >
                    <Unlink className="w-3 h-3" />
                    <span>{t('pinning.unlinkVideo')}</span>
                  </button>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingLinkPin(null)}
                    className="px-2.5 py-1 text-xs text-[#5c584e] hover:text-[#1f1d18] dark:text-neutral-400 dark:hover:text-neutral-200 font-medium cursor-pointer"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveExistingPinLink}
                    className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg shadow-sm transition-colors cursor-pointer"
                  >
                    {t('pinning.saveLink')}
                  </button>
                </div>
              </div>
            </div>
          </>
        );
      })()}

      {/* Roll-over Video Preview Card or Text Tooltip for existing pins */}
      {hoveredPin && !popupPos && !editingLinkPin && !draggingPinId && (() => {
        const livePin = pins.find((p) => p.id === hoveredPin.pinId);
        if (!livePin) return null;

        const linkedMatch = getLinkedVideoAndSnapshotForPin(livePin, node.videos);

        if (linkedMatch) {
          const { videoRef, videoKey, snapshot: linkedSnap } = linkedMatch;
          const pinVideoId = videoRef.globalId;
          const pinVideoTitle = getVideoTitleByGlobalId(pinVideoId);
          const isLoopOn =
            typeof previewLoopOverrides[linkedSnap.id] === 'boolean'
              ? previewLoopOverrides[linkedSnap.id]
              : isSnapshotLoopEnabled(linkedSnap);

          const handleToggleRolloverLoop = () => {
            const nextLoop = !isLoopOn;
            if (isReadOnly) {
              setPreviewLoopOverrides((prev) => ({ ...prev, [linkedSnap.id]: nextLoop }));
              return;
            }
            setPreviewLoopOverrides((prev) => {
              if (!(linkedSnap.id in prev)) return prev;
              const copy = { ...prev };
              delete copy[linkedSnap.id];
              return copy;
            });
            const nextVideos = updateLayerVideoSnapshotLoop({
              videos: node.videos,
              layer: livePin.type,
              videoKey,
              snapshotId: linkedSnap.id,
              loop: nextLoop,
            });
            onUpdateNode(node.id, { videos: nextVideos });
          };

          const cardWidth = typeof window !== 'undefined' ? Math.min(396, window.innerWidth - 24) : 380;
          const estimatedHeight = 336;
          const clampedLeft =
            typeof window !== 'undefined'
              ? Math.max(12, Math.min(hoveredPin.x - cardWidth / 2, window.innerWidth - cardWidth - 12))
              : hoveredPin.x;
          const preferTop = hoveredPin.y - estimatedHeight - 10;
          const clampedTop =
            typeof window !== 'undefined'
              ? preferTop >= 12
                ? preferTop
                : Math.min(hoveredPin.pinBottomY + 10, Math.max(12, window.innerHeight - estimatedHeight - 12))
              : hoveredPin.y;

          const showSnapshotNote =
            Boolean(linkedSnap.comment?.trim()) &&
            linkedSnap.comment.trim() !== livePin.text.trim();

          return (
            <div
              onMouseEnter={cancelHoverClose}
              onMouseLeave={scheduleHoverClose}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              style={{ left: clampedLeft, top: clampedTop, width: cardWidth }}
              className="fixed z-50 pointer-events-auto rounded-2xl overflow-hidden bg-[#ebe7de]/98 dark:bg-neutral-900/98 border border-[#c3beb1] dark:border-neutral-700 shadow-2xl backdrop-blur-md"
            >
              {/* Header */}
              <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-[#d4cfc3] dark:border-neutral-800">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    style={{ backgroundColor: LAYER_COLORS[livePin.type] }}
                    className="w-5 h-5 rounded-full text-white text-[10px] font-bold flex items-center justify-center shrink-0"
                  >
                    {livePin.num}
                  </span>
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[10px] font-bold bg-blue-600/15 text-blue-800 dark:bg-blue-600/25 dark:text-blue-300 border border-blue-600/30 dark:border-blue-500/35 shrink-0 tabular-nums">
                    <Play className="w-2.5 h-2.5 fill-current" />
                    <span>{formatSnapshotRange(linkedSnap)}</span>
                  </span>
                  <span className="text-[11px] font-semibold text-[#2b2924] dark:text-neutral-200 truncate">
                    {pinVideoTitle}
                  </span>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={handleToggleRolloverLoop}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer shrink-0 ${
                      isLoopOn
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-500/60'
                        : 'bg-[#dcd7cc] hover:bg-[#d2ccbf] text-[#5c584e] border-[#c3beb1] dark:bg-neutral-800 dark:hover:bg-neutral-700 dark:text-neutral-400 dark:border-neutral-700'
                    }`}
                    title={isLoopOn ? t('videoPlayer.loopOn') : t('videoPlayer.loopOff')}
                  >
                    <Repeat className="w-2.5 h-2.5" />
                    <span>{isLoopOn ? t('videoPlayer.loopOn') : t('videoPlayer.loopOff')}</span>
                  </button>

                  {onOpenVideoAtTimestamp && (
                    <button
                      type="button"
                      onClick={() => onOpenVideoAtTimestamp(livePin.type, videoKey, linkedSnap.time)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer shrink-0"
                      title={t('pinning.openFullVideo')}
                    >
                      <ExternalLink className="w-2.5 h-2.5" />
                      <span>{t('pinning.openFullVideo')}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Embedded Looping YouTube Player for the linked timestamp/range */}
              <div className="relative w-full aspect-video bg-black">
                <VideoRangePreviewPlayer
                  videoId={pinVideoId}
                  title={pinVideoTitle}
                  startTime={linkedSnap.time}
                  endTime={linkedSnap.endTime ?? null}
                  loopEnabled={isLoopOn}
                  className="w-full h-full"
                />
              </div>

              {/* Complementary comments footer */}
              <div className="px-3 py-2 space-y-1.5 text-xs">
                <p className="text-[#2b2924] dark:text-neutral-100 font-medium leading-snug line-clamp-2 break-words">
                  {livePin.text}
                </p>

                {showSnapshotNote && (
                  <p className="text-[11px] text-[#5c584e] dark:text-neutral-400 leading-snug line-clamp-2 break-words">
                    <span className="font-semibold text-[#3a362e] dark:text-neutral-300">
                      {t('pinning.videoMarkNote')}:{' '}
                    </span>
                    {linkedSnap.comment}
                  </p>
                )}

                {!isReadOnly && (
                  <div className="flex items-center justify-end pt-0.5">
                    <button
                      type="button"
                      onClick={() => openExistingPinLinkPopover(livePin, hoveredPin.x, hoveredPin.y)}
                      className="inline-flex items-center gap-1 text-[10px] font-medium text-[#5c584e] hover:text-blue-700 dark:text-neutral-400 dark:hover:text-blue-400 cursor-pointer"
                    >
                      <Link2 className="w-3 h-3" />
                      <span>{t('pinning.editVideoLink')}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        }

        return (
          <div
            style={{ left: hoveredPin.x, top: hoveredPin.y }}
            className="fixed z-50 pointer-events-none -translate-x-1/2 -translate-y-full mb-2 px-3 py-1.5 rounded-lg bg-[#ebe7de]/95 dark:bg-neutral-900/95 border border-[#c3beb1] dark:border-neutral-700/80 text-[#2b2924] dark:text-white text-xs font-medium max-w-xs shadow-2xl backdrop-blur-sm"
          >
            {livePin.text}
          </div>
        );
      })()}
    </div>
  );
};
