import { useLocalization } from '@fluent/react';
import {
  CAS_SHA256_PATTERN,
  type CasSha256,
  detectActiveStudioAtQuery,
  formatLayerMention,
  type LayerId,
  type MediaAssetSummary,
  type PromptLayerDef,
  parseCasSha256,
  parseLayerId,
  type SessionId,
  SLUG_ID_PATTERN,
} from '@virtualism/shared';
import {
  AlertCircle,
  AtSign,
  CheckCircle2,
  Eye,
  FileAudio,
  ImagePlus,
  Layers,
  LayoutPanelTop,
  Loader2,
  Plus,
  SendHorizontal,
  Sparkles,
  Square,
  Wrench,
  X,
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
  Textarea,
} from '../../../shared/ui.ts';
import type {
  StudioAgentStore,
  StudioAgentTurn,
  StudioToolCallView,
} from '../model/studio-agent-store.ts';
import {
  type AssetMentionCandidate,
  AssetMentionPopover,
  buildAssetMentionCandidates,
} from './asset-mention-popover.tsx';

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

// Tokenizes user messages into plain text runs, `@layer:<id>`, and `@cas:<64-hex>` / `cas://sha256/<64-hex>`.
const USER_MENTION_TOKEN_PATTERN =
  /(@layer:[#$%&+\-./0-9=@A-Z\\^_a-z|~]+|(?:@cas:|cas:\/\/sha256\/)[0-9a-f]{64})/gi;

type UserTextSegment =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'layer'; readonly layerId: LayerId; readonly raw: string }
  | { readonly kind: 'cas'; readonly sha256: CasSha256; readonly raw: string };

function tokenizeUserPromptMentions(text: string): readonly UserTextSegment[] {
  const segments: UserTextSegment[] = [];
  let cursor = 0;

  for (const match of text.matchAll(USER_MENTION_TOKEN_PATTERN)) {
    const raw = match[0];
    const start = match.index ?? 0;
    if (start > cursor) {
      segments.push({ kind: 'text', text: text.slice(cursor, start) });
    }

    if (raw.startsWith('@layer:')) {
      const rawId = raw.slice('@layer:'.length);
      const cleanedId = rawId.replace(/\.+$/, '');
      const trailingDots = rawId.slice(cleanedId.length);
      if (SLUG_ID_PATTERN.test(cleanedId)) {
        segments.push({
          kind: 'layer',
          layerId: parseLayerId(cleanedId),
          raw: `@layer:${cleanedId}`,
        });
        if (trailingDots.length > 0) {
          segments.push({ kind: 'text', text: trailingDots });
        }
      } else {
        segments.push({ kind: 'text', text: raw });
      }
    } else {
      const hashPart = raw.startsWith('@cas:')
        ? raw.slice('@cas:'.length)
        : raw.slice('cas://sha256/'.length);
      const lower = hashPart.toLowerCase();
      if (CAS_SHA256_PATTERN.test(lower)) {
        segments.push({
          kind: 'cas',
          sha256: parseCasSha256(lower),
          raw,
        });
      } else {
        segments.push({ kind: 'text', text: raw });
      }
    }

    cursor = start + raw.length;
  }

  if (cursor < text.length) {
    segments.push({ kind: 'text', text: text.slice(cursor) });
  }
  return segments;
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

function resolveToolLabelMessageId(toolName: string): string | undefined {
  switch (toolName) {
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
    default:
      return undefined;
  }
}

export interface StudioAgentPaneProps {
  readonly controller: StudioAgentStore;
  readonly catalog: readonly PromptLayerDef[];
  readonly onFocusLayer: (layerId: LayerId) => void;
  readonly onPreviewFrontend: (layerId: LayerId) => void;
  readonly onClose: () => void;
}

export function StudioAgentPane({
  controller,
  catalog,
  onFocusLayer,
  onPreviewFrontend,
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
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [localUploadNotice, setLocalUploadNotice] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const layerById = useMemo(() => {
    const map = new Map<LayerId, PromptLayerDef>();
    for (const layer of catalog) {
      map.set(layer.id, layer);
    }
    return map;
  }, [catalog]);

  const mediaBySha = useMemo(() => {
    const map = new Map<CasSha256, MediaAssetSummary>();
    for (const asset of snapshot.mediaAssets) {
      map.set(asset.sha256, asset);
    }
    return map;
  }, [snapshot.mediaAssets]);

  const activeAtQuery = useMemo(
    () => detectActiveStudioAtQuery(composerText, caretOffset),
    [composerText, caretOffset],
  );

  const mentionMenuOpen =
    activeAtQuery !== undefined && activeAtQuery.startOffset !== dismissedAtOffset;

  const mentionCandidates = useMemo(
    () =>
      mentionMenuOpen && activeAtQuery !== undefined
        ? buildAssetMentionCandidates(catalog, snapshot.mediaAssets, activeAtQuery.query)
        : [],
    [mentionMenuOpen, activeAtQuery, catalog, snapshot.mediaAssets],
  );

  const boundedMentionIndex =
    mentionCandidates.length > 0 ? Math.min(mentionActiveIndex, mentionCandidates.length - 1) : 0;

  useEffect(() => {
    setMentionActiveIndex(0);
  }, [activeAtQuery?.query, activeAtQuery?.startOffset]);

  // Keep conversation scrolled to the newest turn updates when turns or streaming content grow.
  const scrollTrigger = `${snapshot.turns.length}:${snapshot.revision}`;
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (el !== null && typeof el.scrollHeight === 'number') {
      el.scrollTop = el.scrollHeight;
    }
  }, [scrollTrigger]);

  const activeProject =
    snapshot.workspaceFocus.activeProjectId !== undefined
      ? layerById.get(snapshot.workspaceFocus.activeProjectId)
      : undefined;
  const focusedLayer =
    snapshot.workspaceFocus.focusedLayerId !== undefined
      ? layerById.get(snapshot.workspaceFocus.focusedLayerId)
      : undefined;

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
      const mentionsToInsert: string[] = [];
      for (const file of files) {
        if (!isSupportedMediaFile(file)) {
          setLocalUploadNotice(formatFluentMessage(l10n, 'studio-agent-unsupported-file'));
          continue;
        }
        const bytesBase64 = await encodeFileToBase64(file);
        const res = await controller.uploadMediaFile({
          fileName: file.name || 'media',
          ...(file.type.length > 0 ? { mimeType: file.type } : {}),
          bytesBase64,
        });
        if (res.ok) {
          mentionsToInsert.push(res.mention);
        }
      }

      if (mentionsToInsert.length > 0) {
        const tokenBlock = `${mentionsToInsert.join(' ')} `;
        setComposerText((prev) => {
          const needsSpace = prev.length > 0 && !/\s$/.test(prev);
          const next = `${prev}${needsSpace ? ' ' : ''}${tokenBlock}`;
          setCaretOffset(next.length);
          return next;
        });
        requestAnimationFrame(() => {
          textareaRef.current?.focus();
        });
      }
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
      if (trimmed.length === 0) {
        return;
      }
      setLocalUploadNotice(null);
      const res = await controller.sendPrompt(trimmed);
      if (res.ok) {
        setComposerText('');
        setCaretOffset(0);
        setDismissedAtOffset(null);
      }
    },
    [controller],
  );

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (mentionMenuOpen) {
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
      if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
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

  const starterTargetMention =
    activeProject !== undefined
      ? formatLayerMention(activeProject.id)
      : focusedLayer !== undefined
        ? formatLayerMention(focusedLayer.id)
        : undefined;

  const starterPrompts = useMemo(
    () => [
      {
        id: 'design-stage',
        label: formatFluentMessage(l10n, 'studio-agent-starter-stage-label'),
        prompt:
          starterTargetMention !== undefined
            ? formatFluentMessage(l10n, 'studio-agent-starter-stage-prompt', {
                target: starterTargetMention,
              })
            : formatFluentMessage(l10n, 'studio-agent-starter-stage-prompt-generic'),
      },
      {
        id: 'expand-project',
        label: formatFluentMessage(l10n, 'studio-agent-starter-expand-label'),
        prompt:
          starterTargetMention !== undefined
            ? formatFluentMessage(l10n, 'studio-agent-starter-expand-prompt', {
                target: starterTargetMention,
              })
            : formatFluentMessage(l10n, 'studio-agent-starter-expand-prompt-generic'),
      },
      {
        id: 'sandbox-mechanic',
        label: formatFluentMessage(l10n, 'studio-agent-starter-mechanic-label'),
        prompt:
          starterTargetMention !== undefined
            ? formatFluentMessage(l10n, 'studio-agent-starter-mechanic-prompt', {
                target: starterTargetMention,
              })
            : formatFluentMessage(l10n, 'studio-agent-starter-mechanic-prompt-generic'),
      },
    ],
    [l10n, starterTargetMention],
  );

  const renderUserPromptBubble = (turn: Readonly<StudioAgentTurn>) => {
    if (turn.userText === undefined || turn.userText.trim().length === 0) {
      return null;
    }
    const segments = tokenizeUserPromptMentions(turn.userText);
    return (
      <div className="flex justify-end" data-studio-turn-user={turn.turn}>
        <div className="max-w-[90%] rounded-2xl rounded-tr-sm bg-bubble-user px-3 py-2 text-xs leading-relaxed text-bubble-user-fg shadow-xs">
          <div className="whitespace-pre-wrap break-words">
            {segments.map((segment, index) => {
              const key = `${turn.turn}-${index}`;
              if (segment.kind === 'text') {
                return <span key={key}>{segment.text}</span>;
              }
              if (segment.kind === 'layer') {
                const layer = layerById.get(segment.layerId);
                return (
                  <button
                    key={key}
                    type="button"
                    data-studio-user-mention-layer={segment.layerId}
                    aria-label={formatFluentMessage(l10n, 'studio-agent-user-mention-layer-aria', {
                      id: segment.layerId,
                    })}
                    onClick={() => onFocusLayer(segment.layerId)}
                    className="mx-0.5 inline-flex items-center gap-1 rounded border border-border-strong/40 bg-surface-panel/80 px-1.5 py-0.5 align-baseline text-[11px] font-medium text-fg-primary transition-colors hover:bg-surface-elevated cursor-pointer"
                  >
                    <Layers className="h-3 w-3 shrink-0 text-accent-primary" aria-hidden="true" />
                    <span>{layer?.title ?? segment.layerId}</span>
                  </button>
                );
              }
              const media = mediaBySha.get(segment.sha256);
              const isImage = media?.mimeType.startsWith('image/') ?? false;
              return (
                <span
                  key={key}
                  data-studio-user-mention-cas={segment.sha256}
                  className="mx-0.5 inline-flex items-center gap-1 rounded border border-border-strong/40 bg-surface-panel/80 px-1.5 py-0.5 align-middle text-[11px] font-medium text-fg-primary"
                >
                  {isImage && media !== undefined ? (
                    <img
                      src={resolveCasAssetUrl(media.uri)}
                      alt={media.label}
                      className="h-4 w-4 shrink-0 rounded-xs object-cover"
                    />
                  ) : (
                    <FileAudio
                      className="h-3 w-3 shrink-0 text-accent-primary"
                      aria-hidden="true"
                    />
                  )}
                  <span className="max-w-[120px] truncate">
                    {media?.label ?? segment.sha256.slice(0, 10)}
                  </span>
                </span>
              );
            })}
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

    return (
      <div
        key={call.callId}
        data-studio-tool-card={call.name}
        data-studio-tool-status={call.status}
        className="rounded-xl border border-border-subtle bg-surface-canvas p-2.5 text-xs shadow-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {call.name === 'studio_design_frontend' ? (
              <LayoutPanelTop
                className="h-3.5 w-3.5 shrink-0 text-accent-primary"
                aria-hidden="true"
              />
            ) : (
              <Wrench className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
            )}
            <span className="truncate font-medium text-fg-primary">{toolLabel}</span>
          </div>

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

        {call.deletedLayerIds.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px] text-fg-muted">
            <Badge variant="muted" className="px-1.5 py-0 text-[10px]">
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
              <Badge variant="muted" className="max-w-[150px] truncate px-1.5 py-0 text-[10px]">
                {resolvedLayer?.title ?? primaryLayerId}
              </Badge>
              {call.name === 'studio_design_frontend' &&
                (call.designedFrontendMode === 'stage' || call.designedFrontendMode === 'hud') && (
                  <Badge variant="accent" className="shrink-0 px-1.5 py-0 text-[10px]">
                    {formatFluentMessage(
                      l10n,
                      call.designedFrontendMode === 'stage'
                        ? 'studio-agent-tool-mode-stage'
                        : 'studio-agent-tool-mode-hud',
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

  return (
    <aside
      data-studio-agent-pane="true"
      className="flex h-full min-h-0 w-[360px] shrink-0 flex-col border-l border-border-subtle bg-surface-panel xl:w-[400px]"
    >
      {/* Top Bar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-1.5 border-b border-border-subtle px-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <Sparkles className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
          <h2 className="truncate text-xs font-semibold text-fg-primary">
            {formatFluentMessage(l10n, 'studio-agent-title')}
          </h2>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            disabled={snapshot.creatingSession}
            data-studio-agent-new-session="true"
            aria-label={formatFluentAttribute(l10n, 'studio-agent-new-session', 'aria-label')}
            title={formatFluentAttribute(l10n, 'studio-agent-new-session', 'title')}
            onClick={() => {
              void controller.createNewSession();
            }}
          >
            {snapshot.creatingSession ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>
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
        </div>
      </div>

      {/* Session / Model Selector & Active Workspace Focus Chip */}
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-border-subtle bg-surface-canvas/50 px-3 py-2">
        {(snapshot.sessions.length > 0 || hasModelOptions) && (
          <div className="flex items-center gap-1.5">
            {snapshot.sessions.length > 0 && (
              <div className="min-w-0 flex-1">
                <Select
                  value={snapshot.activeSessionId ?? ''}
                  onValueChange={(val) => {
                    if (val.length > 0) {
                      controller.selectSession(val as SessionId);
                    }
                  }}
                >
                  <SelectTrigger
                    data-studio-agent-session-select="true"
                    aria-label={formatFluentMessage(l10n, 'studio-agent-session-select-aria')}
                    className="h-7 px-2 text-[11px]"
                  >
                    <SelectValue
                      placeholder={formatFluentMessage(l10n, 'studio-agent-session-untitled')}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {snapshot.sessions.map((item) => {
                      const rawTitle = item.projections?.values?.['title'];
                      const label =
                        typeof rawTitle === 'string' && rawTitle.trim().length > 0
                          ? rawTitle
                          : `${formatFluentMessage(l10n, 'studio-agent-session-untitled')} (${String(item.sessionId).slice(-6)})`;
                      return (
                        <SelectItem key={item.sessionId} value={item.sessionId}>
                          {label}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
            )}

            {hasModelOptions && snapshot.modelCatalog !== undefined && (
              <div className="min-w-0 flex-1">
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
                    aria-label={formatFluentMessage(l10n, 'studio-agent-model-select-aria')}
                    className="h-7 px-2 text-[11px]"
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
              </div>
            )}
          </div>
        )}

        <div
          data-studio-agent-focus-chip="true"
          className="flex flex-wrap items-center gap-1 text-[11px] text-fg-secondary"
        >
          {activeProject !== undefined ? (
            <Badge variant="muted" className="max-w-full truncate px-1.5 py-0 text-[10px]">
              {formatFluentMessage(l10n, 'studio-agent-context-project', {
                title: activeProject.title || activeProject.id,
              })}
            </Badge>
          ) : (
            <Badge variant="muted" className="px-1.5 py-0 text-[10px]">
              {formatFluentMessage(l10n, 'studio-agent-context-none')}
            </Badge>
          )}
          {focusedLayer !== undefined && focusedLayer.id !== activeProject?.id && (
            <Badge variant="accent" className="max-w-full truncate px-1.5 py-0 text-[10px]">
              {formatFluentMessage(l10n, 'studio-agent-context-focused', {
                title: focusedLayer.title || focusedLayer.id,
              })}
            </Badge>
          )}
        </div>
      </div>

      {/* Conversation Body */}
      <div ref={scrollContainerRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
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

        {snapshot.turns.length === 0 ? (
          <div
            data-studio-agent-empty="true"
            className="space-y-3 rounded-xl border border-border-subtle bg-surface-canvas p-3.5"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
                <Sparkles className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'studio-agent-empty-title')}</span>
              </div>
              <p className="text-xs leading-relaxed text-fg-secondary">
                {formatFluentMessage(l10n, 'studio-agent-empty-desc')}
              </p>
            </div>

            <div className="space-y-1.5">
              {starterPrompts.map((starter) => (
                <button
                  key={starter.id}
                  type="button"
                  data-studio-starter-prompt={starter.id}
                  disabled={snapshot.creatingSession || snapshot.isStreaming}
                  onClick={() => {
                    void handleSendText(starter.prompt);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-panel px-2.5 py-2 text-left text-xs text-fg-primary transition-colors hover:border-accent-primary/50 hover:bg-surface-elevated disabled:opacity-50 cursor-pointer"
                >
                  <span className="leading-snug">{starter.label}</span>
                  <SendHorizontal
                    className="h-3.5 w-3.5 shrink-0 text-fg-muted"
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
          </div>
        ) : (
          snapshot.turns.map((turn) => (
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
                <div className="space-y-1.5">{turn.toolCalls.map(renderToolCallCard)}</div>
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
            </div>
          ))
        )}
      </div>

      {/* Bottom Composer with @ Mention Popover & Media Upload / Drag-Drop / Paste */}
      <section
        data-studio-agent-composer="true"
        aria-label={formatFluentAttribute(l10n, 'studio-agent-input', 'aria-label')}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          'relative shrink-0 border-t border-border-subtle bg-surface-panel p-2.5 transition-colors',
          draggingFiles && 'bg-accent-primary/10 ring-2 ring-inset ring-accent-primary/60',
        )}
      >
        {mentionMenuOpen && (
          <AssetMentionPopover
            candidates={mentionCandidates}
            activeIndex={boundedMentionIndex}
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
          className="min-h-[68px] resize-none bg-surface-canvas text-xs leading-relaxed"
        />

        <div className="mt-2 flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant={mentionMenuOpen ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 gap-1 px-2 text-[11px]"
              data-studio-mention-btn="true"
              aria-label={formatFluentAttribute(l10n, 'studio-agent-mention-btn', 'aria-label')}
              title={formatFluentAttribute(l10n, 'studio-agent-mention-btn', 'title')}
              onClick={handleToggleMentionTrigger}
            >
              <AtSign className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'studio-agent-mention-btn')}</span>
            </Button>

            <input
              ref={fileInputRef}
              type="file"
              data-studio-upload-media-input="true"
              accept={ACCEPTED_MEDIA_FILE_ATTR}
              className="hidden"
              onChange={handleFileInputChange}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={snapshot.uploadingMedia}
              className="h-7 gap-1 px-2 text-[11px]"
              data-studio-upload-media-btn="true"
              aria-label={formatFluentAttribute(
                l10n,
                'studio-agent-upload-media-btn',
                'aria-label',
              )}
              title={formatFluentAttribute(l10n, 'studio-agent-upload-media-btn', 'title')}
              onClick={() => fileInputRef.current?.click()}
            >
              {snapshot.uploadingMedia ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {snapshot.uploadingMedia
                  ? formatFluentMessage(l10n, 'studio-agent-uploading-media')
                  : formatFluentMessage(l10n, 'studio-agent-upload-media-btn')}
              </span>
            </Button>
          </div>

          {snapshot.isStreaming ? (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="h-7 gap-1 px-2.5 text-[11px]"
              data-studio-agent-cancel="true"
              onClick={() => {
                void controller.cancelTurn();
              }}
            >
              <Square className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'studio-agent-cancel-btn')}</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={composerText.trim().length === 0 || snapshot.creatingSession}
              className="h-7 gap-1 px-2.5 text-[11px]"
              data-studio-agent-send="true"
              onClick={() => {
                void handleSendText(composerText);
              }}
            >
              <SendHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'studio-agent-send-btn')}</span>
            </Button>
          )}
        </div>
      </section>
    </aside>
  );
}
