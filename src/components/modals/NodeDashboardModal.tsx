import React, { useRef, useState, useEffect } from 'react';
import {
  ActorItem,
  CommentPin,
  GlobalVideo,
  LabelItem,
  NodeActorAssignment,
  WorkflowNode,
} from '../../types/workflow';
import {
  Archive,
  Box,
  Check,
  CheckSquare,
  ChevronDown,
  Clock,
  Columns2,
  Edit,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  LayoutGrid,
  Library,
  Link2,
  Map as MapIcon,
  MapPin,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelRight,
  PenTool,
  Play,
  Plus,
  Repeat,
  Settings2,
  Sparkles,
  Tag,
  Trash2,
  Unlink,
  UploadCloud,
  Video,
  Wand2,
  X,
} from 'lucide-react';
import { ShreddedImageIcon } from '../icons/ShreddedImageIcon';
import { ResolvedImg } from '../ResolvedImg';
import { VideoRangePreviewPlayer } from '../VideoRangePreviewPlayer';
import { useLanguage } from '../../hooks/useLanguage';
import { getContrastTextColor } from '../../utils/colorContrast';
import {
  NodeLayerKey,
  createSnapshotAndLinkPin,
  formatSnapshotRange,
  formatVideoTimestamp,
  getLayerVideos,
  getLinkedVideoAndSnapshotForPin,
  getVideoRefKey,
  isSnapshotLoopEnabled,
  parseVideoTimestamp,
  removeVideoFromLayer,
  syncLayerVideoSnapshotPinLink,
  unlinkDeletedPinFromVideos,
  unlinkPinFromLayerVideos,
  updateLayerVideoSnapshotLoop,
} from '../../utils/videoPinLinks';

interface NodeDashboardModalProps {
  node: WorkflowNode;
  globalVideos: GlobalVideo[];
  actors: ActorItem[];
  labels?: Record<string, LabelItem>;
  isReadOnly: boolean;
  isArchived?: boolean;
  hasApiKey: boolean;
  currentUserName: string;
  onClose: () => void;
  onUpdateNode: (nodeId: string, updates: Partial<WorkflowNode>) => void;
  onDeleteNode?: (nodeId: string) => void;
  onArchiveNode?: (nodeId: string) => void;
  onOpenPinning: (nodeId: string) => void;
  onOpenMapViewer: (nodeId: string) => void;
  onOpenGalleryPicker: () => void;
  onOpenMapGalleryPicker: () => void;
  onOpenActorLibrary: () => void;
  onInspectActor: (actor: ActorItem) => void;
  onOpenAiImage: (mode: 'create' | 'edit', targetKind: 'image' | 'map') => void;
  onOpenSketchStudio: (targetKind?: 'image' | 'map') => void;
  onOpenAddVideoToColumn: (column: NodeLayerKey) => void;
  onOpenVideoPlayer: (column: NodeLayerKey, videoKey: string, seekTime?: number) => void;
  onUploadMainImage: (file: File) => void;
  onUploadMapImage: (file: File) => void;
  onRemoveMap: () => void;
  onOpenLabelManager?: () => void;
}

type NodeDashboardViewMode = 'classic' | 'pins-side' | 'dual-media';

const VIEW_MODE_STORAGE_KEY = 'nodeDashboardViewMode';

const LAYER_COLORS: Record<NodeLayerKey, string> = {
  enfoque: '#2563eb',
  accion: '#f97316',
  descripcion: '#10b981',
};

export const NodeDashboardModal: React.FC<NodeDashboardModalProps> = ({
  node,
  globalVideos,
  actors,
  labels = {},
  isReadOnly,
  isArchived = false,
  hasApiKey,
  currentUserName,
  onClose,
  onUpdateNode,
  onDeleteNode,
  onArchiveNode,
  onOpenPinning,
  onOpenMapViewer,
  onOpenGalleryPicker,
  onOpenMapGalleryPicker,
  onOpenActorLibrary,
  onInspectActor,
  onOpenAiImage,
  onOpenSketchStudio,
  onOpenAddVideoToColumn,
  onOpenVideoPlayer,
  onUploadMainImage,
  onUploadMapImage,
  onRemoveMap,
  onOpenLabelManager,
}) => {
  const { t, tColumn } = useLanguage();
  const [mapSidePanelOpen, setMapSidePanelOpen] = useState(false);
  const [enfoqueText, setEnfoqueText] = useState(node.enfoque || '');
  const [accionText, setAccionText] = useState(node.accion || '');
  const [descripcionText, setDescripcionText] = useState(node.descripcion || '');
  const [actorPickerOpen, setActorPickerOpen] = useState(false);
  const [selectedPickActorId, setSelectedPickActorId] = useState('');
  const [selectedPickStateId, setSelectedPickStateId] = useState('');
  const [showDeletedImagePrompt, setShowDeletedImagePrompt] = useState(
    Boolean(node.imageDeletedFromAdmin && !node.image && !isReadOnly && !isArchived)
  );
  const [confirmPermanentDelete, setConfirmPermanentDelete] = useState(false);
  const [mainImgError, setMainImgError] = useState(false);
  const [mapImgError, setMapImgError] = useState(false);
  const [brokenActorIds, setBrokenActorIds] = useState<Set<string>>(new Set());

  // Pin-level floating video preview & timestamp linking state
  const [videoPopup, setVideoPopup] = useState<{
    pinId: string;
    x: number;
    y: number;
    bottomY: number;
  } | null>(null);
  const [isVideoPopupFullscreen, setIsVideoPopupFullscreen] = useState(false);
  const [previewLoopOverrides, setPreviewLoopOverrides] = useState<Record<string, boolean>>({});
  const [linkingPinId, setLinkingPinId] = useState<string | null>(null);
  const [linkSelectedVideoKey, setLinkSelectedVideoKey] = useState<string>('');
  const [linkSelectedSnapshotId, setLinkSelectedSnapshotId] = useState<string>('');
  const [linkNewTimestamp, setLinkNewTimestamp] = useState<string>('0:00');
  const [linkNewMarkNote, setLinkNewMarkNote] = useState<string>('');
  const [linkError, setLinkError] = useState<string | null>(null);

  // Dashboard layout view mode (Classic / Pins beside image / Scene + Map on top)
  const [viewMode, setViewMode] = useState<NodeDashboardViewMode>(() => {
    try {
      const saved = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      if (saved === 'classic' || saved === 'pins-side' || saved === 'dual-media') {
        return saved;
      }
    } catch {
      // Ignore storage errors
    }
    return 'classic';
  });
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const viewMenuCloseTimerRef = useRef<number | null>(null);
  const [hoveredPinId, setHoveredPinId] = useState<string | null>(null);
  const [layerPinsModalLayer, setLayerPinsModalLayer] = useState<NodeLayerKey | null>(null);
  const [expandedModalVideoPinId, setExpandedModalVideoPinId] = useState<string | null>(null);

  const handleSelectViewMode = (mode: NodeDashboardViewMode) => {
    setViewMode(mode);
    setViewMenuOpen(false);
    setHoveredPinId(null);
    if (mode !== 'dual-media') {
      setLayerPinsModalLayer(null);
      setExpandedModalVideoPinId(null);
    }
    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  };

  const openViewMenu = () => {
    if (viewMenuCloseTimerRef.current !== null) {
      window.clearTimeout(viewMenuCloseTimerRef.current);
      viewMenuCloseTimerRef.current = null;
    }
    setViewMenuOpen(true);
  };

  const scheduleCloseViewMenu = () => {
    if (viewMenuCloseTimerRef.current !== null) {
      window.clearTimeout(viewMenuCloseTimerRef.current);
    }
    viewMenuCloseTimerRef.current = window.setTimeout(() => {
      setViewMenuOpen(false);
      viewMenuCloseTimerRef.current = null;
    }, 150);
  };

  useEffect(() => {
    return () => {
      if (viewMenuCloseTimerRef.current !== null) {
        window.clearTimeout(viewMenuCloseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setEnfoqueText(node.enfoque || '');
    setAccionText(node.accion || '');
    setDescripcionText(node.descripcion || '');
    setActorPickerOpen(false);
    setSelectedPickActorId('');
    setSelectedPickStateId('');
    setLinkingPinId(null);
  }, [node.id, node.enfoque, node.accion, node.descripcion]);

  useEffect(() => {
    setVideoPopup(null);
    setIsVideoPopupFullscreen(false);
    setHoveredPinId(null);
    setLayerPinsModalLayer(null);
    setExpandedModalVideoPinId(null);
  }, [node.id]);

  useEffect(() => {
    if (!videoPopup && !layerPinsModalLayer) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (videoPopup) {
          if (isVideoPopupFullscreen) {
            setIsVideoPopupFullscreen(false);
          } else {
            setVideoPopup(null);
          }
        } else if (layerPinsModalLayer) {
          setLayerPinsModalLayer(null);
          setExpandedModalVideoPinId(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [videoPopup, isVideoPopupFullscreen, layerPinsModalLayer]);

  useEffect(() => {
    setShowDeletedImagePrompt(
      Boolean(node.imageDeletedFromAdmin && !node.image && !isReadOnly && !isArchived)
    );
    setConfirmPermanentDelete(false);
  }, [node.id, node.imageDeletedFromAdmin, isReadOnly, isArchived]);

  useEffect(() => {
    setMainImgError(false);
    if (node.image) {
      setShowDeletedImagePrompt(false);
      setConfirmPermanentDelete(false);
    }
  }, [node.id, node.image]);

  useEffect(() => {
    setMapImgError(false);
  }, [node.id, node.mapImage]);

  const mainFileInputRef = useRef<HTMLInputElement>(null);
  const mapFileInputRef = useRef<HTMLInputElement>(null);

  const handleSaveTextChanges = () => {
    if (
      enfoqueText === (node.enfoque || '') &&
      accionText === (node.accion || '') &&
      descripcionText === (node.descripcion || '')
    ) {
      return;
    }
    onUpdateNode(node.id, {
      enfoque: enfoqueText,
      accion: accionText,
      descripcion: descripcionText,
    });
  };

  const handleToggleCheck = (pinId: string, field: 'review' | 'done') => {
    if (isReadOnly) return;
    const nextPins = node.pins.map((p) =>
      p.id === pinId ? { ...p, [field]: !p[field] } : p
    );
    onUpdateNode(node.id, { pins: nextPins });
  };

  const handleAddReply = (pinId: string) => {
    if (isReadOnly) return;
    const replyText = prompt(t('dashboard.promptReply'));
    if (replyText && replyText.trim()) {
      const nextPins = node.pins.map((p) =>
        p.id === pinId
          ? {
              ...p,
              replies: [...p.replies, { author: currentUserName, text: replyText.trim() }],
            }
          : p
      );
      onUpdateNode(node.id, { pins: nextPins });
    }
  };

  const handleEditPin = (pinId: string) => {
    if (isReadOnly) return;
    const pin = node.pins.find((p) => p.id === pinId);
    if (!pin) return;
    const newText = prompt(t('dashboard.promptEditComment'), pin.text);
    if (newText && newText.trim() && newText !== pin.text) {
      const nextPins = node.pins.map((p) =>
        p.id === pinId ? { ...p, text: newText.trim(), edited: true } : p
      );
      onUpdateNode(node.id, { pins: nextPins });
    }
  };

  const handleDeletePin = (pinId: string) => {
    if (isReadOnly) return;
    if (confirm(t('dashboard.confirmDeletePin'))) {
      const deletedPin = node.pins.find((p) => p.id === pinId);
      const nextPins = node.pins.filter((p) => p.id !== pinId);
      if (deletedPin) {
        const nextVideos = unlinkDeletedPinFromVideos(node.videos, deletedPin);
        if (nextVideos !== node.videos) {
          onUpdateNode(node.id, { pins: nextPins, videos: nextVideos });
          return;
        }
      }
      onUpdateNode(node.id, { pins: nextPins });
    }
  };

  const handleRemoveColumnVideo = (col: NodeLayerKey, videoKey: string) => {
    if (isReadOnly) return;
    if (confirm(t('dashboard.confirmRemoveVideo'))) {
      const { videos: nextVideos, pins: nextPins } = removeVideoFromLayer({
        videos: node.videos,
        pins: node.pins || [],
        layer: col,
        videoKey,
      });
      if (nextPins !== node.pins) {
        onUpdateNode(node.id, { videos: nextVideos, pins: nextPins });
      } else {
        onUpdateNode(node.id, { videos: nextVideos });
      }
    }
  };

  const openPinLinkEditor = (pin: CommentPin) => {
    if (isReadOnly) return;
    if (linkingPinId === pin.id) {
      setLinkingPinId(null);
      return;
    }
    const layerVideos = getLayerVideos(node.videos, pin.type);
    if (layerVideos.length === 0) return;
    const currentMatch = getLinkedVideoAndSnapshotForPin(pin, node.videos);
    const defaultVideoKey = currentMatch?.videoKey || getVideoRefKey(layerVideos[0]);
    setLinkingPinId(pin.id);
    setLinkSelectedVideoKey(defaultVideoKey);
    setLinkSelectedSnapshotId(currentMatch?.snapshot.id || '');
    setLinkNewTimestamp('0:00');
    setLinkNewMarkNote('');
    setLinkError(null);
  };

  const handleSavePinVideoLink = (pin: CommentPin) => {
    if (isReadOnly) return;
    const layerVideos = getLayerVideos(node.videos, pin.type);
    if (layerVideos.length === 0) {
      setLinkingPinId(null);
      return;
    }

    if (!linkSelectedSnapshotId) {
      const { pins: nextPins, videos: nextVideos } = unlinkPinFromLayerVideos({
        pins: node.pins || [],
        videos: node.videos,
        pinId: pin.id,
        layer: pin.type,
      });
      onUpdateNode(node.id, { pins: nextPins, videos: nextVideos });
      if (videoPopup?.pinId === pin.id) {
        setVideoPopup(null);
        setIsVideoPopupFullscreen(false);
      }
      setLinkingPinId(null);
      return;
    }

    const activeVideoKey = linkSelectedVideoKey || getVideoRefKey(layerVideos[0]);

    if (linkSelectedSnapshotId === '__new__') {
      const parsedTime = parseVideoTimestamp(linkNewTimestamp);
      if (parsedTime === null) {
        setLinkError(t('pinning.invalidTimestamp'));
        return;
      }
      const { pins: nextPins, videos: nextVideos } = createSnapshotAndLinkPin({
        pins: node.pins || [],
        videos: node.videos,
        layer: pin.type,
        videoKey: activeVideoKey,
        time: parsedTime,
        comment: linkNewMarkNote.trim() || pin.text,
        pinId: pin.id,
      });
      onUpdateNode(node.id, { pins: nextPins, videos: nextVideos });
      setLinkingPinId(null);
      return;
    }

    const { pins: nextPins, videos: nextVideos } = syncLayerVideoSnapshotPinLink({
      pins: node.pins || [],
      videos: node.videos,
      layer: pin.type,
      videoKey: activeVideoKey,
      snapshotId: linkSelectedSnapshotId,
      pinId: pin.id,
    });
    onUpdateNode(node.id, { pins: nextPins, videos: nextVideos });
    setLinkingPinId(null);
  };

  const handleUnlinkPinVideo = (pin: CommentPin) => {
    if (isReadOnly) return;
    const { pins: nextPins, videos: nextVideos } = unlinkPinFromLayerVideos({
      pins: node.pins || [],
      videos: node.videos,
      pinId: pin.id,
      layer: pin.type,
    });
    onUpdateNode(node.id, { pins: nextPins, videos: nextVideos });
    if (videoPopup?.pinId === pin.id) {
      setVideoPopup(null);
      setIsVideoPopupFullscreen(false);
    }
    setLinkingPinId(null);
  };

  const renderLayerVideosSection = (layer: NodeLayerKey) => {
    const layerVideos = getLayerVideos(node.videos, layer);
    const accentClasses =
      layer === 'enfoque'
        ? {
            icon: 'text-blue-700 dark:text-blue-400',
            cardBorder: 'border-blue-600/35 dark:border-blue-500/30',
            title: 'text-blue-700 dark:text-blue-400',
            addBtn:
              'bg-blue-600/12 hover:bg-blue-600/20 text-blue-800 border-blue-600/35 dark:bg-blue-600/20 dark:hover:bg-blue-600/30 dark:text-blue-300 dark:border-blue-500/40',
          }
        : layer === 'accion'
        ? {
            icon: 'text-orange-700 dark:text-orange-400',
            cardBorder: 'border-orange-600/35 dark:border-orange-500/30',
            title: 'text-orange-700 dark:text-orange-400',
            addBtn:
              'bg-orange-600/12 hover:bg-orange-600/20 text-orange-800 border-orange-600/35 dark:bg-orange-600/20 dark:hover:bg-orange-600/30 dark:text-orange-300 dark:border-orange-500/40',
          }
        : {
            icon: 'text-emerald-700 dark:text-emerald-400',
            cardBorder: 'border-emerald-600/35 dark:border-emerald-500/30',
            title: 'text-emerald-700 dark:text-emerald-400',
            addBtn:
              'bg-emerald-600/12 hover:bg-emerald-600/20 text-emerald-800 border-emerald-600/35 dark:bg-emerald-600/20 dark:hover:bg-emerald-600/30 dark:text-emerald-300 dark:border-emerald-500/40',
          };

    return (
      <div className="border-b border-[#d4cfc3] dark:border-neutral-800/80 pb-2 space-y-1.5">
        {layerVideos.length === 0 ? (
          !isReadOnly ? (
            <button
              type="button"
              onClick={() => onOpenAddVideoToColumn(layer)}
              className="w-full py-1 text-[11px] text-[#5c584e] hover:text-[#1f1d18] dark:text-neutral-400 dark:hover:text-neutral-200 border border-dashed border-[#b8b2a4] hover:border-[#8f897d] dark:border-neutral-800 dark:hover:border-neutral-700 rounded-lg flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>{t('dashboard.addVideo')}</span>
            </button>
          ) : (
            <span className="block text-[10px] text-[#6e695d] dark:text-neutral-500 py-0.5">
              {t('dashboard.noVideosOnLayer')}
            </span>
          )
        ) : (
          <>
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[10px] font-semibold text-[#5c584e] dark:text-neutral-400 flex items-center gap-1 tabular-nums">
                <Video className={`w-3 h-3 shrink-0 ${accentClasses.icon}`} />
                <span>{t('dashboard.layerVideosCount', { count: layerVideos.length })}</span>
              </span>
              {!isReadOnly && (
                <button
                  type="button"
                  onClick={() => onOpenAddVideoToColumn(layer)}
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold border flex items-center gap-0.5 transition-colors cursor-pointer shrink-0 ${accentClasses.addBtn}`}
                >
                  <Plus className="w-2.5 h-2.5" />
                  <span>{t('dashboard.addVideo')}</span>
                </button>
              )}
            </div>

            <div
              className={`max-h-36 overflow-y-auto grid gap-1.5 pr-0.5 ${
                layerVideos.length === 1
                  ? 'grid-cols-1'
                  : layerVideos.length === 2
                  ? 'grid-cols-2'
                  : 'grid-cols-3'
              }`}
            >
              {layerVideos.map((vRef) => {
                const vKey = getVideoRefKey(vRef);
                const videoTitle =
                  globalVideos.find((g) => g.id === vRef.globalId)?.name || t('dashboard.videoRef');
                const markCount = vRef.snapshots?.length || 0;

                if (layerVideos.length === 1) {
                  return (
                    <div
                      key={vKey}
                      className={`min-w-0 flex items-center gap-2 bg-[#ebe7de] dark:bg-neutral-900 border ${accentClasses.cardBorder} p-1.5 rounded-lg group/v`}
                    >
                      <img
                        src={`https://img.youtube.com/vi/${vRef.globalId}/mqdefault.jpg`}
                        alt="Ref"
                        className="w-10 h-6 object-cover rounded cursor-pointer shrink-0"
                        onClick={() => onOpenVideoPlayer(layer, vKey)}
                      />
                      <span
                        onClick={() => onOpenVideoPlayer(layer, vKey)}
                        className={`text-[11px] font-medium ${accentClasses.title} hover:underline truncate flex-1 cursor-pointer`}
                        title={videoTitle}
                      >
                        {videoTitle}
                      </span>
                      {markCount > 0 && (
                        <span
                          className="text-[9px] font-mono px-1 py-0.2 rounded bg-[#dcd7cc] dark:bg-neutral-800 text-[#5c584e] dark:text-neutral-400 shrink-0 tabular-nums"
                          title={t('videoPlayer.marksTitle', { count: markCount })}
                        >
                          {markCount}
                        </span>
                      )}
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() => handleRemoveColumnVideo(layer, vKey)}
                          className="text-[#5c584e] hover:text-red-700 dark:text-neutral-500 dark:hover:text-red-400 p-0.5 cursor-pointer shrink-0"
                          title={t('dashboard.removeVideo')}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                }

                return (
                  <div
                    key={vKey}
                    className={`min-w-0 flex flex-col overflow-hidden bg-[#ebe7de] dark:bg-neutral-900 border ${accentClasses.cardBorder} rounded-lg group/v`}
                  >
                    <div
                      onClick={() => onOpenVideoPlayer(layer, vKey)}
                      className="relative aspect-video w-full bg-black overflow-hidden cursor-pointer"
                      title={videoTitle}
                    >
                      <img
                        src={`https://img.youtube.com/vi/${vRef.globalId}/mqdefault.jpg`}
                        alt={videoTitle}
                        className="w-full h-full object-cover group-hover/v:scale-105 transition-transform duration-200"
                      />
                      <div className="absolute inset-0 bg-black/15 group-hover/v:bg-black/30 transition-colors flex items-center justify-center">
                        <span className="w-5 h-5 rounded-full bg-black/70 text-white flex items-center justify-center opacity-85 group-hover/v:opacity-100 group-hover/v:scale-110 transition-all">
                          <Play className="w-2.5 h-2.5 fill-current ml-0.5" />
                        </span>
                      </div>
                      {markCount > 0 && (
                        <span
                          className="absolute bottom-0.5 left-0.5 text-[9px] font-mono leading-none px-1 py-0.5 rounded bg-black/75 text-white tabular-nums"
                          title={t('videoPlayer.marksTitle', { count: markCount })}
                        >
                          {markCount}
                        </span>
                      )}
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveColumnVideo(layer, vKey);
                          }}
                          className="absolute top-0.5 right-0.5 w-4 h-4 rounded bg-black/70 hover:bg-red-600 text-white flex items-center justify-center opacity-80 group-hover/v:opacity-100 transition-colors cursor-pointer"
                          title={t('dashboard.removeVideo')}
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>
                    <span
                      onClick={() => onOpenVideoPlayer(layer, vKey)}
                      className={`px-1.5 py-0.5 text-[10px] font-medium ${accentClasses.title} hover:underline truncate cursor-pointer`}
                      title={videoTitle}
                    >
                      {videoTitle}
                    </span>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    );
  };

  const sceneActors = node.actors || [];
  const pickedActor = actors.find((a) => a.id === selectedPickActorId) || actors[0] || null;

  const handleToggleActorPicker = () => {
    if (isReadOnly) return;
    if (!actorPickerOpen) {
      const first = actors[0];
      setSelectedPickActorId(first?.id || '');
      setSelectedPickStateId(first?.states?.[0]?.id || '');
    }
    setActorPickerOpen((prev) => !prev);
  };

  const handleSelectPickActor = (actorId: string) => {
    setSelectedPickActorId(actorId);
    const target = actors.find((a) => a.id === actorId);
    setSelectedPickStateId(target?.states?.[0]?.id || '');
  };

  const handleConfirmAddActor = () => {
    if (isReadOnly || !pickedActor) return;
    const chosenState =
      pickedActor.states.find((s) => s.id === selectedPickStateId) || pickedActor.states[0];
    const nextAssignment: NodeActorAssignment = {
      id: `assign-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      actorId: pickedActor.id,
      stateId: chosenState?.id || '',
      stateLabel: chosenState?.label || t('dashboard.stateFallback'),
    };
    onUpdateNode(node.id, { actors: [...sceneActors, nextAssignment] });
    setActorPickerOpen(false);
  };

  const handleChangeSceneActorState = (assignmentId: string, nextStateId: string) => {
    if (isReadOnly) return;
    const nextActors = sceneActors.map((item) => {
      if (item.id !== assignmentId) return item;
      const actor = actors.find((a) => a.id === item.actorId);
      const nextState = actor?.states.find((s) => s.id === nextStateId);
      return {
        ...item,
        stateId: nextState?.id || nextStateId,
        stateLabel: nextState?.label || item.stateLabel,
      };
    });
    onUpdateNode(node.id, { actors: nextActors });
  };

  const handleRemoveSceneActor = (assignmentId: string) => {
    if (isReadOnly) return;
    const nextActors = sceneActors.filter((item) => item.id !== assignmentId);
    onUpdateNode(node.id, { actors: nextActors });
  };

  const countEnfoque = node.pins.filter((p) => p.type === 'enfoque').length;
  const countAccion = node.pins.filter((p) => p.type === 'accion').length;
  const countDescripcion = node.pins.filter((p) => p.type === 'descripcion').length;

  const hoveredPin =
    viewMode === 'pins-side' && hoveredPinId
      ? (node.pins || []).find((p) => p.id === hoveredPinId) || null
      : null;

  const getPinLoopState = (snapshotId: string, snapshot: { time: number; endTime?: number | null; loop?: boolean }) => {
    if (typeof previewLoopOverrides[snapshotId] === 'boolean') {
      return previewLoopOverrides[snapshotId];
    }
    return isSnapshotLoopEnabled(snapshot as any);
  };

  const handleTogglePinSnapshotLoop = (
    layer: NodeLayerKey,
    videoKey: string,
    snapshotId: string,
    currentLoop: boolean
  ) => {
    const nextLoop = !currentLoop;
    if (isReadOnly) {
      setPreviewLoopOverrides((prev) => ({ ...prev, [snapshotId]: nextLoop }));
      return;
    }
    setPreviewLoopOverrides((prev) => {
      if (!(snapshotId in prev)) return prev;
      const copy = { ...prev };
      delete copy[snapshotId];
      return copy;
    });
    const nextVideos = updateLayerVideoSnapshotLoop({
      videos: node.videos,
      layer,
      videoKey,
      snapshotId,
      loop: nextLoop,
    });
    onUpdateNode(node.id, { videos: nextVideos });
  };

  const renderMapPanelContent = (options?: { showCloseButton?: boolean }) => {
    const showClose = options?.showCloseButton !== false;
    return (
      <div className="p-3 bg-[#e0dbd0] dark:bg-neutral-950 border border-amber-600/35 dark:border-amber-500/30 rounded-xl space-y-2.5 shadow-xl animate-in fade-in duration-200">
        {showClose && (
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1">
              <MapIcon className="w-3.5 h-3.5" />
              <span>{t('dashboard.mapRefTitle')}</span>
            </span>
            <button
              onClick={() => setMapSidePanelOpen(false)}
              className="text-[#5c584e] hover:text-[#1f1d18] dark:text-neutral-500 dark:hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {node.mapImage ? (
          <div className="space-y-2">
            <div
              onClick={() => (mapImgError ? !isReadOnly && onOpenMapGalleryPicker() : onOpenMapViewer(node.id))}
              className="aspect-video rounded-lg overflow-hidden bg-black border border-amber-600/40 dark:border-amber-500/40 cursor-pointer group relative shadow-md"
              title={mapImgError ? t('dashboard.mapLibrary') : t('dashboard.openFullscreenMapTitle')}
            >
              {mapImgError ? (
                <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 p-3 text-center bg-red-950/35 text-red-200">
                  <ShreddedImageIcon className="w-8 h-8 text-red-400" />
                  <p className="text-[11px] font-medium leading-snug">{t('dashboard.mapUnavailable')}</p>
                </div>
              ) : (
                <>
                  <ResolvedImg
                    src={node.mapImage}
                    alt={node.mapName}
                    referrerPolicy="no-referrer"
                    onError={() => setMapImgError(true)}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                  />
                  <div className="absolute inset-0 bg-black/20 group-hover:bg-black/0 transition-colors flex items-center justify-center">
                    <span className="px-2 py-1 rounded bg-black/80 text-amber-300 text-[10px] font-bold opacity-0 group-hover:opacity-100 transition-opacity">
                      {t('dashboard.openMapViewer')}
                    </span>
                  </div>
                </>
              )}
            </div>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[#3a362e] dark:text-neutral-300 font-medium truncate">
                {node.mapName || t('dashboard.defaultMapName')}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {!isReadOnly && (
                  <>
                    <button
                      type="button"
                      disabled={!hasApiKey}
                      onClick={() => onOpenAiImage('edit', 'map')}
                      title={
                        hasApiKey
                          ? t('dashboard.aiEditMapTitle')
                          : t('dashboard.configApiKeyTooltip')
                      }
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold flex items-center gap-1 border transition-colors ${
                        hasApiKey
                          ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-500/40 cursor-pointer'
                          : 'bg-[#dcd7cc]/70 text-[#7d776a] border-[#c8c3b6] dark:bg-neutral-800/60 dark:text-neutral-500 dark:border-neutral-800 cursor-not-allowed opacity-60'
                      }`}
                    >
                      <Wand2 className="w-3 h-3" />
                      <span>{t('dashboard.editImage')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
                          document.documentElement.requestFullscreen().catch(() => {});
                        }
                        onOpenSketchStudio('map');
                      }}
                      title={t('dashboard.sketchMapTooltip')}
                      className="px-2 py-0.5 rounded text-[11px] font-semibold flex items-center gap-1 border bg-indigo-600 hover:bg-indigo-500 text-white border-indigo-400/30 transition-colors cursor-pointer"
                    >
                      <PenTool className="w-3 h-3" />
                      <span>{t('dashboard.sketch')}</span>
                    </button>
                  </>
                )}
                {!isReadOnly && (
                  <button
                    onClick={onRemoveMap}
                    className="text-red-700 hover:text-red-900 dark:text-red-400 dark:hover:text-red-300 text-[11px] font-semibold cursor-pointer"
                  >
                    {t('common.remove')}
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <div
              onClick={() => !isReadOnly && mapFileInputRef.current?.click()}
              className={`border border-dashed rounded-lg p-3 text-center transition-colors ${
                !isReadOnly ? 'cursor-pointer' : ''
              } ${
                node.mapImageDeletedFromAdmin
                  ? 'border-red-600/60 bg-red-600/10 hover:bg-red-600/15 dark:border-red-500/60 dark:bg-red-950/25 dark:hover:bg-red-950/40'
                  : 'border-amber-600/50 dark:border-amber-500/40 hover:bg-amber-500/10'
              }`}
            >
              {node.mapImageDeletedFromAdmin ? (
                <div className="flex flex-col items-center gap-1">
                  <ShreddedImageIcon className="w-7 h-7 text-red-600 dark:text-red-500" />
                  <p className="text-xs text-red-800 dark:text-red-300 font-medium">{t('dashboard.mapDeletedAdmin')}</p>
                </div>
              ) : (
                <p className="text-xs text-amber-800 dark:text-amber-300 font-medium">{t('dashboard.pasteDropMap')}</p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {!isReadOnly && (
                <button
                  type="button"
                  disabled={!hasApiKey}
                  onClick={() => onOpenAiImage('create', 'map')}
                  title={
                    hasApiKey
                      ? t('dashboard.aiCreateMapTitle')
                      : t('dashboard.configApiKeyTooltip')
                  }
                  className={`py-1 px-2 text-xs font-semibold rounded-md border flex items-center justify-center gap-1 transition-colors whitespace-nowrap ${
                    hasApiKey
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-500/40 cursor-pointer'
                      : 'bg-[#dcd7cc]/70 text-[#7d776a] border-[#c8c3b6] dark:bg-neutral-800/60 dark:text-neutral-500 dark:border-neutral-800 cursor-not-allowed opacity-60'
                  }`}
                >
                  <Sparkles className="w-3 h-3 shrink-0" />
                  <span>{t('common.create')}</span>
                </button>
              )}
              {!isReadOnly && (
                <button
                  type="button"
                  onClick={() => {
                    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
                      document.documentElement.requestFullscreen().catch(() => {});
                    }
                    onOpenSketchStudio('map');
                  }}
                  title={t('dashboard.sketchMapCreateTooltip')}
                  className="py-1 px-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-md border border-indigo-400/30 flex items-center justify-center gap-1 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <PenTool className="w-3 h-3 shrink-0" />
                  <span>{t('dashboard.sketch1080p')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => mapFileInputRef.current?.click()}
                disabled={isReadOnly}
                className="py-1 px-2 text-xs text-[#3a362e] bg-[#dcd7cc] hover:bg-[#d2ccbf] border-[#c3beb1] dark:text-neutral-300 dark:bg-neutral-800 dark:hover:bg-neutral-700 dark:border-neutral-700 disabled:opacity-50 rounded-md border flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <FolderOpen className="w-3 h-3 shrink-0" />
                <span>{t('dashboard.browsePc')}</span>
              </button>
              <button
                type="button"
                onClick={onOpenMapGalleryPicker}
                className="py-1 px-2 text-xs text-white bg-amber-600 hover:bg-amber-500 rounded-md font-semibold flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <MapIcon className="w-3 h-3 shrink-0" />
                <span>{t('dashboard.mapLibrary')}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderMainSceneImageBox = (options?: { highlightPin?: CommentPin | null }) => {
    const highlightPin = options?.highlightPin || null;
    return (
      <div className="aspect-video rounded-xl overflow-hidden bg-[#dbd6ca] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-800 relative group shadow-inner">
        {node.image && !mainImgError ? (
          <div
            onClick={() => onOpenPinning(node.id)}
            className="w-full h-full cursor-pointer relative"
            title={t('dashboard.pinningTooltip')}
          >
            <ResolvedImg
              src={node.image}
              alt={node.title}
              referrerPolicy="no-referrer"
              onError={() => setMainImgError(true)}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
            />
            {!highlightPin && (
              <div className="absolute inset-0 pb-12 bg-blue-600/0 group-hover:bg-blue-600/20 transition-colors flex items-center justify-center">
                <span className="px-3 py-1.5 rounded-lg bg-black/80 border border-white/20 text-white text-xs font-semibold shadow-lg opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1.5">
                  <Edit className="w-3.5 h-3.5 text-blue-400" />
                  <span>{t('dashboard.fullscreenPinning')}</span>
                </span>
              </div>
            )}

            {/* Exact Pin Location Marker on Hover (View Mode 2) */}
            {highlightPin && (
              <div
                style={{ left: `${highlightPin.x}%`, top: `${highlightPin.y}%` }}
                className="absolute z-20 pointer-events-none -translate-x-1/2 -translate-y-full"
              >
                <div className="relative flex flex-col items-center">
                  <span
                    style={{ backgroundColor: LAYER_COLORS[highlightPin.type] }}
                    className="mb-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold text-white shadow-lg border border-white/60 whitespace-nowrap"
                  >
                    #{highlightPin.num} · {tColumn(highlightPin.type)}
                  </span>
                  <div className="relative flex items-center justify-center">
                    <span
                      style={{ backgroundColor: LAYER_COLORS[highlightPin.type] }}
                      className="absolute w-9 h-9 rounded-full opacity-45 animate-ping"
                    />
                    <span
                      style={{ backgroundColor: LAYER_COLORS[highlightPin.type] }}
                      className="relative w-7 h-7 rounded-full text-white text-xs font-bold flex items-center justify-center border-2 border-white shadow-2xl"
                    >
                      {highlightPin.num}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : node.image && mainImgError ? (
          <div
            onClick={() => !isReadOnly && onOpenGalleryPicker()}
            className={`w-full h-full pb-12 border-2 border-dashed border-amber-600/70 dark:border-amber-500/70 bg-amber-600/10 dark:bg-amber-950/25 flex flex-col items-center justify-center p-4 text-center transition-colors ${
              !isReadOnly ? 'hover:border-amber-500 hover:bg-amber-600/15 dark:hover:bg-amber-950/40 cursor-pointer' : ''
            }`}
          >
            <ShreddedImageIcon className="w-9 h-9 text-amber-600 dark:text-amber-400 mb-1" />
            <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
              {t('dashboard.imageUnavailable')}
            </p>
            <p className="text-[10px] text-amber-800/90 dark:text-amber-300/80 mt-0.5 max-w-xs leading-snug">
              {node.image.startsWith('/uploads/')
                ? t('dashboard.imageUnavailableLocalHint')
                : t('dashboard.imageUnavailableHint')}
            </p>
          </div>
        ) : node.imageDeletedFromAdmin ? (
          <div
            onClick={() => !isReadOnly && setShowDeletedImagePrompt(true)}
            className={`w-full h-full pb-12 border-2 border-dashed border-red-600/70 dark:border-red-500/70 bg-red-600/10 dark:bg-red-950/25 flex flex-col items-center justify-center p-4 text-center transition-colors ${
              !isReadOnly ? 'hover:border-red-500 hover:bg-red-600/15 dark:hover:border-red-400 dark:hover:bg-red-950/40 cursor-pointer' : ''
            }`}
          >
            <ShreddedImageIcon className="w-10 h-10 text-red-600 dark:text-red-500 mb-1.5" />
            <p className="text-xs font-semibold text-red-800 dark:text-red-300">
              {t('dashboard.imageDeletedAdmin')}
            </p>
            {!isReadOnly && (
              <p className="text-[10px] text-red-700/80 dark:text-red-300/70 mt-0.5">
                {t('dashboard.clickToDecide')}
              </p>
            )}
          </div>
        ) : (
          <div
            onClick={() => !isReadOnly && mainFileInputRef.current?.click()}
            className="w-full h-full pb-12 border-2 border-dashed border-[#b6b0a2] dark:border-neutral-700 hover:border-blue-600 dark:hover:border-blue-500 flex flex-col items-center justify-center p-4 text-center cursor-pointer transition-colors"
          >
            <UploadCloud className="w-7 h-7 text-[#6e695d] dark:text-neutral-500 mb-1.5" />
            <p className="text-xs font-medium text-[#2b2924] dark:text-neutral-200">{t('dashboard.pasteDropScene')}</p>
            <p className="text-[10px] text-[#5c584e] dark:text-neutral-500 mt-0.5">{t('dashboard.clickBrowseDevice')}</p>
          </div>
        )}

        {/* Main Image Actions Overlay (translucent at rest, clear & crisp on roll-over) */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-x-0 bottom-0 z-10 p-1.5 bg-gradient-to-t from-black/25 via-black/10 to-transparent hover:from-black/65 hover:via-black/40 transition-all duration-200 group/actions"
        >
          <div className="grid grid-cols-2 gap-1.5">
            {!isReadOnly && (
              <button
                type="button"
                disabled={!hasApiKey}
                onClick={() => onOpenAiImage(node.image ? 'edit' : 'create', 'image')}
                title={
                  !hasApiKey
                    ? t('dashboard.configApiKeyTooltip')
                    : node.image
                    ? t('dashboard.aiEditImageTitle')
                    : t('dashboard.aiCreateImageTitle')
                }
                className={`py-1 px-2 text-[11px] font-semibold rounded-lg border flex items-center justify-center gap-1.5 transition-all duration-200 whitespace-nowrap backdrop-blur-[2px] ${
                  hasApiKey
                    ? 'bg-emerald-600/35 group-hover/actions:bg-emerald-600/75 hover:!bg-emerald-500 text-white/80 group-hover/actions:text-white border-emerald-400/35 hover:border-emerald-300/80 shadow-sm cursor-pointer'
                    : 'bg-neutral-900/30 text-white/45 border-white/15 cursor-not-allowed opacity-60 group-hover/actions:opacity-80'
                }`}
              >
                {node.image ? (
                  <Wand2 className="w-3 h-3 shrink-0" />
                ) : (
                  <Sparkles className="w-3 h-3 shrink-0" />
                )}
                <span className="drop-shadow-sm">{node.image ? t('dashboard.editImage') : t('common.create')}</span>
              </button>
            )}
            {!isReadOnly && (
              <button
                type="button"
                onClick={() => {
                  if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
                    document.documentElement.requestFullscreen().catch(() => {});
                  }
                  onOpenSketchStudio('image');
                }}
                title={t('dashboard.sketchImageTooltip')}
                className="py-1 px-2 text-[11px] font-semibold text-white/80 group-hover/actions:text-white bg-indigo-600/35 group-hover/actions:bg-indigo-600/75 hover:!bg-indigo-500 rounded-lg border border-indigo-400/35 hover:border-indigo-300/80 shadow-sm flex items-center justify-center gap-1.5 transition-all duration-200 whitespace-nowrap backdrop-blur-[2px] cursor-pointer"
              >
                <PenTool className="w-3 h-3 shrink-0" />
                <span className="drop-shadow-sm">{t('dashboard.sketch1080p')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => mainFileInputRef.current?.click()}
              disabled={isReadOnly}
              className="py-1 px-2 text-[11px] font-semibold text-white/80 group-hover/actions:text-white bg-neutral-900/35 group-hover/actions:bg-neutral-900/75 hover:!bg-neutral-800 border-white/25 hover:border-white/55 disabled:opacity-45 rounded-lg border flex items-center justify-center gap-1.5 transition-all duration-200 whitespace-nowrap backdrop-blur-[2px] cursor-pointer"
            >
              <FolderOpen className="w-3 h-3 shrink-0" />
              <span className="drop-shadow-sm">{t('dashboard.browsePc')}</span>
            </button>
            <button
              type="button"
              onClick={onOpenGalleryPicker}
              className="py-1 px-2 text-[11px] font-semibold text-white/80 group-hover/actions:text-white bg-blue-600/35 group-hover/actions:bg-blue-600/75 hover:!bg-blue-500 rounded-lg border border-blue-400/35 hover:border-blue-300/80 shadow-sm flex items-center justify-center gap-1.5 transition-all duration-200 whitespace-nowrap backdrop-blur-[2px] cursor-pointer"
            >
              <ImageIcon className="w-3 h-3 shrink-0" />
              <span className="drop-shadow-sm">{t('dashboard.gallery')}</span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderSceneWithSideTab = (options?: { widthClass?: string; highlightPin?: CommentPin | null }) => (
    <div className={`${options?.widthClass || 'w-full lg:w-[25.5rem]'} flex-shrink-0 flex items-start relative`}>
      {/* Left-side Tab for Map Space / Return to Scene Image */}
      <button
        type="button"
        onClick={() => setMapSidePanelOpen(!mapSidePanelOpen)}
        title={
          mapSidePanelOpen
            ? t('dashboard.backToSceneImage')
            : `${t('dashboard.mapSpace')}${node.mapImage ? ' ✓' : ''}`
        }
        className={`mt-8 flex flex-col items-center justify-center gap-1.5 py-3 px-1.5 rounded-l-xl rounded-r-none border border-r-0 text-[11px] font-bold tracking-wide transition-all cursor-pointer shrink-0 select-none ${
          mapSidePanelOpen
            ? 'bg-orange-500 hover:bg-orange-400 text-white border-orange-600 dark:bg-orange-500 dark:hover:bg-orange-400 dark:text-white dark:border-orange-400 shadow-md'
            : 'bg-yellow-400/90 hover:bg-yellow-400 text-neutral-950 border-yellow-500/80 dark:bg-yellow-400/90 dark:hover:bg-yellow-400 dark:text-neutral-950 dark:border-yellow-500/80 shadow-sm'
        }`}
      >
        {mapSidePanelOpen ? (
          <>
            <ImageIcon className="w-3.5 h-3.5 shrink-0" />
            <span className="[writing-mode:vertical-rl] rotate-180 whitespace-nowrap leading-none">
              {t('dashboard.backToSceneImage')}
            </span>
          </>
        ) : (
          <>
            <MapIcon className="w-3.5 h-3.5 shrink-0" />
            <span className="[writing-mode:vertical-rl] rotate-180 whitespace-nowrap leading-none">
              {t('dashboard.mapSpace')} {node.mapImage && '✓'}
            </span>
          </>
        )}
      </button>

      <div className="flex-1 min-w-0 flex flex-col gap-2">
        <div className="flex items-center justify-end">
          <span className="text-[11px] text-[#5c584e] dark:text-neutral-500">
            {mapSidePanelOpen
              ? node.mapImage
                ? t('dashboard.hintClickMap')
                : t('dashboard.hintNoMap')
              : node.image
              ? t('dashboard.hintClickPreview')
              : t('dashboard.hintNoImage')}
          </span>
        </div>

        {mapSidePanelOpen
          ? renderMapPanelContent({ showCloseButton: true })
          : renderMainSceneImageBox({ highlightPin: options?.highlightPin })}
      </div>
    </div>
  );

  const renderLayerColumns = (options?: {
    expanded?: boolean;
    showLayerPinsButton?: boolean;
  }) => {
    const isExpanded = Boolean(options?.expanded);
    const showPinsBtn = Boolean(options?.showLayerPinsButton);
    const textareaRows = isExpanded ? 7 : 5;

    const layerBtnMeta: Record<
      NodeLayerKey,
      { count: number; btnClass: string }
    > = {
      enfoque: {
        count: countEnfoque,
        btnClass:
          'bg-blue-600/12 hover:bg-blue-600/22 text-blue-800 border-blue-600/35 dark:bg-blue-600/20 dark:hover:bg-blue-600/30 dark:text-blue-300 dark:border-blue-500/40',
      },
      accion: {
        count: countAccion,
        btnClass:
          'bg-orange-600/12 hover:bg-orange-600/22 text-orange-800 border-orange-600/35 dark:bg-orange-600/20 dark:hover:bg-orange-600/30 dark:text-orange-300 dark:border-orange-500/40',
      },
      descripcion: {
        count: countDescripcion,
        btnClass:
          'bg-emerald-600/12 hover:bg-emerald-600/22 text-emerald-800 border-emerald-600/35 dark:bg-emerald-600/20 dark:hover:bg-emerald-600/30 dark:text-emerald-300 dark:border-emerald-500/40',
      },
    };

    const renderLayerPinsButton = (layer: NodeLayerKey) => {
      if (!showPinsBtn) return null;
      const meta = layerBtnMeta[layer];
      return (
        <div className="pt-2 border-t border-[#d4cfc3] dark:border-neutral-800/80">
          <button
            type="button"
            onClick={() => {
              setExpandedModalVideoPinId(null);
              setLayerPinsModalLayer(layer);
            }}
            className={`w-full py-1.5 px-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${meta.btnClass}`}
          >
            <MapPin className="w-3.5 h-3.5 shrink-0" />
            <span>
              {t('dashboard.openLayerPinsBtn', {
                layer: tColumn(layer),
                count: meta.count,
              })}
            </span>
          </button>
        </div>
      );
    };

    return (
      <div className={`flex-1 grid grid-cols-1 md:grid-cols-3 ${isExpanded ? 'gap-4' : 'gap-3'}`}>
        {/* Column 1: Enfoque (Scene Actors + Videos + Focus notes) */}
        <div className="flex flex-col bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c8c3b6] dark:border-neutral-800/90 rounded-xl p-3 space-y-2 min-w-0">
          {/* Scene Actors Section */}
          <div className="border-b border-[#d4cfc3] dark:border-neutral-800/80 pb-2 space-y-2">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold text-[#3a362e] dark:text-neutral-300 flex items-center gap-1.5 min-w-0 truncate">
                <Box className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0" />
                <span className="truncate tabular-nums">
                  {t('dashboard.sceneActorsCount', { count: sceneActors.length })}
                </span>
              </span>
              <div className="flex items-center gap-1 shrink-0">
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={handleToggleActorPicker}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      actorPickerOpen
                        ? 'bg-blue-600 text-white border-blue-500'
                        : 'bg-blue-600/12 hover:bg-blue-600/20 text-blue-800 border-blue-600/35 dark:bg-blue-600/20 dark:hover:bg-blue-600/30 dark:text-blue-300 dark:border-blue-500/40'
                    }`}
                  >
                    <Plus className="w-3 h-3 shrink-0" />
                    <span>{t('dashboard.addActor')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenActorLibrary}
                  title={t('dashboard.actorLibraryTitle')}
                  className="px-2 py-1 rounded-md text-[11px] font-medium bg-[#dcd7cc] hover:bg-[#d2ccbf] text-[#3a362e] border border-[#c3beb1] dark:bg-neutral-900 dark:hover:bg-neutral-800 dark:text-neutral-300 dark:border-neutral-700 flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Library className="w-3 h-3 shrink-0" />
                  <span>{t('dashboard.actorLibraryBtn')}</span>
                </button>
              </div>
            </div>

            {actorPickerOpen && !isReadOnly && (
              <div className="p-2 rounded-lg bg-[#ebe7de] dark:bg-neutral-900 border border-blue-600/35 dark:border-blue-500/40 space-y-1.5">
                {actors.length === 0 ? (
                  <div className="space-y-1.5 text-center py-1">
                    <p className="text-[11px] text-[#5c584e] dark:text-neutral-400">
                      {t('dashboard.noLibraryActors')}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setActorPickerOpen(false);
                        onOpenActorLibrary();
                      }}
                      className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold transition-colors cursor-pointer"
                    >
                      {t('dashboard.openActorLibCta')}
                    </button>
                  </div>
                ) : (
                  <>
                    <select
                      value={pickedActor?.id || ''}
                      onChange={(e) => handleSelectPickActor(e.target.value)}
                      className="w-full bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-700 rounded-md px-2 py-1 text-[11px] text-[#2b2924] dark:text-neutral-100 outline-none focus:border-blue-500"
                    >
                      {actors.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.category || t('actorLib.defaultCategory')})
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={selectedPickStateId || pickedActor?.states?.[0]?.id || ''}
                        onChange={(e) => setSelectedPickStateId(e.target.value)}
                        disabled={!pickedActor || pickedActor.states.length === 0}
                        className="flex-1 min-w-0 bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-700 rounded-md px-2 py-1 text-[11px] text-[#2b2924] dark:text-neutral-100 outline-none focus:border-blue-500 disabled:opacity-60"
                      >
                        {pickedActor && pickedActor.states.length > 0 ? (
                          pickedActor.states.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.label}
                            </option>
                          ))
                        ) : (
                          <option value="">{t('dashboard.noStatesDefined')}</option>
                        )}
                      </select>
                      <button
                        type="button"
                        onClick={handleConfirmAddActor}
                        className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                      >
                        {t('common.add')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {sceneActors.length === 0 ? (
              !actorPickerOpen && (
                <p className="text-[11px] text-[#6e695d] dark:text-neutral-500 py-0.5">
                  {t('dashboard.noActorsInScene')}
                </p>
              )
            ) : (
              <div className="max-h-32 overflow-y-auto space-y-1.5 pr-0.5">
                {sceneActors.map((item) => {
                  const actor = actors.find((a) => a.id === item.actorId);
                  const liveState = actor?.states.find((s) => s.id === item.stateId);
                  const stateColor = liveState?.color || '#3b82f6';
                  const hasMatchingState = Boolean(
                    actor && actor.states.some((s) => s.id === item.stateId)
                  );

                  return (
                    <div
                      key={item.id}
                      className="flex items-center gap-2 bg-[#ebe7de] dark:bg-neutral-900 border border-[#c8c3b6] dark:border-neutral-800 rounded-lg p-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => actor && onInspectActor(actor)}
                        disabled={!actor}
                        title={actor ? t('dashboard.inspectActorTitle') : t('dashboard.actorMissing')}
                        className={`w-7 h-7 rounded-md overflow-hidden border border-[#c3beb1] dark:border-neutral-700 bg-[#dcd7cc] dark:bg-neutral-950 flex items-center justify-center shrink-0 ${
                          actor
                            ? 'cursor-pointer hover:ring-2 hover:ring-blue-500/60 transition-all'
                            : 'opacity-60 cursor-default'
                        }`}
                      >
                        {actor?.thumbnailUrl && !brokenActorIds.has(actor.id) ? (
                          <ResolvedImg
                            src={actor.thumbnailUrl}
                            alt={actor.name}
                            referrerPolicy="no-referrer"
                            onError={() => {
                              setBrokenActorIds((prev) => {
                                const next = new Set(prev);
                                next.add(actor.id);
                                return next;
                              });
                            }}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Box className="w-3.5 h-3.5 text-[#5c584e] dark:text-neutral-400" />
                        )}
                      </button>

                      <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: stateColor }}
                          />
                          <span className="text-[11px] font-semibold text-[#2b2924] dark:text-neutral-100 truncate">
                            {actor ? actor.name : t('dashboard.actorMissing')}
                          </span>
                        </div>

                        {actor && actor.states.length > 0 ? (
                          <select
                            value={item.stateId}
                            disabled={isReadOnly}
                            onChange={(e) =>
                              handleChangeSceneActorState(item.id, e.target.value)
                            }
                            className="w-full bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-800 rounded px-1.5 py-0.5 text-[10px] text-[#3a362e] dark:text-neutral-300 outline-none focus:border-blue-500 disabled:opacity-70"
                          >
                            {!hasMatchingState && (
                              <option value={item.stateId}>
                                {item.stateLabel || t('dashboard.stateFallback')}
                              </option>
                            )}
                            {actor.states.map((st) => (
                              <option key={st.id} value={st.id}>
                                {st.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-[10px] text-[#5c584e] dark:text-neutral-400 truncate">
                            {item.stateLabel || t('dashboard.noStatesDefined')}
                          </span>
                        )}
                      </div>

                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() => handleRemoveSceneActor(item.id)}
                          title={t('dashboard.removeActorTitle')}
                          className="p-1 text-[#5c584e] hover:text-red-700 dark:text-neutral-500 dark:hover:text-red-400 shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Layer Videos Section (Enfoque) */}
          {renderLayerVideosSection('enfoque')}

          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-blue-700 dark:text-blue-400 uppercase tracking-wide">{tColumn('enfoque')}</span>
            <span className="text-[10px] font-mono px-1.5 py-0.2 rounded-full bg-blue-600/12 text-blue-800 border-blue-600/30 dark:bg-blue-600/20 dark:text-blue-300 dark:border-blue-500/30 border">
              {t('dashboard.pinsCount', { count: countEnfoque })}
            </span>
          </div>

          <textarea
            value={enfoqueText}
            onChange={(e) => setEnfoqueText(e.target.value)}
            onBlur={handleSaveTextChanges}
            rows={textareaRows}
            placeholder={t('dashboard.enfoquePlaceholder')}
            className="flex-1 w-full bg-transparent text-xs text-[#2b2924] dark:text-neutral-200 outline-none resize-none leading-relaxed placeholder:text-[#757065] dark:placeholder:text-neutral-600"
          />

          {renderLayerPinsButton('enfoque')}
        </div>

        {/* Column 2: Acción */}
        <div className="flex flex-col bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c8c3b6] dark:border-neutral-800/90 rounded-xl p-3 space-y-2 min-w-0">
          {renderLayerVideosSection('accion')}

          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-orange-700 dark:text-orange-400 uppercase tracking-wide">{tColumn('accion')}</span>
            <span className="text-[10px] font-mono px-1.5 py-0.2 rounded-full bg-orange-600/12 text-orange-800 border-orange-600/30 dark:bg-orange-600/20 dark:text-orange-300 dark:border-orange-500/30 border">
              {t('dashboard.pinsCount', { count: countAccion })}
            </span>
          </div>

          <textarea
            value={accionText}
            onChange={(e) => setAccionText(e.target.value)}
            onBlur={handleSaveTextChanges}
            rows={textareaRows}
            placeholder={t('dashboard.accionPlaceholder')}
            className="flex-1 w-full bg-transparent text-xs text-[#2b2924] dark:text-neutral-200 outline-none resize-none leading-relaxed placeholder:text-[#757065] dark:placeholder:text-neutral-600"
          />

          {renderLayerPinsButton('accion')}
        </div>

        {/* Column 3: Descripción */}
        <div className="flex flex-col bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c8c3b6] dark:border-neutral-800/90 rounded-xl p-3 space-y-2 min-w-0">
          {renderLayerVideosSection('descripcion')}

          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wide">{tColumn('descripcion')}</span>
            <span className="text-[10px] font-mono px-1.5 py-0.2 rounded-full bg-emerald-600/12 text-emerald-800 border-emerald-600/30 dark:bg-emerald-600/20 dark:text-emerald-300 dark:border-emerald-500/30 border">
              {t('dashboard.pinsCount', { count: countDescripcion })}
            </span>
          </div>

          <textarea
            value={descripcionText}
            onChange={(e) => setDescripcionText(e.target.value)}
            onBlur={handleSaveTextChanges}
            rows={textareaRows}
            placeholder={t('dashboard.descripcionPlaceholder')}
            className="flex-1 w-full bg-transparent text-xs text-[#2b2924] dark:text-neutral-200 outline-none resize-none leading-relaxed placeholder:text-[#757065] dark:placeholder:text-neutral-600"
          />

          {renderLayerPinsButton('descripcion')}
        </div>
      </div>
    );
  };

  const renderPinCard = (
    pin: CommentPin,
    options?: { enableImageHover?: boolean; showInlineVideoPreview?: boolean }
  ) => {
    const borderClass =
      pin.type === 'enfoque'
        ? 'border-l-blue-600 dark:border-l-blue-500'
        : pin.type === 'accion'
        ? 'border-l-orange-600 dark:border-l-orange-500'
        : 'border-l-emerald-600 dark:border-l-emerald-500';

    const pinLayerVideos = getLayerVideos(node.videos, pin.type);
    const linkedMatch = getLinkedVideoAndSnapshotForPin(pin, node.videos);
    const linkedVideoTitle = linkedMatch
      ? globalVideos.find((g) => g.id === linkedMatch.videoRef.globalId)?.name ||
        t('dashboard.videoRef')
      : '';
    const isPreviewOpen = Boolean(videoPopup?.pinId === pin.id && linkedMatch);
    const isLinkingOpen = Boolean(linkingPinId === pin.id && pinLayerVideos.length > 0 && !isReadOnly);
    const isHoveredOnImage = Boolean(options?.enableImageHover && hoveredPinId === pin.id);
    const isInlineVideoOpen = Boolean(
      options?.showInlineVideoPreview && expandedModalVideoPinId === pin.id && linkedMatch
    );

    const activeLinkVideo = isLinkingOpen
      ? pinLayerVideos.find((v) => getVideoRefKey(v) === linkSelectedVideoKey) ||
        pinLayerVideos[0]
      : null;

    const linkedLoopOn = linkedMatch
      ? getPinLoopState(linkedMatch.snapshot.id, linkedMatch.snapshot)
      : false;

    return (
      <div
        key={pin.id}
        onMouseEnter={options?.enableImageHover ? () => setHoveredPinId(pin.id) : undefined}
        onMouseLeave={
          options?.enableImageHover
            ? () => setHoveredPinId((prev) => (prev === pin.id ? null : prev))
            : undefined
        }
        className={`p-3 bg-[#ebe7de] dark:bg-neutral-900 border rounded-xl border-l-4 ${borderClass} space-y-2 transition-colors ${
          isHoveredOnImage
            ? 'border-blue-500/70 dark:border-blue-400/70 bg-[#e5e0d4] dark:bg-neutral-800/80 shadow-md'
            : 'border-[#c8c3b6] dark:border-neutral-800/90'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center flex-wrap gap-2 min-w-0">
            <span className="font-bold text-[#2b2924] dark:text-neutral-200">
              {t('dashboard.pinItemTitle', {
                num: pin.num,
                layer: tColumn(pin.type).toUpperCase(),
              })}
            </span>
            <span className="text-[11px] text-blue-700 dark:text-blue-400 font-medium">
              {t('dashboard.byAuthor', { author: pin.author })}
            </span>
            {pin.edited && (
              <span className="text-[10px] text-[#6e695d] dark:text-neutral-500 italic">
                {t('dashboard.editedTag')}
              </span>
            )}
          </div>

          {linkedMatch && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (videoPopup?.pinId === pin.id) {
                    setVideoPopup(null);
                    setIsVideoPopupFullscreen(false);
                    return;
                  }
                  const rect = e.currentTarget.getBoundingClientRect();
                  setVideoPopup({
                    pinId: pin.id,
                    x: rect.left + rect.width / 2,
                    y: rect.top - 8,
                    bottomY: rect.bottom,
                  });
                  setIsVideoPopupFullscreen(false);
                }}
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-mono text-[10px] font-bold border transition-colors cursor-pointer max-w-[200px] ${
                  isPreviewOpen
                    ? 'bg-blue-600 text-white border-blue-500'
                    : 'bg-blue-600/12 text-blue-800 hover:bg-blue-600/20 border-blue-600/30 dark:bg-blue-600/20 dark:text-blue-300 dark:hover:bg-blue-600/30 dark:border-blue-500/35'
                }`}
                title={t('dashboard.previewLinkedVideoAt', {
                  time: formatSnapshotRange(linkedMatch.snapshot),
                })}
              >
                <Play className="w-2.5 h-2.5 fill-current shrink-0" />
                <span className="tabular-nums shrink-0">
                  {formatSnapshotRange(linkedMatch.snapshot)}
                </span>
                <span className="font-sans font-medium truncate opacity-90">
                  · {linkedVideoTitle}
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  onOpenVideoPlayer(
                    pin.type,
                    linkedMatch.videoKey,
                    linkedMatch.snapshot.time
                  )
                }
                className="p-1 rounded-md text-[#5c584e] hover:text-blue-700 hover:bg-[#dcd7cc] dark:text-neutral-400 dark:hover:text-blue-300 dark:hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
                title={t('dashboard.openLinkedVideoAt', {
                  time: formatVideoTimestamp(linkedMatch.snapshot.time),
                })}
              >
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        <p className="text-xs text-[#3a362e] dark:text-neutral-300 leading-relaxed">{pin.text}</p>

        {/* Rich Related Video Card & Inline Looping Preview (inside Mode 3 Layer Pins Modal) */}
        {options?.showInlineVideoPreview && linkedMatch && (
          <div className="rounded-xl overflow-hidden border border-[#c3beb1] dark:border-neutral-800 bg-[#e0dbd0] dark:bg-neutral-950">
            <div className="p-2 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <img
                  src={`https://img.youtube.com/vi/${linkedMatch.videoRef.globalId}/mqdefault.jpg`}
                  alt={linkedVideoTitle}
                  onClick={() =>
                    setExpandedModalVideoPinId((prev) => (prev === pin.id ? null : pin.id))
                  }
                  className="w-14 h-8 object-cover rounded border border-black/15 cursor-pointer shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold text-[#2b2924] dark:text-neutral-200 truncate">
                    {linkedVideoTitle}
                  </p>
                  <p className="text-[10px] font-mono text-blue-700 dark:text-blue-400 tabular-nums">
                    {formatSnapshotRange(linkedMatch.snapshot)}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    handleTogglePinSnapshotLoop(
                      pin.type,
                      linkedMatch.videoKey,
                      linkedMatch.snapshot.id,
                      linkedLoopOn
                    )
                  }
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer ${
                    linkedLoopOn
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-500/60'
                      : 'bg-[#dcd7cc] hover:bg-[#d2ccbf] text-[#5c584e] border-[#c3beb1] dark:bg-neutral-800 dark:hover:bg-neutral-700 dark:text-neutral-400 dark:border-neutral-700'
                  }`}
                >
                  <Repeat className="w-2.5 h-2.5" />
                  <span>{linkedLoopOn ? t('videoPlayer.loopOn') : t('videoPlayer.loopOff')}</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setExpandedModalVideoPinId((prev) => (prev === pin.id ? null : pin.id))
                  }
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer ${
                    isInlineVideoOpen
                      ? 'bg-blue-600 text-white border-blue-500'
                      : 'bg-blue-600/12 hover:bg-blue-600/20 text-blue-800 border-blue-600/30 dark:bg-blue-600/20 dark:hover:bg-blue-600/30 dark:text-blue-300 dark:border-blue-500/35'
                  }`}
                >
                  <Play className="w-2.5 h-2.5 fill-current" />
                  <span>{isInlineVideoOpen ? t('dashboard.hidePreview') : t('dashboard.showPreview')}</span>
                </button>
              </div>
            </div>

            {isInlineVideoOpen && (
              <div className="border-t border-[#d4cfc3] dark:border-neutral-800 bg-black">
                <div className="w-full max-w-lg mx-auto aspect-video">
                  <VideoRangePreviewPlayer
                    videoId={linkedMatch.videoRef.globalId}
                    title={linkedVideoTitle}
                    startTime={linkedMatch.snapshot.time}
                    endTime={linkedMatch.snapshot.endTime ?? null}
                    loopEnabled={linkedLoopOn}
                    className="w-full h-full"
                  />
                </div>
              </div>
            )}

            {linkedMatch.snapshot.comment?.trim() &&
              linkedMatch.snapshot.comment.trim() !== pin.text.trim() && (
                <div className="px-2.5 py-1.5 text-[11px] text-[#5c584e] dark:text-neutral-400 border-t border-[#d4cfc3] dark:border-neutral-800">
                  <span className="font-semibold text-[#3a362e] dark:text-neutral-300">
                    {t('pinning.videoMarkNote')}:{' '}
                  </span>
                  <span>{linkedMatch.snapshot.comment}</span>
                </div>
              )}
          </div>
        )}

        {/* Inline Pin-to-Video Timestamp Link Editor */}
        {isLinkingOpen && activeLinkVideo && (
          <div className="p-2.5 rounded-xl bg-[#e0dbd0] dark:bg-neutral-950 border border-blue-600/35 dark:border-blue-500/40 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-[#2b2924] dark:text-neutral-200 flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>{t('pinning.linkVideoLabel')}</span>
              </span>
              <span className="text-[10px] text-[#5c584e] dark:text-neutral-400">
                {tColumn(pin.type)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {pinLayerVideos.length > 1 && (
                <select
                  value={getVideoRefKey(activeLinkVideo)}
                  onChange={(e) => {
                    setLinkSelectedVideoKey(e.target.value);
                    setLinkSelectedSnapshotId('');
                    setLinkError(null);
                  }}
                  className="w-full bg-[#ebe7de] dark:bg-neutral-900 border border-[#c3beb1] dark:border-neutral-700 rounded-lg px-2 py-1.5 text-[11px] text-[#2b2924] dark:text-neutral-200 outline-none focus:border-blue-500"
                >
                  {pinLayerVideos.map((vRef) => {
                    const vKey = getVideoRefKey(vRef);
                    const vName =
                      globalVideos.find((g) => g.id === vRef.globalId)?.name ||
                      t('dashboard.videoRef');
                    return (
                      <option key={vKey} value={vKey}>
                        {vName}
                      </option>
                    );
                  })}
                </select>
              )}

              <select
                value={linkSelectedSnapshotId}
                onChange={(e) => {
                  setLinkSelectedSnapshotId(e.target.value);
                  setLinkError(null);
                }}
                className={`w-full bg-[#ebe7de] dark:bg-neutral-900 border border-[#c3beb1] dark:border-neutral-700 rounded-lg px-2 py-1.5 text-[11px] text-[#2b2924] dark:text-neutral-200 outline-none focus:border-blue-500 ${
                  pinLayerVideos.length === 1 ? 'sm:col-span-2' : ''
                }`}
              >
                <option value="">{t('pinning.noVideoMark')}</option>
                {(activeLinkVideo.snapshots || []).map((snap) => {
                  const snapComment =
                    snap.comment.length > 36
                      ? `${snap.comment.slice(0, 36)}…`
                      : snap.comment;
                  const linkedOtherPin =
                    snap.linkedPinId && snap.linkedPinId !== pin.id
                      ? (node.pins || []).find((p) => p.id === snap.linkedPinId)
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
            </div>

            {linkSelectedSnapshotId === '__new__' && (
              <div className="space-y-1">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={linkNewTimestamp}
                    onChange={(e) => {
                      setLinkNewTimestamp(e.target.value);
                      setLinkError(null);
                    }}
                    placeholder={t('pinning.timestampPlaceholder')}
                    className="w-28 bg-[#ebe7de] dark:bg-neutral-900 border border-[#c3beb1] dark:border-neutral-700 rounded-lg px-2 py-1 text-[11px] font-mono text-[#2b2924] dark:text-neutral-200 outline-none focus:border-blue-500"
                  />
                  <input
                    type="text"
                    value={linkNewMarkNote}
                    onChange={(e) => setLinkNewMarkNote(e.target.value)}
                    placeholder={t('pinning.markNotePlaceholder')}
                    className="flex-1 min-w-0 bg-[#ebe7de] dark:bg-neutral-900 border border-[#c3beb1] dark:border-neutral-700 rounded-lg px-2 py-1 text-[11px] text-[#2b2924] dark:text-neutral-200 placeholder:text-[#757065] dark:placeholder:text-neutral-600 outline-none focus:border-blue-500"
                  />
                </div>
                {linkError && (
                  <p className="text-[10px] text-red-600 dark:text-red-400">{linkError}</p>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              {linkedMatch ? (
                <button
                  type="button"
                  onClick={() => handleUnlinkPinVideo(pin)}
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
                  onClick={() => setLinkingPinId(null)}
                  className="px-2.5 py-1 text-[11px] text-[#5c584e] hover:text-[#1f1d18] dark:text-neutral-400 dark:hover:text-neutral-200 font-medium cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => handleSavePinVideoLink(pin)}
                  className="px-3 py-1 text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg shadow-sm transition-colors cursor-pointer"
                >
                  {t('pinning.saveLink')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Replies */}
        {pin.replies && pin.replies.length > 0 && (
          <div className="pl-3 border-l-2 border-[#c3beb1] dark:border-neutral-800 space-y-1 text-xs text-[#5c584e] dark:text-neutral-400 py-1">
            {pin.replies.map((r, i) => (
              <div key={i}>
                <span className="font-semibold text-[#2b2924] dark:text-neutral-300">{r.author}: </span>
                <span>{r.text}</span>
              </div>
            ))}
          </div>
        )}

        {/* Actions bar */}
        <div className="flex items-center flex-wrap gap-3.5 pt-2 border-t border-[#d4cfc3] dark:border-neutral-800/60 text-xs">
          <label className="flex items-center gap-1.5 cursor-pointer text-[#3a362e] dark:text-neutral-300">
            <input
              type="checkbox"
              checked={pin.review || false}
              onChange={() => handleToggleCheck(pin.id, 'review')}
              className="rounded text-blue-600 focus:ring-0"
            />
            <span>{t('dashboard.review')}</span>
          </label>

          <label className="flex items-center gap-1.5 cursor-pointer text-[#3a362e] dark:text-neutral-300">
            <input
              type="checkbox"
              checked={pin.done || false}
              onChange={() => handleToggleCheck(pin.id, 'done')}
              className="rounded text-emerald-600 focus:ring-0"
            />
            <span>{t('common.done')}</span>
          </label>

          <button
            onClick={() => handleAddReply(pin.id)}
            className="text-blue-700 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300 font-medium cursor-pointer"
          >
            {t('dashboard.replyAction')}
          </button>

          {!isReadOnly && pinLayerVideos.length > 0 && (
            <button
              type="button"
              onClick={() => openPinLinkEditor(pin)}
              className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300 font-medium cursor-pointer"
            >
              <Link2 className="w-3 h-3" />
              <span>
                {linkedMatch
                  ? t('dashboard.editVideoMarkAction')
                  : t('dashboard.linkVideoAction')}
              </span>
            </button>
          )}

          {pin.author === currentUserName && (
            <button
              onClick={() => handleEditPin(pin.id)}
              className="text-[#5c584e] hover:text-[#1f1d18] dark:text-neutral-400 dark:hover:text-neutral-200 font-medium cursor-pointer"
            >
              {t('dashboard.editAction')}
            </button>
          )}

          <button
            onClick={() => handleDeletePin(pin.id)}
            className="text-red-700 hover:text-red-900 dark:text-red-400 dark:hover:text-red-300 ml-auto font-medium cursor-pointer"
          >
            {t('common.delete')}
          </button>
        </div>
      </div>
    );
  };

  const viewModeOptions: Array<{
    id: NodeDashboardViewMode;
    label: string;
    desc: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'classic',
      label: t('dashboard.viewModeClassic'),
      desc: t('dashboard.viewModeClassicDesc'),
      icon: <LayoutGrid className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'pins-side',
      label: t('dashboard.viewModePinsSide'),
      desc: t('dashboard.viewModePinsSideDesc'),
      icon: <PanelRight className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'dual-media',
      label: t('dashboard.viewModeDualMedia'),
      desc: t('dashboard.viewModeDualMediaDesc'),
      icon: <Columns2 className="w-4 h-4 shrink-0" />,
    },
  ];

  const activeViewMeta =
    viewModeOptions.find((opt) => opt.id === viewMode) || viewModeOptions[0];

  return (
    <div className="fixed inset-0 z-50 bg-black/55 dark:bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-[#ebe7de] dark:bg-neutral-900 border border-[#c3beb1] dark:border-neutral-700/80 rounded-2xl w-full max-w-6xl max-h-[92vh] shadow-2xl flex flex-col overflow-hidden relative">
        {/* Shared Hidden File Inputs (always mounted across all 3 view modes) */}
        <input
          ref={mainFileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files[0]) {
              onUploadMainImage(e.target.files[0]);
            }
          }}
        />
        <input
          ref={mapFileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files[0]) {
              onUploadMapImage(e.target.files[0]);
            }
          }}
        />
        {/* Prompt Modal when node image was removed by Admin */}
        {showDeletedImagePrompt && (
          <div className="absolute inset-0 z-40 bg-black/55 dark:bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-md rounded-2xl bg-[#ebe7de] dark:bg-neutral-900 border border-red-600/45 dark:border-red-500/40 shadow-2xl p-6 space-y-4">
              <div className="flex flex-col items-center text-center space-y-2">
                <div className="w-16 h-16 rounded-2xl bg-red-600/10 dark:bg-red-950/40 border border-red-600/35 dark:border-red-500/40 flex items-center justify-center">
                  <ShreddedImageIcon className="w-11 h-11 text-red-600 dark:text-red-500" />
                </div>
                <h3 className="text-base font-bold text-[#2b2924] dark:text-neutral-100">
                  {t('dashboard.deletedBannerTitle')}
                </h3>
                <p className="text-xs text-[#5c584e] dark:text-neutral-400 leading-relaxed">
                  {t('dashboard.deletedBannerDesc', { title: node.title })}
                </p>
              </div>

              <div className="space-y-2 pt-1">
                {/* 1. Upload image */}
                <div className="rounded-xl border border-blue-600/35 dark:border-blue-500/40 bg-blue-600/10 p-2.5 space-y-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      mainFileInputRef.current?.click();
                      setShowDeletedImagePrompt(false);
                    }}
                    className="w-full flex items-center gap-2.5 text-left text-xs font-semibold text-blue-800 hover:text-blue-950 dark:text-blue-200 dark:hover:text-white transition-colors cursor-pointer"
                  >
                    <UploadCloud className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
                    <span>{t('dashboard.deletedOpt1')}</span>
                  </button>
                  <div className="pl-6 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowDeletedImagePrompt(false);
                        onOpenGalleryPicker();
                      }}
                      className="text-[11px] text-blue-700 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-200 underline cursor-pointer"
                    >
                      {t('dashboard.deletedOpt1Gallery')}
                    </button>
                  </div>
                </div>

                {/* 2. Delete entire node */}
                {confirmPermanentDelete ? (
                  <div className="rounded-xl border border-red-600/50 dark:border-red-500/60 bg-red-600/12 dark:bg-red-950/60 p-3 space-y-2">
                    <p className="text-xs font-semibold text-red-800 dark:text-red-200">
                      {t('dashboard.deletedConfirmDelete')}
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteNode?.(node.id);
                          setShowDeletedImagePrompt(false);
                        }}
                        className="flex-1 py-1.5 px-3 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        {t('dashboard.deletedConfirmYes')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmPermanentDelete(false)}
                        className="py-1.5 px-3 rounded-lg bg-[#dcd7cc] hover:bg-[#d2ccbf] text-[#2b2924] dark:bg-neutral-800 dark:hover:bg-neutral-700 dark:text-neutral-300 text-xs transition-colors cursor-pointer"
                      >
                        {t('common.cancel')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmPermanentDelete(true)}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl border border-red-600/35 dark:border-red-500/40 bg-red-600/10 hover:bg-red-600/18 dark:bg-red-950/30 dark:hover:bg-red-950/60 text-left text-xs font-semibold text-red-800 hover:text-red-950 dark:text-red-300 dark:hover:text-red-200 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4 text-red-700 dark:text-red-400 shrink-0" />
                    <span>{t('dashboard.deletedOpt2')}</span>
                  </button>
                )}

                {/* 3. Archive node */}
                <button
                  type="button"
                  onClick={() => {
                    onArchiveNode?.(node.id);
                    setShowDeletedImagePrompt(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl border border-amber-600/40 dark:border-amber-500/40 bg-amber-500/12 hover:bg-amber-500/20 text-left text-xs font-semibold text-amber-900 hover:text-amber-950 dark:text-amber-200 dark:hover:text-amber-100 transition-colors cursor-pointer"
                >
                  <Archive className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                  <span>{t('dashboard.deletedOpt3')}</span>
                </button>

                {/* 4. Decide later */}
                <button
                  type="button"
                  onClick={() => setShowDeletedImagePrompt(false)}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl border border-[#c3beb1] dark:border-neutral-700 bg-[#dcd7cc] hover:bg-[#d2ccbf] dark:bg-neutral-800/80 dark:hover:bg-neutral-800 text-left text-xs font-semibold text-[#3a362e] hover:text-[#1f1d18] dark:text-neutral-300 dark:hover:text-white transition-colors cursor-pointer"
                >
                  <Clock className="w-4 h-4 text-[#5c584e] dark:text-neutral-400 shrink-0" />
                  <span>{t('dashboard.deletedOpt4')}</span>
                </button>
              </div>
            </div>
          </div>
        )}
        {/* Header */}
        <div className="p-4 border-b border-[#d4cfc3] dark:border-neutral-800 flex items-center justify-between gap-3 flex-wrap relative z-30">
          <div className="flex items-center gap-3 min-w-0 flex-wrap">
            <h2 className="text-base font-bold text-[#2b2924] dark:text-neutral-100 truncate">{node.title || t('dashboard.titlePlaceholder')}</h2>
            <span className="text-xs font-mono text-[#5c584e] dark:text-neutral-500 bg-[#dcd7cc] dark:bg-neutral-800 px-2 py-0.5 rounded border border-[#c3beb1] dark:border-neutral-700 shrink-0">
              ID: {node.id}
            </span>

            {/* Color-Coded Label Control */}
            {isReadOnly ? (
              node.labelId && labels[node.labelId] ? (
                <span
                  style={{
                    backgroundColor: labels[node.labelId].color,
                    color: getContrastTextColor(labels[node.labelId].color),
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold shadow-sm shrink-0"
                >
                  <Tag className="w-3 h-3" />
                  <span>{labels[node.labelId].name}</span>
                </span>
              ) : null
            ) : (
              <div className="flex items-center gap-1.5 bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c3beb1] dark:border-neutral-800 rounded-lg px-2 py-1 text-[11px] shrink-0">
                <Tag className="w-3 h-3 text-[#5c584e] dark:text-neutral-400 shrink-0" />
                <span className="text-[#5c584e] dark:text-neutral-400 font-medium hidden sm:inline">
                  {t('dashboard.labelField')}
                </span>
                {node.labelId && labels[node.labelId] && (
                  <span
                    style={{ backgroundColor: labels[node.labelId].color }}
                    className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/15 dark:border-white/20"
                  />
                )}
                <select
                  value={node.labelId || ''}
                  onChange={(e) => onUpdateNode(node.id, { labelId: e.target.value })}
                  className="bg-transparent text-[#2b2924] dark:text-neutral-100 font-medium outline-none cursor-pointer max-w-[140px]"
                >
                  <option value="" className="bg-[#ebe7de] text-[#2b2924] dark:bg-neutral-900 dark:text-neutral-200">
                    {t('node.noLabel')}
                  </option>
                  {Object.entries(labels)
                    .sort(([, a], [, b]) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
                    .map(([id, lbl]) => (
                      <option
                        key={id}
                        value={id}
                        className="bg-[#ebe7de] text-[#2b2924] dark:bg-neutral-900 dark:text-neutral-200"
                      >
                        {lbl.name}
                      </option>
                    ))}
                </select>
                {onOpenLabelManager && (
                  <button
                    type="button"
                    onClick={onOpenLabelManager}
                    className="pl-1.5 ml-0.5 border-l border-[#c3beb1] dark:border-neutral-800 text-blue-700 dark:text-blue-400 hover:underline font-semibold flex items-center gap-0.5 cursor-pointer whitespace-nowrap"
                    title={t('textPopover.manageLabels')}
                  >
                    <Settings2 className="w-3 h-3" />
                    <span className="hidden md:inline">{t('dashboard.manageLabels')}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Center-Right: View Mode Roll-Over Selector (between Label and Close button) */}
          <div className="flex items-center gap-2.5 shrink-0 ml-auto">
            <div
              className="relative"
              onMouseEnter={openViewMenu}
              onMouseLeave={scheduleCloseViewMenu}
            >
              <button
                type="button"
                onClick={() => setViewMenuOpen((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                  viewMenuOpen
                    ? 'bg-blue-600 text-white border-blue-500 shadow-md'
                    : 'bg-[#e0dbd0] hover:bg-[#d7d1c4] text-[#2b2924] border-[#c3beb1] dark:bg-neutral-800 dark:hover:bg-neutral-700 dark:text-neutral-100 dark:border-neutral-700'
                }`}
                title={t('dashboard.viewModeMenuTitle')}
              >
                <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                <span>{t('dashboard.viewModeBtn')}:</span>
                <span className={viewMenuOpen ? 'text-blue-100' : 'text-blue-700 dark:text-blue-400'}>
                  {activeViewMeta.label}
                </span>
                <ChevronDown className={`w-3 h-3 transition-transform ${viewMenuOpen ? 'rotate-180' : ''}`} />
              </button>

              {viewMenuOpen && (
                <div
                  onMouseEnter={openViewMenu}
                  onMouseLeave={scheduleCloseViewMenu}
                  className="absolute right-0 top-full mt-1.5 w-80 max-w-[calc(100vw-2rem)] rounded-xl bg-[#ebe7de] dark:bg-neutral-900 border border-[#c3beb1] dark:border-neutral-700 shadow-2xl p-2 space-y-1 z-50"
                >
                  <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[#5c584e] dark:text-neutral-400">
                    {t('dashboard.viewModeMenuTitle')}
                  </div>
                  {viewModeOptions.map((opt, idx) => {
                    const isSelected = viewMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSelectViewMode(opt.id)}
                        className={`w-full text-left p-2 rounded-lg border flex items-start gap-2.5 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-blue-600/14 border-blue-600/45 text-[#1f1d18] dark:bg-blue-600/20 dark:border-blue-500/50 dark:text-white'
                            : 'bg-transparent border-transparent hover:bg-[#e0dbd0] dark:hover:bg-neutral-800/80 text-[#2b2924] dark:text-neutral-200'
                        }`}
                      >
                        <div
                          className={`mt-0.5 w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                            isSelected
                              ? 'bg-blue-600 text-white border-blue-500'
                              : 'bg-[#dcd7cc] dark:bg-neutral-800 text-[#4a463d] dark:text-neutral-300 border-[#c3beb1] dark:border-neutral-700'
                          }`}
                        >
                          {opt.icon}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold truncate">
                              {idx + 1}. {opt.label}
                            </span>
                            {isSelected && (
                              <Check className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0" />
                            )}
                          </div>
                          <p className="text-[10px] text-[#5c584e] dark:text-neutral-400 leading-snug mt-0.5">
                            {opt.desc}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <button
              onClick={() => {
                handleSaveTextChanges();
                onClose();
              }}
              className="w-7 h-7 rounded-full bg-[#dcd7cc] hover:bg-[#d2ccbf] dark:bg-neutral-800 dark:hover:bg-neutral-700 flex items-center justify-center text-[#5c584e] hover:text-[#1f1d18] dark:text-neutral-400 dark:hover:text-white shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* VIEW MODE 1: Classic View (exact original structure) */}
        {viewMode === 'classic' && (
          <>
            {/* Dashboard Top Area */}
            <div className="p-4 border-b border-[#d4cfc3] dark:border-neutral-800 flex flex-col lg:flex-row gap-5 max-h-[50vh] overflow-y-auto">
              {renderSceneWithSideTab()}
              {renderLayerColumns({ expanded: false, showLayerPinsButton: false })}
            </div>

            {/* Dashboard Bottom Area: Comments & Tasks */}
            <div className="flex-1 flex flex-col p-4 bg-[#e3ded3] dark:bg-neutral-950/60 overflow-hidden">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-bold text-[#2b2924] dark:text-neutral-200 flex items-center gap-2">
                  <MessageSquare className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                  <span>{t('dashboard.commentsHeader', { count: node.pins?.length || 0 })}</span>
                </h3>
                <span className="text-[10px] text-[#5c584e] dark:text-neutral-500">
                  {t('dashboard.commentsHint')}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
                {!node.pins || node.pins.length === 0 ? (
                  <div className="text-center py-10 text-[#6e695d] dark:text-neutral-500 text-xs">
                    {t('dashboard.noComments')}
                  </div>
                ) : (
                  node.pins.map((pin) => renderPinCard(pin))
                )}
              </div>
            </div>
          </>
        )}

        {/* VIEW MODE 2: Pins grouped beside Scene Image (with live hover pin locator) + Wide Layers below */}
        {viewMode === 'pins-side' && (
          <>
            {/* Top Area: Scene Image Left + Grouped Pins Panel Right */}
            <div className="p-4 border-b border-[#d4cfc3] dark:border-neutral-800 flex flex-col lg:flex-row gap-4 lg:h-[46vh] min-h-[260px] overflow-y-auto lg:overflow-hidden">
              {renderSceneWithSideTab({
                widthClass: 'w-full lg:w-[29rem]',
                highlightPin: hoveredPin,
              })}

              {/* Grouped Pins Right Panel */}
              <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-[#e0dbd0] dark:bg-neutral-950 border border-[#c8c3b6] dark:border-neutral-800/90 rounded-xl">
                <div className="px-3 py-2 border-b border-[#d4cfc3] dark:border-neutral-800 flex items-center justify-between gap-2 flex-wrap shrink-0">
                  <h3 className="text-xs font-bold text-[#2b2924] dark:text-neutral-200 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400 shrink-0" />
                    <span>{t('dashboard.commentsHeader', { count: node.pins?.length || 0 })}</span>
                  </h3>
                  <span className="text-[10px] text-[#5c584e] dark:text-neutral-400">
                    {t('dashboard.pinsHoverHint')}
                  </span>
                </div>

                <div className="flex-1 overflow-y-auto p-3 space-y-3">
                  {(['enfoque', 'accion', 'descripcion'] as const).map((layer) => {
                    const layerPinsList = (node.pins || []).filter((p) => p.type === layer);
                    const groupAccent =
                      layer === 'enfoque'
                        ? 'text-blue-700 dark:text-blue-400 border-blue-600/30 dark:border-blue-500/35 bg-blue-600/10'
                        : layer === 'accion'
                        ? 'text-orange-700 dark:text-orange-400 border-orange-600/30 dark:border-orange-500/35 bg-orange-600/10'
                        : 'text-emerald-700 dark:text-emerald-400 border-emerald-600/30 dark:border-emerald-500/35 bg-emerald-600/10';

                    return (
                      <div key={layer} className="space-y-2">
                        <div className="flex items-center justify-between gap-2 sticky top-0 z-10 py-1 bg-[#e0dbd0]/95 dark:bg-neutral-950/95 backdrop-blur-sm">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-wider ${groupAccent}`}
                          >
                            <span
                              style={{ backgroundColor: LAYER_COLORS[layer] }}
                              className="w-2 h-2 rounded-full shrink-0"
                            />
                            <span>{tColumn(layer)}</span>
                          </span>
                          <span className="text-[10px] font-mono text-[#5c584e] dark:text-neutral-400 tabular-nums">
                            {t('dashboard.pinsCount', { count: layerPinsList.length })}
                          </span>
                        </div>

                        {layerPinsList.length === 0 ? (
                          <p className="text-[11px] text-[#6e695d] dark:text-neutral-500 italic px-1">
                            {t('dashboard.noPinsInLayer', { layer: tColumn(layer) })}
                          </p>
                        ) : (
                          <div className="space-y-2">
                            {layerPinsList.map((pin) =>
                              renderPinCard(pin, { enableImageHover: true })
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Bottom Area: Expanded Horizontal Layer Details across full width */}
            <div className="flex-1 overflow-y-auto p-4 bg-[#e3ded3] dark:bg-neutral-950/60">
              {renderLayerColumns({ expanded: true, showLayerPinsButton: false })}
            </div>
          </>
        )}

        {/* VIEW MODE 3: Scene Image (Left) + Map Image (Right) on Top + Uniform Horizontal Layers with Layer Pins Modal Buttons below */}
        {viewMode === 'dual-media' && (
          <>
            {/* Top Area: Scene Image Left & Map Space Right */}
            <div className="p-4 border-b border-[#d4cfc3] dark:border-neutral-800 max-h-[46vh] overflow-y-auto">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                {/* Left: Scene Image */}
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#2b2924] dark:text-neutral-200 flex items-center gap-1.5">
                      <ImageIcon className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                      <span>{t('dashboard.sceneImageLabel')}</span>
                    </span>
                    <span className="text-[11px] text-[#5c584e] dark:text-neutral-500">
                      {node.image ? t('dashboard.hintClickPreview') : t('dashboard.hintNoImage')}
                    </span>
                  </div>
                  {renderMainSceneImageBox()}
                </div>

                {/* Right: Map Image */}
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                      <MapIcon className="w-3.5 h-3.5" />
                      <span>{t('dashboard.mapSpace')} {node.mapImage && '✓'}</span>
                    </span>
                    <span className="text-[11px] text-[#5c584e] dark:text-neutral-500">
                      {node.mapImage ? t('dashboard.hintClickMap') : t('dashboard.hintNoMap')}
                    </span>
                  </div>
                  {renderMapPanelContent({ showCloseButton: false })}
                </div>
              </div>
            </div>

            {/* Bottom Area: Uniform Horizontal Layers with Layer Pins Window Buttons */}
            <div className="flex-1 overflow-y-auto p-4 bg-[#e3ded3] dark:bg-neutral-950/60">
              {renderLayerColumns({ expanded: true, showLayerPinsButton: true })}
            </div>
          </>
        )}
      </div>

      {/* Mode 3 Layer Pins Window (shows all pins + related videos + live looping preview for selected layer) */}
      {layerPinsModalLayer && (() => {
        const layerPinsList = (node.pins || []).filter((p) => p.type === layerPinsModalLayer);
        const layerBadgeClass =
          layerPinsModalLayer === 'enfoque'
            ? 'bg-blue-600 text-white'
            : layerPinsModalLayer === 'accion'
            ? 'bg-orange-500 text-white'
            : 'bg-emerald-600 text-white';

        return (
          <div
            onClick={() => {
              setLayerPinsModalLayer(null);
              setExpandedModalVideoPinId(null);
            }}
            className="fixed inset-0 z-[58] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-3xl max-h-[85vh] rounded-2xl bg-[#ebe7de] dark:bg-neutral-900 border border-[#c3beb1] dark:border-neutral-700 shadow-2xl flex flex-col overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-[#d4cfc3] dark:border-neutral-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${layerBadgeClass}`}>
                      {tColumn(layerPinsModalLayer)}
                    </span>
                    <h3 className="text-sm font-bold text-[#2b2924] dark:text-neutral-100 truncate">
                      {t('dashboard.layerPinsModalTitle', {
                        layer: tColumn(layerPinsModalLayer),
                        count: layerPinsList.length,
                      })}
                    </h3>
                  </div>
                  <p className="text-[11px] text-[#5c584e] dark:text-neutral-400 mt-0.5">
                    {t('dashboard.layerPinsModalHint')}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setLayerPinsModalLayer(null);
                    setExpandedModalVideoPinId(null);
                  }}
                  className="w-7 h-7 rounded-full bg-[#dcd7cc] hover:bg-[#d2ccbf] dark:bg-neutral-800 dark:hover:bg-neutral-700 flex items-center justify-center text-[#5c584e] hover:text-[#1f1d18] dark:text-neutral-400 dark:hover:text-white shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#e3ded3] dark:bg-neutral-950/60">
                {layerPinsList.length === 0 ? (
                  <div className="text-center py-12 text-xs text-[#6e695d] dark:text-neutral-500 space-y-1">
                    <MapPin className="w-6 h-6 mx-auto opacity-35" />
                    <p>{t('dashboard.noPinsInLayer', { layer: tColumn(layerPinsModalLayer) })}</p>
                    <p className="text-[10px]">{t('dashboard.commentsHint')}</p>
                  </div>
                ) : (
                  layerPinsList.map((pin) =>
                    renderPinCard(pin, { showInlineVideoPreview: true })
                  )
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Floating Video Preview Window (matching image pin popup + full-window option) */}
      {videoPopup && (() => {
        const livePin = (node.pins || []).find((p) => p.id === videoPopup.pinId);
        if (!livePin) return null;
        const linkedMatch = getLinkedVideoAndSnapshotForPin(livePin, node.videos);
        if (!linkedMatch) return null;

        const { videoRef, videoKey, snapshot: linkedSnap } = linkedMatch;
        const pinVideoId = videoRef.globalId;
        const pinVideoTitle =
          globalVideos.find((g) => g.id === pinVideoId)?.name || t('dashboard.videoRef');
        const isLoopOn =
          typeof previewLoopOverrides[linkedSnap.id] === 'boolean'
            ? previewLoopOverrides[linkedSnap.id]
            : isSnapshotLoopEnabled(linkedSnap);

        const handleTogglePreviewLoop = () => {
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

        const cardWidth =
          typeof window !== 'undefined' ? Math.min(410, window.innerWidth - 24) : 390;
        const estimatedHeight = 336;
        const clampedLeft =
          typeof window !== 'undefined'
            ? Math.max(12, Math.min(videoPopup.x - cardWidth / 2, window.innerWidth - cardWidth - 12))
            : videoPopup.x;
        const preferTop = videoPopup.y - estimatedHeight - 10;
        const clampedTop =
          typeof window !== 'undefined'
            ? preferTop >= 12
              ? preferTop
              : Math.min(
                  videoPopup.bottomY + 10,
                  Math.max(12, window.innerHeight - estimatedHeight - 12)
                )
            : videoPopup.y;

        const showSnapshotNote =
          Boolean(linkedSnap.comment?.trim()) &&
          linkedSnap.comment.trim() !== livePin.text.trim();

        return (
          <>
            <div
              onClick={() => {
                setVideoPopup(null);
                setIsVideoPopupFullscreen(false);
              }}
              className={`fixed inset-0 z-[60] transition-colors ${
                isVideoPopupFullscreen ? 'bg-black/75 backdrop-blur-sm' : 'bg-transparent'
              }`}
            />

            <div
              onClick={(e) => e.stopPropagation()}
              style={
                isVideoPopupFullscreen
                  ? undefined
                  : { left: clampedLeft, top: clampedTop, width: cardWidth }
              }
              className={
                isVideoPopupFullscreen
                  ? 'fixed inset-3 sm:inset-6 z-[70] pointer-events-auto rounded-2xl overflow-hidden bg-[#ebe7de] dark:bg-neutral-900 border border-[#c3beb1] dark:border-neutral-700 shadow-2xl flex flex-col'
                  : 'fixed z-[70] pointer-events-auto rounded-2xl overflow-hidden bg-[#ebe7de]/98 dark:bg-neutral-900/98 border border-[#c3beb1] dark:border-neutral-700 shadow-2xl backdrop-blur-md flex flex-col'
              }
            >
              {/* Header */}
              <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-[#d4cfc3] dark:border-neutral-800 shrink-0">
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
                    onClick={handleTogglePreviewLoop}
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

                  <button
                    type="button"
                    onClick={() => setIsVideoPopupFullscreen((prev) => !prev)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer shrink-0"
                    title={
                      isVideoPopupFullscreen
                        ? t('dashboard.exitFullWindow')
                        : t('dashboard.fullWindow')
                    }
                  >
                    {isVideoPopupFullscreen ? (
                      <>
                        <Minimize2 className="w-2.5 h-2.5" />
                        <span>{t('dashboard.exitFullWindow')}</span>
                      </>
                    ) : (
                      <>
                        <Maximize2 className="w-2.5 h-2.5" />
                        <span>{t('dashboard.fullWindow')}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setVideoPopup(null);
                      setIsVideoPopupFullscreen(false);
                      onOpenVideoPlayer(livePin.type, videoKey, linkedSnap.time);
                    }}
                    className="p-1 rounded-md text-[#5c584e] hover:text-blue-700 hover:bg-[#dcd7cc] dark:text-neutral-400 dark:hover:text-blue-300 dark:hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
                    title={t('pinning.openFullVideo')}
                  >
                    <ExternalLink className="w-3 h-3" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setVideoPopup(null);
                      setIsVideoPopupFullscreen(false);
                    }}
                    className="p-1 rounded-md text-[#5c584e] hover:text-[#1f1d18] hover:bg-[#dcd7cc] dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
                    title={t('common.close')}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Embedded Looping YouTube Player for the linked timestamp/range */}
              <div
                className={
                  isVideoPopupFullscreen
                    ? 'relative flex-1 min-h-0 w-full bg-black'
                    : 'relative w-full aspect-video bg-black'
                }
              >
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
              <div className="px-3 py-2 space-y-1.5 text-xs shrink-0 border-t border-[#d4cfc3] dark:border-neutral-800">
                <p
                  className={`text-[#2b2924] dark:text-neutral-100 font-medium leading-snug break-words ${
                    isVideoPopupFullscreen ? '' : 'line-clamp-2'
                  }`}
                >
                  {livePin.text}
                </p>

                {showSnapshotNote && (
                  <p
                    className={`text-[11px] text-[#5c584e] dark:text-neutral-400 leading-snug break-words ${
                      isVideoPopupFullscreen ? '' : 'line-clamp-2'
                    }`}
                  >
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
                      onClick={() => {
                        setVideoPopup(null);
                        setIsVideoPopupFullscreen(false);
                        openPinLinkEditor(livePin);
                      }}
                      className="inline-flex items-center gap-1 text-[10px] font-medium text-[#5c584e] hover:text-blue-700 dark:text-neutral-400 dark:hover:text-blue-400 cursor-pointer"
                    >
                      <Link2 className="w-3 h-3" />
                      <span>{t('pinning.editVideoLink')}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </>
        );
      })()}
    </div>
  );
};
