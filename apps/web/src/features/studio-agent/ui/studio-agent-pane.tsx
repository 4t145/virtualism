import { type ReactLocalization, useLocalization } from '@fluent/react';
import {
  assertNever,
  detectActiveStudioAtQuery,
  type FoldedLayerComposition,
  type LayerId,
  type MediaAssetSummary,
  type ParsedStudioElementMention,
  type PromptLayerDef,
  type SandboxUiLayoutMode,
  type SessionId,
  tokenizeStudioMentions,
  type WorkspaceEntryNode,
} from '@virtualism/shared';
import {
  AlertCircle,
  ArrowUp,
  AtSign,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Database,
  Eye,
  FileAudio,
  FileCode2,
  FilePlus2,
  FileText,
  FolderKanban,
  FolderSearch,
  History,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  LayoutPanelTop,
  Loader2,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Table2,
  Trash2,
  Undo2,
  User,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { resolveCasAssetUrl } from '../../../shared/rpc-client.ts';
import {
  AIReasoningCollapsible,
  Badge,
  Button,
  cn,
  SafeMarkdown,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  TavernDiffBlock,
  Textarea,
} from '../../../shared/ui.ts';
import {
  type AssetMentionCandidate,
  buildAssetMentionCandidates,
  resolveMentionChipMeta,
  type StudioMentionFilterCategory,
  type StudioMentionWorkspaceContext,
  summarizeMentionCategories,
} from '../model/mention-candidates.ts';
import {
  isStudioAgentBusy,
  type StudioAgentLiveActivity,
  type StudioAgentStore,
  type StudioAgentTurn,
  type StudioToolCallView,
} from '../model/studio-agent-store.ts';
import { partitionStudioToolCalls } from '../model/tool-call-groups.ts';
import { AssetMentionPopover } from './asset-mention-popover.tsx';
import { StudioToolCallGroup } from './studio-tool-call-group.tsx';

const SUPPORTED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
]);

const ACCEPTED_MEDIA_FILE_ATTR =
  'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,audio/mpeg,audio/ogg,audio/wav,audio/webm';

const MODEL_VALUE_DELIMITER = '::';
const NEW_DRAFT_SESSION_VALUE = '__new_draft__' as const;
const LIVE_ACTIVITY_TICK_INTERVAL_MS = 1000;
const AUTO_SCROLL_NEAR_BOTTOM_PX = 80;

type StudioOnboardingCueId = 'world' | 'opening' | 'mechanics' | 'ui';

interface StudioOnboardingCueItem {
  readonly id: StudioOnboardingCueId;
  readonly titleKey: string;
  readonly descKey: string;
}

const STUDIO_ONBOARDING_CUES: readonly StudioOnboardingCueItem[] = [
  {
    id: 'world',
    titleKey: 'studio-agent-guide-world-title',
    descKey: 'studio-agent-guide-world-desc',
  },
  {
    id: 'opening',
    titleKey: 'studio-agent-guide-opening-title',
    descKey: 'studio-agent-guide-opening-desc',
  },
  {
    id: 'mechanics',
    titleKey: 'studio-agent-guide-mechanics-title',
    descKey: 'studio-agent-guide-mechanics-desc',
  },
  {
    id: 'ui',
    titleKey: 'studio-agent-guide-ui-title',
    descKey: 'studio-agent-guide-ui-desc',
  },
];

function renderOnboardingCueIcon(id: StudioOnboardingCueId) {
  const iconClass = 'h-3 w-3 shrink-0';
  switch (id) {
    case 'world':
      return <User className={iconClass} aria-hidden="true" />;
    case 'opening':
      return <BookOpen className={iconClass} aria-hidden="true" />;
    case 'mechanics':
      return <Zap className={iconClass} aria-hidden="true" />;
    case 'ui':
      return <LayoutPanelTop className={iconClass} aria-hidden="true" />;
    default:
      return assertNever(id);
  }
}

function formatCompactCharCount(chars: number): string {
  if (chars >= 1000) {
    return `${(chars / 1000).toFixed(1)}k`;
  }
  return String(chars);
}

function formatElapsedLabel(elapsedSeconds: number, l10n: ReactLocalization): string {
  const safeSeconds = Math.max(0, elapsedSeconds);
  if (safeSeconds >= 60) {
    const minutes = Math.floor(safeSeconds / 60);
    const seconds = safeSeconds % 60;
    return formatFluentMessage(l10n, 'studio-agent-elapsed-minutes', { minutes, seconds });
  }
  return formatFluentMessage(l10n, 'studio-agent-elapsed-seconds', { seconds: safeSeconds });
}

function isSupportedMediaFile(file: File): boolean {
  const mime = file.type.trim().toLowerCase();
  if (SUPPORTED_IMAGE_MIME_TYPES.has(mime) || mime.startsWith('audio/')) {
    return true;
  }
  if (mime.length === 0) {
    const lowerName = file.name.toLowerCase();
    return /\.(?:png|jpe?g|webp|gif|svg|mp3|ogg|wav|webm)$/i.test(lowerName);
  }
  return false;
}

async function encodeFileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function tryResolveSafeCasUrl(uri: string | undefined): string | undefined {
  if (uri === undefined || (!uri.startsWith('cas://sha256/') && !uri.startsWith('vt-asset://'))) {
    return undefined;
  }
  try {
    return resolveCasAssetUrl(uri);
  } catch {
    return undefined;
  }
}

function resolveDesignedFrontendModeMessageId(mode: SandboxUiLayoutMode): string {
  switch (mode) {
    case 'stage':
      return 'studio-agent-tool-mode-stage';
    case 'sidebar':
      return 'studio-agent-tool-mode-sidebar';
    case 'hud':
      return 'studio-agent-tool-mode-hud';
    default:
      return assertNever(mode);
  }
}

function resolveToolLabelMessageId(toolName: string): string | undefined {
  switch (toolName) {
    case 'studio_list_files':
      return 'studio-agent-tool-list-files';
    case 'studio_read_file':
      return 'studio-agent-tool-read-file';
    case 'studio_write_file':
      return 'studio-agent-tool-write-file';
    case 'studio_edit_file':
      return 'studio-agent-tool-edit-file';
    case 'studio_move_file':
      return 'studio-agent-tool-move-file';
    case 'studio_delete_file':
      return 'studio-agent-tool-delete-file';
    case 'studio_grep_files':
      return 'studio-agent-tool-grep-files';
    case 'studio_create_project':
      return 'studio-agent-tool-create-project';
    case 'studio_validate_project':
      return 'studio-agent-tool-validate-project';
    case 'studio_inspect_workspace':
      return 'studio-agent-tool-inspect-workspace';
    case 'studio_read_layer':
      return 'studio-agent-tool-read-layer';
    case 'studio_upsert_layer':
      return 'studio-agent-tool-upsert-layer';
    case 'studio_design_frontend':
      return 'studio-agent-tool-design-frontend';
    case 'studio_test_mechanic':
      return 'studio-agent-tool-test-mechanic';
    case 'studio_delete_layer':
      return 'studio-agent-tool-delete-layer';
    case 'studio_generate_image':
      return 'studio-agent-tool-generate-image';
    default:
      return undefined;
  }
}

function resolveLiveActivityMessage(
  activity: Exclude<StudioAgentLiveActivity, { readonly kind: 'idle' }>,
  l10n: ReactLocalization,
): string {
  switch (activity.kind) {
    case 'creating-session':
      return formatFluentMessage(l10n, 'studio-agent-activity-creating-session');
    case 'submitting':
      return formatFluentMessage(l10n, 'studio-agent-activity-submitting');
    case 'waiting-model':
      return activity.step > 1
        ? formatFluentMessage(l10n, 'studio-agent-activity-waiting-model-step', {
            step: activity.step,
          })
        : formatFluentMessage(l10n, 'studio-agent-activity-waiting-model');
    case 'reasoning':
      return formatFluentMessage(l10n, 'studio-agent-activity-reasoning', {
        chars: formatCompactCharCount(activity.reasoningChars),
      });
    case 'streaming-tool-args': {
      const labelId = resolveToolLabelMessageId(activity.toolName);
      const toolLabel =
        labelId !== undefined ? formatFluentMessage(l10n, labelId) : activity.toolName;
      return formatFluentMessage(l10n, 'studio-agent-activity-streaming-tool', {
        tool: toolLabel,
        chars: formatCompactCharCount(activity.streamedChars),
      });
    }
    case 'executing-tool': {
      if (activity.toolName === 'studio_generate_image') {
        return formatFluentMessage(l10n, 'studio-agent-activity-executing-image');
      }
      const labelId = resolveToolLabelMessageId(activity.toolName);
      const toolLabel =
        labelId !== undefined ? formatFluentMessage(l10n, labelId) : activity.toolName;
      return formatFluentMessage(l10n, 'studio-agent-activity-executing-tool', {
        tool: toolLabel,
      });
    }
    case 'streaming-reply':
      return formatFluentMessage(l10n, 'studio-agent-activity-streaming-reply', {
        chars: formatCompactCharCount(activity.replyChars),
      });
    default:
      return assertNever(activity);
  }
}

function resolveChipKindMessageId(kind: ParsedStudioElementMention['kind']): string {
  switch (kind) {
    case 'file':
      return 'studio-agent-chip-kind-file';
    case 'project':
      return 'studio-agent-chip-kind-project';
    case 'layer':
      return 'studio-agent-chip-kind-layer';
    case 'section':
      return 'studio-agent-chip-kind-section';
    case 'trigger':
      return 'studio-agent-chip-kind-trigger';
    case 'state':
      return 'studio-agent-chip-kind-state';
    case 'table':
      return 'studio-agent-chip-kind-table';
    case 'script':
      return 'studio-agent-chip-kind-script';
    case 'ui':
      return 'studio-agent-chip-kind-ui';
    case 'actor':
      return 'studio-agent-chip-kind-actor';
    case 'opening':
      return 'studio-agent-chip-kind-opening';
    case 'cas':
      return 'studio-agent-chip-kind-cas';
    case 'image-model':
      return 'studio-agent-chip-kind-image-model';
    default:
      return assertNever(kind);
  }
}

function renderChipIcon(kind: ParsedStudioElementMention['kind']) {
  const iconClass = 'h-3 w-3 shrink-0 text-accent-primary';
  switch (kind) {
    case 'file':
      return <FileCode2 className={iconClass} aria-hidden="true" />;
    case 'project':
      return <FolderKanban className={iconClass} aria-hidden="true" />;
    case 'layer':
      return <Layers className={iconClass} aria-hidden="true" />;
    case 'section':
      return <FileText className={iconClass} aria-hidden="true" />;
    case 'trigger':
      return <Zap className={iconClass} aria-hidden="true" />;
    case 'state':
      return <Database className={iconClass} aria-hidden="true" />;
    case 'table':
      return <Table2 className={iconClass} aria-hidden="true" />;
    case 'script':
      return <Code2 className={iconClass} aria-hidden="true" />;
    case 'ui':
      return <LayoutPanelTop className={iconClass} aria-hidden="true" />;
    case 'actor':
      return <User className={iconClass} aria-hidden="true" />;
    case 'opening':
      return <BookOpen className={iconClass} aria-hidden="true" />;
    case 'cas':
      return <FileAudio className={iconClass} aria-hidden="true" />;
    case 'image-model':
      return <ImageIcon className={iconClass} aria-hidden="true" />;
    default:
      return assertNever(kind);
  }
}

export interface StudioAgentComposerInject {
  readonly nonce: number;
  readonly text: string;
  readonly mode?: 'replace' | 'append-mention';
}

export interface StudioTurnGitCheckpoint {
  readonly commitSha: string;
  readonly shortSha: string;
  readonly preTurnBaseSha?: string;
}

function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Non-destructively appends a canonical `@...` mention token to existing Studio Copilot
 * composer text while deduplicating standalone occurrences and preserving user draft copy.
 */
export function appendMentionTokenToComposer(currentText: string, rawToken: string): string {
  const token = rawToken.trim();
  if (token.length === 0) {
    return currentText;
  }
  const escaped = escapeRegExpLiteral(token);
  const standalonePattern = new RegExp(`(?:^|\\s)${escaped}(?=\\s|$)`);
  if (standalonePattern.test(currentText)) {
    const atEndPattern = new RegExp(`(?:^|\\s)${escaped}$`);
    return atEndPattern.test(currentText) ? `${currentText} ` : currentText;
  }
  if (currentText.length === 0) {
    return `${token} `;
  }
  if (/\s$/.test(currentText)) {
    return `${currentText}${token} `;
  }
  return `${currentText} ${token} `;
}

export interface ComposerInsertion {
  readonly text: string;
  readonly caretOffset: number;
}

/**
 * Splices uploaded `@cas:` / `@file:` mention tokens into composer text at `caretOffset`, padding
 * with single spaces so neither the tokens nor the surrounding draft words fuse together. The
 * returned caret sits right after the inserted block so typing can continue seamlessly.
 */
export function insertMentionTokensAtCaret(
  currentText: string,
  caretOffset: number,
  tokens: readonly string[],
): ComposerInsertion {
  const block = tokens
    .map((token) => token.trim())
    .filter((token) => token.length > 0)
    .join(' ');
  const caret = Math.max(0, Math.min(caretOffset, currentText.length));
  if (block.length === 0) {
    return { text: currentText, caretOffset: caret };
  }
  const before = currentText.slice(0, caret);
  const after = currentText.slice(caret);
  const leading = before.length > 0 && !/\s$/.test(before) ? ' ' : '';
  const trailing = /^\s/.test(after) ? '' : ' ';
  const inserted = `${leading}${block}${trailing}`;
  return {
    text: `${before}${inserted}${after}`,
    caretOffset: before.length + inserted.length + (trailing.length === 0 ? 1 : 0),
  };
}

interface UploadProgress {
  readonly completed: number;
  readonly total: number;
}

export interface StudioAgentPaneProps {
  readonly controller: StudioAgentStore;
  readonly catalog: readonly PromptLayerDef[];
  /** Optional project-scoped media list overriding `@` mention media candidates. */
  readonly mediaAssetsOverride?: readonly MediaAssetSummary[];
  readonly workspaceTree?: readonly WorkspaceEntryNode[];
  readonly activeFolded?: FoldedLayerComposition;
  readonly activeRootDraft?: PromptLayerDef;
  readonly focusedLayer?: PromptLayerDef;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly focusNonce?: number;
  readonly pendingComposerInject?: StudioAgentComposerInject;
  readonly layoutVariant?: 'drawer' | 'primary';
  readonly hideCloseButton?: boolean;
  readonly turnGitCheckpoints?: ReadonlyMap<number, StudioTurnGitCheckpoint>;
  readonly onUndoTurnGitCheckpoint?: (turn: number, preTurnBaseSha: string) => void;
  readonly onOpenGitHistory?: () => void;
  readonly onFocusLayer: (layerId: LayerId) => void;
  readonly onPreviewFrontend: (layerId: LayerId) => void;
  readonly onOpenFileInVisualCanvas?: (filePath: string) => void;
  readonly onOpenFileInIde?: (filePath: string) => void;
  readonly onNavigateToMention?: (mention: ParsedStudioElementMention) => void;
  readonly onClose: () => void;
}

export function StudioAgentPane({
  controller,
  catalog,
  mediaAssetsOverride,
  workspaceTree,
  activeFolded,
  activeRootDraft,
  focusedLayer: focusedLayerProp,
  layerTitles,
  focusNonce,
  pendingComposerInject,
  layoutVariant = 'drawer',
  hideCloseButton = false,
  turnGitCheckpoints,
  onUndoTurnGitCheckpoint,
  onOpenGitHistory,
  onFocusLayer,
  onPreviewFrontend,
  onOpenFileInVisualCanvas,
  onOpenFileInIde,
  onNavigateToMention,
  onClose,
}: StudioAgentPaneProps) {
  const { l10n } = useLocalization();
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );

  const [composerText, setComposerText] = useState('');
  const [caretOffset, setCaretOffset] = useState(0);
  const [dismissedAtOffset, setDismissedAtOffset] = useState<number | null>(null);
  const [selectedMentionCategory, setSelectedMentionCategory] =
    useState<StudioMentionFilterCategory>('all');
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [localUploadNotice, setLocalUploadNotice] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [expandedDiffCallIds, setExpandedDiffCallIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [expandedToolGroupIds, setExpandedToolGroupIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const toggleDiffExpanded = useCallback((callId: string): void => {
    setExpandedDiffCallIds((prev) => {
      const next = new Set(prev);
      if (next.has(callId)) {
        next.delete(callId);
      } else {
        next.add(callId);
      }
      return next;
    });
  }, []);

  const toggleToolGroupExpanded = useCallback((groupId: string): void => {
    setExpandedToolGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  }, []);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const lastPendingPromptRef = useRef<string | null>(null);
  const lastAppliedInjectNonceRef = useRef<number | null>(null);
  const lastAppliedFocusNonceRef = useRef<number | null>(null);
  const didInitialPrimaryFocusRef = useRef(false);
  const composerTextRef = useRef(composerText);
  composerTextRef.current = composerText;
  const caretOffsetRef = useRef(caretOffset);
  caretOffsetRef.current = caretOffset;

  const isBusy = isStudioAgentBusy(snapshot);
  const isUploadingMedia = snapshot.uploadingMedia || uploadProgress !== null;
  const uploadingLabel =
    uploadProgress !== null
      ? formatFluentMessage(l10n, 'studio-agent-uploading-media-progress', {
          current: Math.min(uploadProgress.completed + 1, uploadProgress.total),
          total: uploadProgress.total,
        })
      : snapshot.uploadingMedia
        ? formatFluentMessage(l10n, 'studio-agent-uploading-media')
        : undefined;
  const activeActivityStartedAtMs =
    snapshot.liveActivity.kind !== 'idle' ? snapshot.liveActivity.startedAtMs : null;
  const [clockNowMs, setClockNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (activeActivityStartedAtMs === null) {
      return undefined;
    }
    setClockNowMs(Date.now());
    const timer = setInterval(() => {
      setClockNowMs(Date.now());
    }, LIVE_ACTIVITY_TICK_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [activeActivityStartedAtMs]);

  const populateComposerAndFocus = useCallback((nextText: string): void => {
    composerTextRef.current = nextText;
    setComposerText(nextText);
    setCaretOffset(nextText.length);
    setDismissedAtOffset(null);
    requestAnimationFrame(() => {
      const input = textareaRef.current;
      if (input !== null) {
        input.focus();
        input.setSelectionRange(nextText.length, nextText.length);
      }
    });
  }, []);

  useEffect(() => {
    if (
      pendingComposerInject === undefined ||
      lastAppliedInjectNonceRef.current === pendingComposerInject.nonce
    ) {
      return;
    }
    lastAppliedInjectNonceRef.current = pendingComposerInject.nonce;
    const nextText =
      pendingComposerInject.mode === 'append-mention'
        ? appendMentionTokenToComposer(composerTextRef.current, pendingComposerInject.text)
        : pendingComposerInject.text;
    populateComposerAndFocus(nextText);
  }, [pendingComposerInject, populateComposerAndFocus]);

  useEffect(() => {
    if (focusNonce === undefined || focusNonce <= 0) {
      return;
    }
    if (lastAppliedFocusNonceRef.current === focusNonce) {
      return;
    }
    lastAppliedFocusNonceRef.current = focusNonce;
    textareaRef.current?.focus();
  }, [focusNonce]);

  useEffect(() => {
    if (didInitialPrimaryFocusRef.current) {
      return;
    }
    if (
      layoutVariant === 'primary' &&
      snapshot.turns.length === 0 &&
      composerTextRef.current.length === 0
    ) {
      didInitialPrimaryFocusRef.current = true;
      textareaRef.current?.focus();
    }
  }, [layoutVariant, snapshot.turns.length]);

  const layerById = useMemo(() => {
    const map = new Map<LayerId, PromptLayerDef>();
    for (const layer of catalog) {
      map.set(layer.id, layer);
    }
    if (activeRootDraft !== undefined) {
      map.set(activeRootDraft.id, activeRootDraft);
    }
    if (focusedLayerProp !== undefined) {
      map.set(focusedLayerProp.id, focusedLayerProp);
    }
    return map;
  }, [catalog, activeRootDraft, focusedLayerProp]);

  const scopedMediaAssets = mediaAssetsOverride ?? snapshot.mediaAssets;

  const chipLookupMediaAssets = useMemo(() => {
    if (mediaAssetsOverride === undefined) {
      return snapshot.mediaAssets;
    }
    if (snapshot.mediaAssets.length === 0) {
      return mediaAssetsOverride;
    }
    const seen = new Set(mediaAssetsOverride.map((item) => item.sha256));
    const extras = snapshot.mediaAssets.filter((item) => !seen.has(item.sha256));
    return extras.length > 0 ? [...mediaAssetsOverride, ...extras] : mediaAssetsOverride;
  }, [mediaAssetsOverride, snapshot.mediaAssets]);

  const workspaceMentionContext = useMemo<StudioMentionWorkspaceContext>(
    () => ({
      catalog,
      mediaAssets: scopedMediaAssets,
      ...(workspaceTree !== undefined ? { workspaceTree } : {}),
      ...(snapshot.imageGenConfig !== undefined ? { imageGenConfig: snapshot.imageGenConfig } : {}),
      ...(activeFolded !== undefined ? { activeFolded } : {}),
      ...(activeRootDraft !== undefined ? { activeRootDraft } : {}),
      ...(focusedLayerProp !== undefined ? { focusedLayer: focusedLayerProp } : {}),
      ...(layerTitles !== undefined ? { layerTitles } : {}),
    }),
    [
      catalog,
      scopedMediaAssets,
      workspaceTree,
      snapshot.imageGenConfig,
      activeFolded,
      activeRootDraft,
      focusedLayerProp,
      layerTitles,
    ],
  );

  const chipMentionContext = useMemo<StudioMentionWorkspaceContext>(
    () =>
      chipLookupMediaAssets === scopedMediaAssets
        ? workspaceMentionContext
        : {
            ...workspaceMentionContext,
            mediaAssets: chipLookupMediaAssets,
          },
    [chipLookupMediaAssets, scopedMediaAssets, workspaceMentionContext],
  );

  const activeAtQuery = useMemo(
    () => detectActiveStudioAtQuery(composerText, caretOffset),
    [composerText, caretOffset],
  );

  const mentionMenuOpen =
    activeAtQuery !== undefined && activeAtQuery.startOffset !== dismissedAtOffset;

  const allMatchedMentionCandidates = useMemo(
    () =>
      mentionMenuOpen && activeAtQuery !== undefined
        ? buildAssetMentionCandidates(workspaceMentionContext, activeAtQuery.query)
        : [],
    [mentionMenuOpen, activeAtQuery, workspaceMentionContext],
  );

  const mentionCategorySummary = useMemo(
    () => summarizeMentionCategories(allMatchedMentionCandidates),
    [allMatchedMentionCandidates],
  );

  const effectiveMentionCategory: StudioMentionFilterCategory =
    selectedMentionCategory !== 'all' &&
    mentionCategorySummary.counts[selectedMentionCategory] === 0 &&
    allMatchedMentionCandidates.length > 0
      ? 'all'
      : selectedMentionCategory;

  const mentionCandidates = useMemo(
    () =>
      effectiveMentionCategory === 'all'
        ? allMatchedMentionCandidates
        : allMatchedMentionCandidates.filter(
            (candidate) => candidate.category === effectiveMentionCategory,
          ),
    [allMatchedMentionCandidates, effectiveMentionCategory],
  );

  const boundedMentionIndex =
    mentionCandidates.length > 0 ? Math.min(mentionActiveIndex, mentionCandidates.length - 1) : 0;

  useEffect(() => {
    if (!mentionMenuOpen) {
      return;
    }
    void controller.refreshImageGenConfig();
  }, [mentionMenuOpen, controller]);

  useEffect(() => {
    setSelectedMentionCategory('all');
  }, [activeAtQuery?.startOffset]);

  useEffect(() => {
    setMentionActiveIndex(0);
  }, [activeAtQuery?.query, activeAtQuery?.startOffset, effectiveMentionCategory]);

  const handleScrollContainerScroll = (): void => {
    const el = scrollContainerRef.current;
    if (el === null) {
      return;
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom <= AUTO_SCROLL_NEAR_BOTTOM_PX;
  };

  // Follow newest turn updates & live activity progress without hijacking manual upward scroll.
  const activityCharMilestone =
    snapshot.liveActivity.kind === 'reasoning'
      ? Math.floor(snapshot.liveActivity.reasoningChars / 120)
      : snapshot.liveActivity.kind === 'streaming-tool-args'
        ? Math.floor(snapshot.liveActivity.streamedChars / 400)
        : snapshot.liveActivity.kind === 'streaming-reply'
          ? Math.floor(snapshot.liveActivity.replyChars / 120)
          : 0;
  const scrollTrigger = `${snapshot.turns.length}:${snapshot.pendingPromptText ?? ''}:${snapshot.liveActivity.kind}:${activityCharMilestone}:${snapshot.revision}`;
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (el === null || typeof el.scrollHeight !== 'number') {
      return;
    }
    const pendingPromptAppeared =
      snapshot.pendingPromptText !== null &&
      snapshot.pendingPromptText !== lastPendingPromptRef.current;
    lastPendingPromptRef.current = snapshot.pendingPromptText;
    if (pendingPromptAppeared) {
      isNearBottomRef.current = true;
    }
    if (isNearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [scrollTrigger, snapshot.pendingPromptText]);

  const activeProject =
    snapshot.workspaceFocus.activeProjectId !== undefined
      ? layerById.get(snapshot.workspaceFocus.activeProjectId)
      : undefined;
  const focusedLayer =
    snapshot.workspaceFocus.focusedLayerId !== undefined
      ? layerById.get(snapshot.workspaceFocus.focusedLayerId)
      : focusedLayerProp;

  const isDraftSession = snapshot.activeSessionId === undefined;
  const newDraftSessionLabel = formatFluentMessage(l10n, 'studio-agent-session-new-draft');

  const sessionOptions = useMemo(() => {
    const rawItems = snapshot.sessions.map((item) => {
      const projTitle = item.projections?.values?.['title'];
      const rawTitle =
        typeof projTitle === 'string' && projTitle.trim().length > 0
          ? projTitle.trim()
          : snapshot.sessionTitles[item.sessionId]?.trim();
      const baseLabel =
        rawTitle !== undefined && rawTitle.length > 0
          ? rawTitle
          : `${formatFluentMessage(l10n, 'studio-agent-session-untitled')} (${String(item.sessionId).slice(-4)})`;
      return { sessionId: item.sessionId, baseLabel };
    });

    const labelCounts = new Map<string, number>();
    for (const item of rawItems) {
      labelCounts.set(item.baseLabel, (labelCounts.get(item.baseLabel) ?? 0) + 1);
    }

    return rawItems.map((item) => ({
      sessionId: item.sessionId,
      label:
        (labelCounts.get(item.baseLabel) ?? 0) > 1
          ? `${item.baseLabel} (${String(item.sessionId).slice(-4)})`
          : item.baseLabel,
    }));
  }, [snapshot.sessions, snapshot.sessionTitles, l10n]);

  const activeSessionTitle = useMemo(() => {
    if (isDraftSession) {
      return newDraftSessionLabel;
    }
    const matched = sessionOptions.find((item) => item.sessionId === snapshot.activeSessionId);
    return matched?.label ?? formatFluentMessage(l10n, 'studio-agent-session-untitled');
  }, [isDraftSession, newDraftSessionLabel, sessionOptions, snapshot.activeSessionId, l10n]);

  const modelValue = useMemo(() => {
    if (snapshot.selectedModel !== undefined) {
      return `${snapshot.selectedModel.provider}${MODEL_VALUE_DELIMITER}${snapshot.selectedModel.model}`;
    }
    if (snapshot.modelCatalog !== undefined) {
      return `${snapshot.modelCatalog.defaultProvider}${MODEL_VALUE_DELIMITER}${snapshot.modelCatalog.defaultModel}`;
    }
    return '';
  }, [snapshot.selectedModel, snapshot.modelCatalog]);

  const hasModelOptions = useMemo(
    () => snapshot.modelCatalog?.groups.some((group) => group.models.length > 0) ?? false,
    [snapshot.modelCatalog],
  );

  const activeModelLabel = useMemo(() => {
    if (snapshot.modelCatalog !== undefined && modelValue.length > 0) {
      for (const group of snapshot.modelCatalog.groups) {
        for (const model of group.models) {
          if (`${group.id}${MODEL_VALUE_DELIMITER}${model.id}` === modelValue) {
            return model.name;
          }
        }
      }
    }
    return formatFluentMessage(l10n, 'studio-agent-model-default');
  }, [snapshot.modelCatalog, modelValue, l10n]);

  const insertTextAtRange = useCallback(
    (replacement: string, rangeStart: number, rangeEnd: number): void => {
      setComposerText((prev) => {
        const before = prev.slice(0, rangeStart);
        const after = prev.slice(rangeEnd);
        return `${before}${replacement}${after}`;
      });
      const nextCaret = rangeStart + replacement.length;
      setCaretOffset(nextCaret);
      setDismissedAtOffset(null);
      requestAnimationFrame(() => {
        const input = textareaRef.current;
        if (input !== null) {
          input.focus();
          input.setSelectionRange(nextCaret, nextCaret);
        }
      });
    },
    [],
  );

  const handleSelectMention = useCallback(
    (candidate: AssetMentionCandidate): void => {
      if (activeAtQuery === undefined) {
        return;
      }
      insertTextAtRange(candidate.insertText, activeAtQuery.startOffset, activeAtQuery.endOffset);
    },
    [activeAtQuery, insertTextAtRange],
  );

  const handleNavigateMentionChip = useCallback(
    (mention: ParsedStudioElementMention): void => {
      if (onNavigateToMention !== undefined) {
        onNavigateToMention(mention);
        return;
      }
      if (mention.kind === 'project' || mention.kind === 'layer') {
        onFocusLayer(mention.layerId);
      } else if (mention.kind === 'ui') {
        onPreviewFrontend(mention.layerId);
      } else if (mention.kind === 'file') {
        if (onOpenFileInVisualCanvas !== undefined) {
          onOpenFileInVisualCanvas(mention.relPath);
        } else {
          onOpenFileInIde?.(mention.relPath);
        }
      } else if (
        mention.kind !== 'cas' &&
        mention.kind !== 'image-model' &&
        mention.layerId !== undefined
      ) {
        onFocusLayer(mention.layerId);
      }
    },
    [
      onNavigateToMention,
      onFocusLayer,
      onPreviewFrontend,
      onOpenFileInVisualCanvas,
      onOpenFileInIde,
    ],
  );

  const handleToggleMentionTrigger = (): void => {
    if (mentionMenuOpen && activeAtQuery !== undefined) {
      setDismissedAtOffset(activeAtQuery.startOffset);
      return;
    }
    const input = textareaRef.current;
    const rawPos = input !== null ? input.selectionStart : composerText.length;
    const pos = Math.max(0, Math.min(rawPos, composerText.length));
    const charBefore = pos > 0 ? composerText[pos - 1] : undefined;
    const needsLeadingSpace = charBefore !== undefined && !/\s/.test(charBefore);
    const insertion = needsLeadingSpace ? ' @' : '@';
    insertTextAtRange(insertion, pos, pos);
  };

  const uploadFilesAndInsertMentions = useCallback(
    async (files: readonly File[]): Promise<void> => {
      setLocalUploadNotice(null);
      const supportedFiles = files.filter((file) => isSupportedMediaFile(file));
      if (supportedFiles.length < files.length) {
        setLocalUploadNotice(formatFluentMessage(l10n, 'studio-agent-unsupported-file'));
      }
      if (supportedFiles.length === 0) {
        return;
      }

      const mentionsToInsert: string[] = [];
      setUploadProgress({ completed: 0, total: supportedFiles.length });
      try {
        for (const [index, file] of supportedFiles.entries()) {
          const bytesBase64 = await encodeFileToBase64(file);
          const res = await controller.uploadMediaFile({
            fileName: file.name || 'media',
            ...(file.type.length > 0 ? { mimeType: file.type } : {}),
            bytesBase64,
          });
          if (res.ok) {
            mentionsToInsert.push(res.mention);
          }
          setUploadProgress({ completed: index + 1, total: supportedFiles.length });
        }
      } finally {
        setUploadProgress(null);
      }

      if (mentionsToInsert.length === 0) {
        return;
      }
      // Read the live draft/caret only after every upload settles so text typed meanwhile survives.
      const insertion = insertMentionTokensAtCaret(
        composerTextRef.current,
        caretOffsetRef.current,
        mentionsToInsert,
      );
      composerTextRef.current = insertion.text;
      caretOffsetRef.current = insertion.caretOffset;
      setComposerText(insertion.text);
      setCaretOffset(insertion.caretOffset);
      setDismissedAtOffset(null);
      requestAnimationFrame(() => {
        const input = textareaRef.current;
        if (input !== null) {
          input.focus();
          input.setSelectionRange(insertion.caretOffset, insertion.caretOffset);
        }
      });
    },
    [controller, l10n],
  );

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const selectedFiles = event.target.files !== null ? Array.from(event.target.files) : [];
    event.target.value = '';
    if (selectedFiles.length > 0) {
      void uploadFilesAndInsertMentions(selectedFiles);
    }
  };

  const handleComposerPaste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = Array.from(event.clipboardData.files).filter((file) =>
      isSupportedMediaFile(file),
    );
    if (files.length === 0) {
      return;
    }
    event.preventDefault();
    void uploadFilesAndInsertMentions(files);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (event.dataTransfer.types.includes('Files')) {
      event.preventDefault();
      setDraggingFiles(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDraggingFiles(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDraggingFiles(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) {
      void uploadFilesAndInsertMentions(files);
    }
  };

  const handleSendText = useCallback(
    async (rawText: string): Promise<void> => {
      const trimmed = rawText.trim();
      if (trimmed.length === 0 || isStudioAgentBusy(controller.getSnapshot())) {
        return;
      }
      setLocalUploadNotice(null);
      const previousDraft = trimmed;
      composerTextRef.current = '';
      setComposerText('');
      setCaretOffset(0);
      setDismissedAtOffset(null);
      const res = await controller.sendPrompt(trimmed);
      if (!res.ok && composerTextRef.current.length === 0) {
        composerTextRef.current = previousDraft;
        setComposerText(previousDraft);
        setCaretOffset(previousDraft.length);
      }
    },
    [controller],
  );

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (mentionMenuOpen) {
      if (event.key === 'Tab') {
        event.preventDefault();
        const tabOrder: readonly StudioMentionFilterCategory[] = [
          'all',
          ...mentionCategorySummary.nonEmptyCategories,
        ];
        if (tabOrder.length > 1) {
          const currentIdx = Math.max(0, tabOrder.indexOf(effectiveMentionCategory));
          const delta = event.shiftKey ? -1 : 1;
          const nextTab = tabOrder[(currentIdx + delta + tabOrder.length) % tabOrder.length];
          if (nextTab !== undefined) {
            setSelectedMentionCategory(nextTab);
            setMentionActiveIndex(0);
          }
        }
        return;
      }
      if (event.key === 'ArrowDown' && mentionCandidates.length > 0) {
        event.preventDefault();
        setMentionActiveIndex((prev) => (prev + 1) % mentionCandidates.length);
        return;
      }
      if (event.key === 'ArrowUp' && mentionCandidates.length > 0) {
        event.preventDefault();
        setMentionActiveIndex(
          (prev) => (prev - 1 + mentionCandidates.length) % mentionCandidates.length,
        );
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        const selected = mentionCandidates[boundedMentionIndex];
        if (selected !== undefined) {
          event.preventDefault();
          handleSelectMention(selected);
          return;
        }
      }
      if (event.key === 'Escape' && activeAtQuery !== undefined) {
        event.preventDefault();
        setDismissedAtOffset(activeAtQuery.startOffset);
        return;
      }
    }

    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void handleSendText(composerText);
    }
  };

  const renderUserPromptSegments = (text: string, keyPrefix: string) => {
    const segments = tokenizeStudioMentions(text);
    return segments.map((segment, index) => {
      const key = `${keyPrefix}-${index}`;
      if (segment.kind === 'text') {
        return <span key={key}>{segment.text}</span>;
      }

      const { mention } = segment;
      const meta = resolveMentionChipMeta(mention, chipMentionContext);
      const kindLabel = formatFluentMessage(l10n, resolveChipKindMessageId(mention.kind));
      const chipDisplayText = formatFluentMessage(l10n, 'studio-agent-chip-label', {
        kind: kindLabel,
        label: meta.label,
      });
      const imageUrl = tryResolveSafeCasUrl(meta.imageUri);

      const chipLeadingVisual =
        imageUrl !== undefined ? (
          <img
            src={imageUrl}
            alt={meta.label}
            className={cn(
              'h-4 w-4 shrink-0 object-cover',
              mention.kind === 'actor' ? 'rounded-full' : 'rounded-xs',
            )}
          />
        ) : (
          renderChipIcon(mention.kind)
        );

      if (meta.interactive) {
        const legacyLayerAttr =
          mention.kind === 'layer' || mention.kind === 'project'
            ? { 'data-studio-user-mention-layer': mention.layerId }
            : {};
        return (
          <button
            key={key}
            type="button"
            data-studio-mention-chip={mention.canonical}
            data-studio-mention-kind={mention.kind}
            {...legacyLayerAttr}
            title={mention.canonical}
            aria-label={formatFluentMessage(l10n, 'studio-agent-chip-jump-aria', {
              kind: kindLabel,
              label: meta.label,
              canonical: mention.canonical,
            })}
            onClick={() => handleNavigateMentionChip(mention)}
            className="mx-0.5 inline-flex max-w-full items-center gap-1 rounded-md border border-border-strong/50 bg-surface-panel/90 px-1.5 py-0.5 align-middle text-[11px] font-medium leading-snug text-fg-primary transition-colors hover:border-accent-primary/60 hover:bg-surface-elevated cursor-pointer"
          >
            {chipLeadingVisual}
            <span className="max-w-[168px] truncate">{chipDisplayText}</span>
          </button>
        );
      }

      return (
        <span
          key={key}
          data-studio-mention-chip={mention.canonical}
          data-studio-mention-kind="cas"
          {...(mention.kind === 'cas' ? { 'data-studio-user-mention-cas': mention.sha256 } : {})}
          title={mention.canonical}
          className="mx-0.5 inline-flex max-w-full items-center gap-1 rounded-md border border-border-strong/50 bg-surface-panel/90 px-1.5 py-0.5 align-middle text-[11px] font-medium leading-snug text-fg-primary"
        >
          {chipLeadingVisual}
          <span className="max-w-[168px] truncate">{chipDisplayText}</span>
        </span>
      );
    });
  };

  const renderUserPromptBubble = (turn: Readonly<StudioAgentTurn>) => {
    if (turn.userText === undefined || turn.userText.trim().length === 0) {
      return null;
    }
    return (
      <div className="flex justify-end" data-studio-turn-user={turn.turn}>
        <div className="max-w-[90%] rounded-2xl rounded-tr-sm bg-bubble-user px-3 py-2 text-xs leading-relaxed text-bubble-user-fg shadow-xs">
          <div className="whitespace-pre-wrap break-words">
            {renderUserPromptSegments(turn.userText, String(turn.turn))}
          </div>
        </div>
      </div>
    );
  };

  const renderToolCallCard = (call: Readonly<StudioToolCallView>) => {
    const labelMsgId = resolveToolLabelMessageId(call.name);
    const toolLabel = labelMsgId !== undefined ? formatFluentMessage(l10n, labelMsgId) : call.name;
    const primaryLayerId = call.mutatedLayerIds[0] ?? call.targetLayerId;
    const isDeletedPrimary =
      primaryLayerId !== undefined && call.deletedLayerIds.includes(primaryLayerId);
    const resolvedLayer =
      primaryLayerId !== undefined && !isDeletedPrimary ? layerById.get(primaryLayerId) : undefined;
    const canJumpLayer = primaryLayerId !== undefined && !isDeletedPrimary;
    const canPreviewFrontend =
      call.name === 'studio_design_frontend' &&
      call.status === 'success' &&
      call.designedFrontendMode !== null &&
      primaryLayerId !== undefined &&
      !isDeletedPrimary;
    const generatedImageUrl =
      call.name === 'studio_generate_image' && call.status === 'success'
        ? tryResolveSafeCasUrl(call.generatedAssetUri)
        : undefined;

    const toolIcon =
      call.name === 'studio_design_frontend' ||
      (call.filePath?.startsWith('ui/') === true &&
        (call.name === 'studio_write_file' || call.name === 'studio_edit_file')) ? (
        <LayoutPanelTop className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
      ) : call.name === 'studio_generate_image' ? (
        <ImageIcon className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
      ) : call.name === 'studio_write_file' ? (
        <FilePlus2 className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
      ) : call.name === 'studio_edit_file' || call.name === 'studio_read_file' ? (
        <FileCode2 className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
      ) : call.name === 'studio_list_files' ? (
        <FolderSearch className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
      ) : call.name === 'studio_grep_files' ? (
        <Search className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
      ) : call.name === 'studio_delete_file' ? (
        <Trash2 className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
      ) : call.name === 'studio_validate_project' ? (
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
      ) : call.name === 'studio_create_project' ? (
        <FolderKanban className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
      ) : call.name === 'studio_test_mechanic' ? (
        <Code2 className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
      ) : (
        <Wrench className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
      );

    const hasTargetFile =
      call.filePath !== undefined && call.filePath !== '.' && call.name !== 'studio_delete_file';
    const canOpenInVisualCanvas = onOpenFileInVisualCanvas !== undefined && hasTargetFile;
    const canOpenInIde = !canOpenInVisualCanvas && onOpenFileInIde !== undefined && hasTargetFile;
    const hasDiffs = call.status === 'success' && call.diffs !== undefined && call.diffs.length > 0;
    const diffExpanded = hasDiffs && expandedDiffCallIds.has(call.callId);

    return (
      <div
        key={call.callId}
        data-studio-tool-card={call.name}
        data-studio-tool-status={call.status}
        className={cn(
          'rounded-xl border px-2.5 py-1.5 text-xs shadow-xs transition-colors',
          call.status === 'running'
            ? 'border-accent-primary/45 bg-accent-primary/5'
            : 'border-border-subtle bg-surface-canvas',
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {toolIcon}
            <span className="truncate font-medium text-fg-primary">{toolLabel}</span>
            {call.filePath !== undefined && (
              <Badge
                variant="muted"
                title={call.filePath}
                className="max-w-[160px] truncate px-1.5 py-0.5 font-mono text-[10px] leading-none"
              >
                {call.filePath}
              </Badge>
            )}
            {call.name === 'studio_test_mechanic' &&
              call.scriptId !== undefined &&
              call.scriptId !== call.filePath && (
                <Badge
                  variant="muted"
                  className="max-w-[120px] truncate px-1.5 py-0.5 font-mono text-[10px] leading-none"
                >
                  {call.scriptId}
                </Badge>
              )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {call.name === 'studio_validate_project' &&
              call.status === 'success' &&
              call.validationValid !== undefined && (
                <Badge
                  variant={call.validationValid ? 'success' : 'warning'}
                  className="px-1.5 py-0.5 text-[10px] leading-none"
                >
                  {formatFluentMessage(
                    l10n,
                    call.validationValid
                      ? 'studio-agent-tool-validate-ok'
                      : 'studio-agent-tool-validate-issues',
                    { count: call.validationErrorCount ?? 0 },
                  )}
                </Badge>
              )}
            {canOpenInVisualCanvas &&
              call.status === 'success' &&
              call.filePath !== undefined &&
              onOpenFileInVisualCanvas !== undefined && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-studio-open-file-visual={call.filePath}
                  title={formatFluentMessage(l10n, 'studio-agent-tool-open-file-visual')}
                  className="h-5 gap-1 px-1.5 text-[10px] text-fg-secondary hover:text-fg-primary"
                  onClick={() => onOpenFileInVisualCanvas(call.filePath ?? '')}
                >
                  <Eye className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'studio-agent-tool-open-file-visual')}</span>
                </Button>
              )}
            {canOpenInIde &&
              call.status === 'success' &&
              call.filePath !== undefined &&
              onOpenFileInIde !== undefined && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-studio-open-file-ide={call.filePath}
                  title={formatFluentMessage(l10n, 'studio-agent-tool-open-file-ide')}
                  className="h-5 gap-1 px-1.5 text-[10px] text-fg-secondary hover:text-fg-primary"
                  onClick={() => onOpenFileInIde(call.filePath ?? '')}
                >
                  <FileCode2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'studio-agent-tool-open-file-ide')}</span>
                </Button>
              )}
            {call.status === 'success' &&
              (call.addedLines !== undefined || call.removedLines !== undefined) && (
                <span className="flex items-center gap-1 font-mono text-[10px] tabular-nums">
                  {(call.addedLines ?? 0) > 0 && (
                    <span className="text-status-success">+{call.addedLines}</span>
                  )}
                  {(call.removedLines ?? 0) > 0 && (
                    <span className="text-status-danger">-{call.removedLines}</span>
                  )}
                </span>
              )}
            {hasDiffs && (
              <button
                type="button"
                data-studio-toggle-tool-diff={call.callId}
                aria-expanded={diffExpanded}
                title={formatFluentMessage(
                  l10n,
                  diffExpanded
                    ? 'studio-agent-tool-hide-diff-btn'
                    : 'studio-agent-tool-show-diff-btn',
                )}
                onClick={() => toggleDiffExpanded(call.callId)}
                className="inline-flex h-5 items-center gap-0.5 rounded-md px-1.5 text-[10px] font-medium text-fg-muted transition-colors hover:bg-surface-elevated hover:text-fg-primary cursor-pointer"
              >
                {diffExpanded ? (
                  <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {formatFluentMessage(
                    l10n,
                    diffExpanded
                      ? 'studio-agent-tool-hide-diff-btn'
                      : 'studio-agent-tool-show-diff-btn',
                  )}
                </span>
              </button>
            )}
            {call.status === 'running' && call.argumentsRaw.length > 0 && (
              <Badge
                variant="accent"
                data-studio-tool-stream-chars={call.argumentsRaw.length}
                className="px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums"
              >
                {formatFluentMessage(l10n, 'studio-agent-tool-stream-chars', {
                  count: formatCompactCharCount(call.argumentsRaw.length),
                })}
              </Badge>
            )}
            <span className="shrink-0">
              {call.status === 'running' ? (
                <Loader2
                  className="h-3.5 w-3.5 animate-spin text-accent-primary"
                  aria-hidden="true"
                />
              ) : call.status === 'success' ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
              )}
            </span>
          </div>
        </div>

        {call.name === 'studio_generate_image' &&
          call.status === 'running' &&
          call.promptPreview !== undefined && (
            <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-fg-secondary">
              {call.promptPreview}
            </p>
          )}

        {call.status === 'error' &&
          (call.errorMessage !== undefined || call.errorCode !== undefined) && (
            <div className="mt-1.5 rounded-md border border-status-danger/40 bg-status-danger/10 px-2 py-1 text-[11px] text-status-danger">
              {call.errorCode !== undefined && call.errorMessage !== undefined
                ? formatFluentMessage(l10n, 'studio-agent-tool-error', {
                    code: call.errorCode,
                    message: call.errorMessage,
                  })
                : (call.errorMessage ?? call.errorCode)}
            </div>
          )}

        {call.name === 'studio_generate_image' &&
          call.status === 'success' &&
          call.generatedAssetUri !== undefined &&
          generatedImageUrl !== undefined && (
            <div
              data-studio-tool-image-preview={call.generatedAssetUri}
              className="mt-2 flex items-center gap-2.5 border-t border-border-subtle pt-2"
            >
              <img
                src={generatedImageUrl}
                alt={
                  call.promptPreview ??
                  formatFluentMessage(l10n, 'studio-agent-tool-generate-image')
                }
                className="h-14 w-14 shrink-0 rounded-lg border border-border-subtle bg-surface-panel object-cover"
              />
              <div className="min-w-0 flex-1 space-y-1">
                {call.promptPreview !== undefined && (
                  <p className="line-clamp-2 text-[11px] leading-snug text-fg-secondary">
                    {call.promptPreview}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-1">
                  {call.generatedImageModel !== undefined && (
                    <Badge
                      variant="muted"
                      data-studio-tool-image-model={call.generatedImageModel}
                      className="max-w-full truncate px-1.5 py-0.5 font-mono text-[10px] leading-none"
                    >
                      {call.generatedImageModel}
                    </Badge>
                  )}
                  {call.generatedAspectRatio !== undefined && (
                    <Badge
                      variant="muted"
                      className="shrink-0 px-1.5 py-0.5 font-mono text-[10px] leading-none"
                    >
                      {call.generatedAspectRatio}
                    </Badge>
                  )}
                </div>
              </div>
            </div>
          )}

        {hasDiffs && diffExpanded && call.diffs !== undefined && (
          <div
            data-studio-tool-diff={call.filePath ?? call.callId}
            className="mt-1.5 border-t border-border-subtle pt-1.5"
          >
            <TavernDiffBlock diffs={call.diffs} maxLines={12} />
          </div>
        )}

        {call.deletedLayerIds.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px] text-fg-muted">
            <Badge variant="muted" className="px-1.5 py-0.5 text-[10px] leading-none">
              {formatFluentMessage(l10n, 'studio-agent-tool-deleted-count', {
                count: call.deletedLayerIds.length,
              })}
            </Badge>
            <span className="truncate font-mono text-[10px]">
              {call.deletedLayerIds.join(', ')}
            </span>
          </div>
        )}

        {(canJumpLayer || canPreviewFrontend) && primaryLayerId !== undefined && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-border-subtle pt-2">
            <div className="flex min-w-0 items-center gap-1">
              <Badge
                variant="muted"
                className="max-w-[150px] truncate px-1.5 py-0.5 text-[10px] leading-none"
              >
                {resolvedLayer?.title ?? primaryLayerId}
              </Badge>
              {call.name === 'studio_design_frontend' &&
                call.designedFrontendMode !== undefined &&
                call.designedFrontendMode !== null && (
                  <Badge
                    variant="accent"
                    className="shrink-0 px-1.5 py-0.5 text-[10px] leading-none"
                  >
                    {formatFluentMessage(
                      l10n,
                      resolveDesignedFrontendModeMessageId(call.designedFrontendMode),
                    )}
                  </Badge>
                )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {canJumpLayer && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-studio-jump-layer={primaryLayerId}
                  className="h-6 px-2 text-[11px]"
                  onClick={() => onFocusLayer(primaryLayerId)}
                >
                  <Layers className="h-3 w-3" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'studio-agent-tool-jump-layer')}</span>
                </Button>
              )}
              {canPreviewFrontend && (
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  data-studio-preview-frontend={primaryLayerId}
                  className="h-6 px-2 text-[11px]"
                  onClick={() => onPreviewFrontend(primaryLayerId)}
                >
                  <Eye className="h-3 w-3" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'studio-agent-tool-preview-frontend')}</span>
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  const hasSessionSelect = sessionOptions.length > 0;
  const hasModelSelect = hasModelOptions && snapshot.modelCatalog !== undefined;

  const activeProjectPillText =
    activeProject !== undefined
      ? formatFluentMessage(l10n, 'studio-agent-context-project', {
          title: layerTitles?.get(activeProject.id) ?? (activeProject.title || activeProject.id),
        })
      : formatFluentMessage(l10n, 'studio-agent-context-none');

  const focusedLayerPillText =
    focusedLayer !== undefined && focusedLayer.id !== activeProject?.id
      ? formatFluentMessage(l10n, 'studio-agent-context-focused', {
          title: layerTitles?.get(focusedLayer.id) ?? (focusedLayer.title || focusedLayer.id),
        })
      : undefined;

  return (
    <aside
      data-studio-agent-pane="true"
      data-studio-agent-layout={layoutVariant}
      className={cn(
        'flex h-full min-h-0 flex-col bg-surface-panel',
        layoutVariant === 'primary'
          ? 'w-full min-w-0 flex-1 border-r border-border-subtle'
          : 'w-[360px] shrink-0 border-l border-border-subtle xl:w-[400px]',
      )}
    >
      {/* Top Bar & Session History Switcher */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-1.5 border-b border-border-subtle px-3">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <Sparkles className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
          {hasSessionSelect ? (
            <div className="min-w-0 flex-1">
              <Select
                value={snapshot.activeSessionId ?? NEW_DRAFT_SESSION_VALUE}
                onValueChange={(val) => {
                  if (val === NEW_DRAFT_SESSION_VALUE) {
                    controller.startNewConversation();
                    return;
                  }
                  if (val.length > 0) {
                    controller.selectSession(val as SessionId);
                  }
                }}
              >
                <SelectTrigger
                  data-studio-agent-session-select="true"
                  title={activeSessionTitle}
                  aria-label={formatFluentMessage(l10n, 'studio-agent-session-select-aria')}
                  className="h-7 min-w-0 border-transparent bg-transparent px-1.5 py-0.5 text-xs font-medium shadow-none hover:bg-surface-elevated"
                >
                  <SelectValue placeholder={newDraftSessionLabel} />
                </SelectTrigger>
                <SelectContent>
                  {isDraftSession && (
                    <SelectItem value={NEW_DRAFT_SESSION_VALUE}>{newDraftSessionLabel}</SelectItem>
                  )}
                  {sessionOptions.map((item) => (
                    <SelectItem key={item.sessionId} value={item.sessionId}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <h2 className="truncate text-xs font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'studio-agent-title')}
            </h2>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isBusy && (
            <Badge
              variant="accent"
              data-studio-agent-busy-badge="true"
              className="shrink-0 gap-1 px-1.5 py-0.5 text-[10px] leading-none animate-pulse"
            >
              <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'studio-agent-status-working')}</span>
            </Badge>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            disabled={
              snapshot.creatingSession ||
              snapshot.sendingPrompt ||
              (snapshot.activeSessionId === undefined &&
                snapshot.turns.length === 0 &&
                snapshot.pendingPromptText === null)
            }
            data-studio-agent-new-session="true"
            aria-label={formatFluentAttribute(l10n, 'studio-agent-new-session', 'aria-label')}
            title={formatFluentAttribute(l10n, 'studio-agent-new-session', 'title')}
            onClick={() => {
              controller.startNewConversation();
            }}
          >
            {snapshot.creatingSession ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>
          {!hideCloseButton && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              data-studio-agent-close="true"
              aria-label={formatFluentAttribute(l10n, 'studio-agent-close', 'aria-label')}
              title={formatFluentAttribute(l10n, 'studio-agent-close', 'title')}
              onClick={onClose}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {/* Compact Workspace Focus Strip */}
      <div className="flex shrink-0 items-center border-b border-border-subtle bg-surface-canvas/50 px-3 py-1.5">
        <div
          data-studio-agent-focus-chip="true"
          className="flex min-w-0 flex-wrap items-center gap-1 text-[11px] text-fg-secondary"
        >
          <Badge
            variant="muted"
            title={activeProjectPillText}
            className="max-w-full truncate px-2 py-0.5 text-[10px] leading-snug"
          >
            {activeProjectPillText}
          </Badge>
          {focusedLayerPillText !== undefined && (
            <Badge
              variant="accent"
              title={focusedLayerPillText}
              className="max-w-full truncate px-2 py-0.5 text-[10px] leading-snug"
            >
              {focusedLayerPillText}
            </Badge>
          )}
        </div>
      </div>

      {/* Conversation Body */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScrollContainerScroll}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3"
      >
        {snapshot.lastError !== null && (
          <div
            role="alert"
            data-studio-agent-error="true"
            className="flex items-start justify-between gap-2 rounded-lg border border-status-danger/40 bg-status-danger/10 px-2.5 py-2 text-xs text-status-danger"
          >
            <span className="min-w-0 break-words">{snapshot.lastError}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-5 w-5 shrink-0"
              aria-label={formatFluentMessage(l10n, 'common-action-close')}
              onClick={() => controller.clearError()}
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </Button>
          </div>
        )}

        {snapshot.turns.length === 0 &&
        snapshot.pendingPromptText === null &&
        snapshot.liveActivity.kind === 'idle' ? (
          <div
            data-studio-agent-empty="true"
            className="space-y-3 rounded-xl border border-border-subtle bg-surface-canvas p-3.5"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'studio-agent-empty-title')}</span>
              </div>
              <p className="text-xs leading-relaxed text-fg-secondary">
                {formatFluentMessage(l10n, 'studio-agent-empty-desc')}
              </p>
            </div>

            <ul data-studio-onboarding-guide="true" className="space-y-2">
              {STUDIO_ONBOARDING_CUES.map((cue) => (
                <li
                  key={cue.id}
                  data-studio-onboarding-cue={cue.id}
                  className="flex items-start gap-2 rounded-lg border border-border-subtle/80 bg-surface-panel/70 px-2.5 py-2 text-xs leading-relaxed"
                >
                  <span
                    className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-accent-primary/10 text-accent-primary"
                    aria-hidden="true"
                  >
                    {renderOnboardingCueIcon(cue.id)}
                  </span>
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-medium text-fg-primary">
                      {formatFluentMessage(l10n, cue.titleKey)}
                    </p>
                    <p className="text-[11px] leading-relaxed text-fg-secondary">
                      {formatFluentMessage(l10n, cue.descKey)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            {snapshot.turns.map((turn) => (
              <div key={turn.turn} data-studio-agent-turn={turn.turn} className="space-y-2">
                {renderUserPromptBubble(turn)}

                {turn.reasoning.map((entry) => (
                  <AIReasoningCollapsible
                    key={entry.id}
                    text={entry.text}
                    streaming={entry.streaming}
                  />
                ))}

                {turn.toolCalls.length > 0 && (
                  <div className="space-y-1.5">
                    {partitionStudioToolCalls(turn.turn, turn.toolCalls).map((segment) =>
                      segment.kind === 'standalone' ? (
                        renderToolCallCard(segment.call)
                      ) : (
                        <StudioToolCallGroup
                          key={segment.groupId}
                          group={segment}
                          expanded={expandedToolGroupIds.has(segment.groupId)}
                          onToggle={toggleToolGroupExpanded}
                          renderToolCallCard={renderToolCallCard}
                        />
                      ),
                    )}
                  </div>
                )}

                {turn.markdownText.trim().length > 0 && (
                  <div
                    data-studio-turn-assistant={turn.turn}
                    className="rounded-xl border border-border-subtle bg-surface-canvas px-3 py-2.5 text-xs text-fg-primary"
                  >
                    <SafeMarkdown
                      content={turn.markdownText}
                      streaming={turn.status === 'streaming'}
                      variant="compact"
                    />
                  </div>
                )}

                {turn.status === 'aborted' && (
                  <div className="text-[11px] text-fg-muted">
                    {formatFluentMessage(l10n, 'studio-agent-turn-aborted')}
                  </div>
                )}

                {turn.status === 'interrupted' && (
                  <div className="text-[11px] text-fg-muted">
                    {formatFluentMessage(l10n, 'studio-agent-turn-interrupted')}
                  </div>
                )}

                {turn.errorMessage !== undefined && (
                  <div
                    role="alert"
                    className="rounded-lg border border-status-danger/40 bg-status-danger/10 px-2.5 py-1.5 text-xs text-status-danger"
                  >
                    {turn.errorMessage}
                  </div>
                )}

                {turn.status !== 'streaming' &&
                  (() => {
                    const checkpoint = turnGitCheckpoints?.get(turn.turn);
                    if (checkpoint === undefined) {
                      return null;
                    }
                    return (
                      <div
                        data-studio-turn-git-checkpoint={turn.turn}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-canvas/80 px-2.5 py-1.5 text-[11px] text-fg-secondary"
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <ShieldCheck
                            className="h-3.5 w-3.5 shrink-0 text-status-success"
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            {formatFluentMessage(l10n, 'studio-agent-turn-git-checkpoint', {
                              sha: checkpoint.shortSha,
                            })}
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {checkpoint.preTurnBaseSha !== undefined &&
                            onUndoTurnGitCheckpoint !== undefined && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                className="h-6 gap-1 px-2 text-[11px]"
                                data-studio-undo-turn-git={turn.turn}
                                onClick={() => {
                                  const baseSha = checkpoint.preTurnBaseSha;
                                  if (baseSha !== undefined) {
                                    onUndoTurnGitCheckpoint(turn.turn, baseSha);
                                  }
                                }}
                              >
                                <Undo2 className="h-3 w-3 text-accent-primary" aria-hidden="true" />
                                <span>
                                  {formatFluentMessage(l10n, 'studio-agent-turn-git-undo-btn')}
                                </span>
                              </Button>
                            )}

                          {onOpenGitHistory !== undefined && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-6 gap-1 px-2 text-[11px]"
                              data-studio-open-git-history={turn.turn}
                              onClick={onOpenGitHistory}
                            >
                              <History className="h-3 w-3" aria-hidden="true" />
                              <span>
                                {formatFluentMessage(l10n, 'studio-agent-turn-git-history-btn')}
                              </span>
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })()}
              </div>
            ))}

            {snapshot.pendingPromptText !== null && (
              <div className="flex justify-end" data-studio-optimistic-user="true">
                <div className="max-w-[90%] rounded-2xl rounded-tr-sm bg-bubble-user px-3 py-2 text-xs leading-relaxed text-bubble-user-fg shadow-xs">
                  <div className="whitespace-pre-wrap break-words">
                    {renderUserPromptSegments(snapshot.pendingPromptText, 'optimistic')}
                  </div>
                </div>
              </div>
            )}

            {snapshot.liveActivity.kind !== 'idle' && (
              <div
                role="status"
                aria-live="polite"
                data-studio-live-activity={snapshot.liveActivity.kind}
                className="flex items-center justify-between gap-2 rounded-xl border border-accent-primary/35 bg-accent-primary/10 px-3 py-2 text-xs text-fg-primary shadow-2xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Loader2
                    className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-primary"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 truncate font-medium text-fg-primary">
                    {resolveLiveActivityMessage(snapshot.liveActivity, l10n)}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-0.5" aria-hidden="true">
                    <span className="h-1 w-1 rounded-full bg-accent-primary animate-pulse" />
                    <span className="h-1 w-1 rounded-full bg-accent-primary animate-pulse [animation-delay:150ms]" />
                    <span className="h-1 w-1 rounded-full bg-accent-primary animate-pulse [animation-delay:300ms]" />
                  </span>
                </div>
                <span
                  data-studio-activity-elapsed="true"
                  className="shrink-0 rounded-md bg-surface-canvas/70 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-fg-secondary"
                >
                  {formatElapsedLabel(
                    Math.max(
                      0,
                      Math.floor((clockNowMs - snapshot.liveActivity.startedAtMs) / 1000),
                    ),
                    l10n,
                  )}
                </span>
              </div>
            )}
          </>
        )}
      </div>

      {/* Unified Bottom Composer with Icon-Only Buttons & In-Composer Model Selector */}
      <section
        data-studio-agent-composer="true"
        aria-label={formatFluentAttribute(l10n, 'studio-agent-input', 'aria-label')}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="relative shrink-0 border-t border-border-subtle bg-surface-panel p-2.5"
      >
        {mentionMenuOpen && (
          <AssetMentionPopover
            candidates={mentionCandidates}
            categorySummary={mentionCategorySummary}
            selectedCategory={effectiveMentionCategory}
            activeIndex={boundedMentionIndex}
            onSelectCategory={(nextCategory) => {
              setSelectedMentionCategory(nextCategory);
              setMentionActiveIndex(0);
            }}
            onHoverIndex={setMentionActiveIndex}
            onSelect={handleSelectMention}
          />
        )}

        {draggingFiles && (
          <div className="mb-1.5 rounded-md border border-dashed border-accent-primary/60 bg-surface-canvas px-2 py-1 text-center text-[11px] text-accent-primary">
            {formatFluentMessage(l10n, 'studio-agent-drop-hint')}
          </div>
        )}

        {localUploadNotice !== null && (
          <div
            role="alert"
            className="mb-1.5 flex items-center justify-between gap-2 rounded-md border border-status-warning/40 bg-status-warning/10 px-2 py-1 text-[11px] text-status-warning"
          >
            <span>{localUploadNotice}</span>
            <button
              type="button"
              className="shrink-0 cursor-pointer"
              aria-label={formatFluentMessage(l10n, 'common-action-close')}
              onClick={() => setLocalUploadNotice(null)}
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        )}

        <div
          className={cn(
            'rounded-xl border border-border-strong bg-surface-canvas p-2 shadow-xs transition-colors focus-within:border-accent-primary/60 focus-within:ring-1 focus-within:ring-accent-primary/25',
            draggingFiles && 'border-accent-primary bg-accent-primary/10',
          )}
        >
          <Textarea
            ref={textareaRef}
            rows={3}
            data-studio-agent-input="true"
            value={composerText}
            placeholder={formatFluentAttribute(l10n, 'studio-agent-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'studio-agent-input', 'aria-label')}
            onChange={(event) => {
              const nextValue = event.target.value;
              const nextCaret = event.target.selectionStart ?? nextValue.length;
              setComposerText(nextValue);
              setCaretOffset(nextCaret);
              setDismissedAtOffset(null);
            }}
            onSelect={(event) => {
              setCaretOffset(event.currentTarget.selectionStart ?? composerText.length);
            }}
            onKeyUp={(event) => {
              setCaretOffset(event.currentTarget.selectionStart ?? composerText.length);
            }}
            onClick={(event) => {
              setCaretOffset(event.currentTarget.selectionStart ?? composerText.length);
            }}
            onKeyDown={handleComposerKeyDown}
            onPaste={handleComposerPaste}
            className="min-h-[60px] w-full resize-none border-0 bg-transparent px-1 py-0.5 text-xs leading-relaxed shadow-none focus-visible:ring-0"
          />

          <div className="mt-1.5 flex items-center justify-between gap-2 pt-1">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <div className="flex shrink-0 items-center gap-0.5">
                <Button
                  type="button"
                  variant={mentionMenuOpen ? 'secondary' : 'ghost'}
                  size="icon"
                  className="h-7 w-7 shrink-0 rounded-md text-fg-secondary hover:text-fg-primary"
                  data-studio-mention-btn="true"
                  aria-label={formatFluentAttribute(l10n, 'studio-agent-mention-btn', 'aria-label')}
                  title={formatFluentAttribute(l10n, 'studio-agent-mention-btn', 'title')}
                  onClick={handleToggleMentionTrigger}
                >
                  <AtSign className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>

                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  data-studio-upload-media-input="true"
                  accept={ACCEPTED_MEDIA_FILE_ATTR}
                  className="hidden"
                  onChange={handleFileInputChange}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={isUploadingMedia}
                  className="h-7 w-7 shrink-0 rounded-md text-fg-secondary hover:text-fg-primary"
                  data-studio-upload-media-btn="true"
                  aria-label={
                    uploadingLabel ??
                    formatFluentAttribute(l10n, 'studio-agent-upload-media-btn', 'aria-label')
                  }
                  title={
                    uploadingLabel ??
                    formatFluentAttribute(l10n, 'studio-agent-upload-media-btn', 'title')
                  }
                  onClick={() => fileInputRef.current?.click()}
                >
                  {isUploadingMedia ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </Button>
                {uploadProgress !== null && (
                  <span
                    role="status"
                    aria-live="polite"
                    data-studio-upload-progress={`${uploadProgress.completed}/${uploadProgress.total}`}
                    className="ml-0.5 min-w-0 max-w-[120px] truncate rounded-full bg-accent-primary/10 px-2 py-0.5 text-[10px] font-medium text-accent-primary ring-1 ring-inset ring-accent-primary/25"
                  >
                    {uploadingLabel}
                  </span>
                )}
              </div>

              {hasModelSelect && snapshot.modelCatalog !== undefined && (
                <>
                  <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-subtle" />

                  <Select
                    value={modelValue}
                    onValueChange={(val) => {
                      const splitIdx = val.indexOf(MODEL_VALUE_DELIMITER);
                      if (splitIdx <= 0) {
                        return;
                      }
                      const provider = val.slice(0, splitIdx);
                      const model = val.slice(splitIdx + MODEL_VALUE_DELIMITER.length);
                      if (provider.length > 0 && model.length > 0) {
                        void controller.selectModel({ provider, model });
                      }
                    }}
                  >
                    <SelectTrigger
                      data-studio-agent-model-select="true"
                      title={activeModelLabel}
                      aria-label={formatFluentMessage(l10n, 'studio-agent-model-select-aria')}
                      className="h-7 w-auto max-w-[176px] min-w-0 gap-1 rounded-md border-transparent bg-surface-panel px-2 py-0.5 text-[11px] text-fg-secondary shadow-none hover:bg-surface-elevated hover:text-fg-primary"
                    >
                      <SelectValue
                        placeholder={formatFluentMessage(l10n, 'studio-agent-model-default')}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {snapshot.modelCatalog.groups.map((group) => (
                        <SelectGroup key={group.id}>
                          <SelectLabel>{group.name}</SelectLabel>
                          {group.models.map((model) => (
                            <SelectItem
                              key={`${group.id}${MODEL_VALUE_DELIMITER}${model.id}`}
                              value={`${group.id}${MODEL_VALUE_DELIMITER}${model.id}`}
                            >
                              {model.name}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      ))}
                    </SelectContent>
                  </Select>
                </>
              )}
            </div>

            <div className="shrink-0">
              {snapshot.isStreaming ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="icon"
                  className="h-7 w-7 shrink-0 rounded-lg"
                  data-studio-agent-cancel="true"
                  aria-label={formatFluentAttribute(l10n, 'studio-agent-cancel-btn', 'aria-label')}
                  title={formatFluentAttribute(l10n, 'studio-agent-cancel-btn', 'title')}
                  onClick={() => {
                    void controller.cancelTurn();
                  }}
                >
                  <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="default"
                  size="icon"
                  disabled={composerText.trim().length === 0 || isBusy}
                  className="h-7 w-7 shrink-0 rounded-lg"
                  data-studio-agent-send="true"
                  aria-label={formatFluentAttribute(l10n, 'studio-agent-send-btn', 'aria-label')}
                  title={formatFluentAttribute(l10n, 'studio-agent-send-btn', 'title')}
                  onClick={() => {
                    void handleSendText(composerText);
                  }}
                >
                  {isBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </Button>
              )}
            </div>
          </div>
        </div>
      </section>
    </aside>
  );
}
