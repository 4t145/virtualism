import { useLocalization } from '@fluent/react';
import {
  type AssetUri,
  assertNever,
  BUILTIN_CAPABILITY_IDS,
  type CharacterDef,
  characterDefSchema,
  type FoldedLayerComposition,
  hasStageNarrativeBridge,
  type JsonObject,
  type LayerId,
  mergeWorldState,
  readCastCapability,
  readImageGenCapability,
  readOpeningsCapability,
  type SandboxUiLayoutMode,
  type SandboxUiSurfaceDef,
} from '@virtualism/shared';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Eye,
  Maximize2,
  MessageSquareText,
  Monitor,
  Pencil,
  RefreshCw,
  RotateCcw,
  SendHorizontal,
  Smartphone,
  StretchHorizontal,
  Terminal,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type SandboxGenerateImageInput,
  type SandboxNarrativeTurnView,
  SandboxUiFrame,
} from '../../../entities/sandbox-hud.ts';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import type { StoryLocalActionInput } from '../../../shared/story-ui.ts';
import {
  Badge,
  Button,
  cn,
  Input,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TavernJsonTree,
  useOptionalTavernShell,
} from '../../../shared/ui.ts';

export type SandboxPreviewViewportPreset = 'fluid' | 'desktop' | 'mobile';

export interface SandboxPreviewWorkbenchProps {
  readonly surface: SandboxUiSurfaceDef;
  readonly folded: FoldedLayerComposition;
  /** Optional active project ID linked onto generated preview CAS media assets. */
  readonly projectId?: LayerId;
  readonly worldTitle?: string;
  /** True when rendered inside the spacious full-window FrontendPreviewDialog. */
  readonly fullModal?: boolean;
  /** Optional callback to pop open the full-window FrontendPreviewDialog with this surface. */
  readonly onExpandFullPreview?: (surface: SandboxUiSurfaceDef) => void;
  /** Optional callback in Merged Overview to jump directly to editing the HTML code. */
  readonly onEditHtml?: () => void;
  readonly className?: string;
}

type PreviewInspectorTab = 'simulator' | 'source';

interface PreviewActionLogEntry {
  readonly id: number;
  readonly kind: 'local-action' | 'prompt' | 'simulated-turn';
  readonly label: string;
  readonly detail?: string;
}

const MAX_ACTION_LOG_ENTRIES = 12;
const COPY_FEEDBACK_MS = 1800;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPreviewInspectorTab(value: string): value is PreviewInspectorTab {
  return value === 'simulator' || value === 'source';
}

function extractPreviewActors(
  capabilities: FoldedLayerComposition['capabilities'],
): Readonly<Record<string, CharacterDef>> {
  const result: Record<string, CharacterDef> = {};

  // First honor any full CharacterDef entries stored directly inside capabilities['cast'].actors.
  const rawCast = capabilities[BUILTIN_CAPABILITY_IDS.cast];
  if (isPlainRecord(rawCast) && isPlainRecord(rawCast['actors'])) {
    for (const rawActor of Object.values(rawCast['actors'])) {
      const parsed = characterDefSchema.safeParse(rawActor);
      if (parsed.success) {
        result[parsed.data.id] = parsed.data;
      }
    }
  }

  // Fill in standard Studio CastActorProfile entries (which omit version/persona) via characterDefSchema.
  const cast = readCastCapability(capabilities);
  for (const actor of Object.values(cast.actors)) {
    if (Object.hasOwn(result, actor.id)) {
      continue;
    }
    const candidate = {
      id: actor.id,
      version: '1.0.0',
      name: actor.name,
      ...(actor.aliases !== undefined && actor.aliases.length > 0
        ? { aliases: actor.aliases }
        : {}),
      persona: { coreIdentity: actor.name },
      presentation: actor.presentation,
    };
    const parsed = characterDefSchema.safeParse(candidate);
    if (parsed.success) {
      result[parsed.data.id] = parsed.data;
    }
  }

  return result;
}

function buildInitialPreviewTurns(
  capabilities: FoldedLayerComposition['capabilities'],
): readonly SandboxNarrativeTurnView[] {
  const openings = readOpeningsCapability(capabilities);
  const firstOpening = openings[0];
  if (firstOpening === undefined) {
    return [];
  }
  return [
    {
      turn: 0,
      status: 'completed',
      openingTitle: firstOpening.title,
      segments: firstOpening.segments,
    },
  ];
}

function resolveViewportWidthClass(preset: SandboxPreviewViewportPreset): string {
  switch (preset) {
    case 'desktop':
      return 'mx-auto w-full max-w-[1024px]';
    case 'mobile':
      return 'mx-auto w-full max-w-[400px]';
    case 'fluid':
      return 'w-full';
    default:
      return assertNever(preset);
  }
}

function resolvePreviewModeTitleKey(mode: SandboxUiLayoutMode): string {
  switch (mode) {
    case 'stage':
      return 'lanes-sandbox-ui-mode-stage-title';
    case 'sidebar':
      return 'lanes-sandbox-ui-mode-sidebar-title';
    case 'hud':
      return 'lanes-sandbox-ui-mode-hud-title';
    default:
      return assertNever(mode);
  }
}

/**
 * Reusable interactive Tier-1 Custom HTML Preview Harness shared by `AdvancedSandboxEditor`,
 * `FoldedPrimitivesView`, `BaseLayerReadonlyView`, and `FrontendPreviewDialog`.
 *
 * Mounts `<SandboxUiFrame>` with live state simulation, reload remounting, viewport presets,
 * simulated narrative turn injection, world state inspection, and copyable HTML source viewing.
 */
export function SandboxPreviewWorkbench({
  surface,
  folded,
  projectId,
  worldTitle,
  fullModal = false,
  onExpandFullPreview,
  onEditHtml,
  className,
}: SandboxPreviewWorkbenchProps) {
  const { l10n } = useLocalization();
  const shell = useOptionalTavernShell();
  const rpc = shell?.rpc;
  const [reloadNonce, setReloadNonce] = useState(0);
  const [viewportPreset, setViewportPreset] = useState<SandboxPreviewViewportPreset>('fluid');
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<PreviewInspectorTab>('simulator');
  const [simulatedNarrationInput, setSimulatedNarrationInput] = useState('');
  const [hostChatInput, setHostChatInput] = useState('');
  const [copiedSource, setCopiedSource] = useState(false);

  const actionSeqRef = useRef(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const initialPreviewTurns = useMemo(
    () => buildInitialPreviewTurns(folded.capabilities),
    [folded.capabilities],
  );
  const previewActors = useMemo(
    () => extractPreviewActors(folded.capabilities),
    [folded.capabilities],
  );
  const foldedLayerKey = useMemo(() => folded.layerOrder.join(','), [folded.layerOrder]);

  const [previewWorldState, setPreviewWorldState] = useState<JsonObject>(folded.initialWorldState);
  const [previewTurns, setPreviewTurns] =
    useState<readonly SandboxNarrativeTurnView[]>(initialPreviewTurns);
  const [actionLog, setActionLog] = useState<readonly PreviewActionLogEntry[]>([]);

  useEffect(() => {
    setPreviewWorldState(folded.initialWorldState);
    setActionLog([]);
  }, [foldedLayerKey, folded.initialWorldState]);

  useEffect(() => {
    setPreviewTurns(initialPreviewTurns);
  }, [foldedLayerKey, initialPreviewTurns]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const appendLogEntry = useCallback(
    (kind: PreviewActionLogEntry['kind'], label: string, detail?: string): void => {
      actionSeqRef.current += 1;
      const entry: PreviewActionLogEntry = {
        id: actionSeqRef.current,
        kind,
        label,
        ...(detail !== undefined && detail.length > 0 ? { detail } : {}),
      };
      setActionLog((prev) => [entry, ...prev].slice(0, MAX_ACTION_LOG_ENTRIES));
    },
    [],
  );

  const handleReloadPreview = useCallback((): void => {
    setReloadNonce((prev) => prev + 1);
  }, []);

  const handleResetPreviewState = useCallback((): void => {
    setPreviewWorldState(folded.initialWorldState);
    setPreviewTurns(initialPreviewTurns);
    setActionLog([]);
  }, [folded.initialWorldState, initialPreviewTurns]);

  const handlePreviewLocalAction = useCallback(
    (input: Readonly<StoryLocalActionInput>): void => {
      if (input.stateMerge !== undefined) {
        const patch = input.stateMerge;
        setPreviewWorldState(
          (prev) => mergeWorldState(prev, patch, folded.stateContract).nextState,
        );
      }
      appendLogEntry(
        'local-action',
        formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-log-local-action', {
          actionId: input.actionId,
        }),
        input.summaryForNextTurn,
      );
    },
    [folded.stateContract, appendLogEntry, l10n],
  );

  const handlePreviewSendPrompt = useCallback(
    (promptText: string): void => {
      const trimmedPrompt = promptText.trim();
      if (trimmedPrompt.length === 0) {
        return;
      }
      setPreviewTurns((prev) => {
        const nextTurn = prev.reduce((max, item) => Math.max(max, item.turn), 0) + 1;
        return [
          ...prev,
          {
            turn: nextTurn,
            status: 'completed',
            userText: trimmedPrompt,
            segments: [
              {
                kind: 'narration',
                id: `preview-turn-${nextTurn}`,
                markdown: formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-echo-narration', {
                  prompt: trimmedPrompt,
                }),
                closed: true,
              },
            ],
          },
        ];
      });
      appendLogEntry(
        'prompt',
        formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-log-prompt', {
          prompt: trimmedPrompt,
        }),
      );
    },
    [l10n, appendLogEntry],
  );

  const handlePreviewCancelTurn = useCallback((): void => {
    appendLogEntry(
      'local-action',
      formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-log-cancel'),
    );
  }, [l10n, appendLogEntry]);

  const handlePreviewRegenerateTurn = useCallback(
    (turn: number): void => {
      appendLogEntry(
        'simulated-turn',
        formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-log-regenerate', { turn }),
      );
    },
    [l10n, appendLogEntry],
  );

  const previewImageGenCap = useMemo(
    () => readImageGenCapability(folded.capabilities),
    [folded.capabilities],
  );

  const handlePreviewGenerateImage = useCallback(
    async (input: Readonly<SandboxGenerateImageInput>): Promise<{ readonly uri: AssetUri }> => {
      if (rpc === undefined) {
        throw new Error('RPC client unavailable in standalone preview');
      }
      const mergedPrompt =
        previewImageGenCap.stylePrompt !== undefined && previewImageGenCap.stylePrompt.length > 0
          ? `${previewImageGenCap.stylePrompt}\n\n${input.prompt}`
          : input.prompt;
      const aspectRatio = input.aspectRatio ?? previewImageGenCap.defaultAspectRatio;
      const res = await rpc.call('imageGen/generate', {
        prompt: mergedPrompt,
        ...(input.negativePrompt !== undefined ? { negativePrompt: input.negativePrompt } : {}),
        ...(aspectRatio !== undefined ? { aspectRatio } : {}),
        ...(input.referenceAssets !== undefined
          ? { referenceAssets: [...input.referenceAssets] }
          : {}),
        ...(previewImageGenCap.routeId !== undefined
          ? { routeId: previewImageGenCap.routeId }
          : {}),
        ...(input.label !== undefined ? { label: input.label } : {}),
        ...(projectId !== undefined ? { projectId } : {}),
        tags: ['sandbox-preview'],
      });
      if (!res.ok) {
        throw new Error(res.error.message || res.error.code);
      }
      return { uri: res.value.asset.uri };
    },
    [
      rpc,
      projectId,
      previewImageGenCap.stylePrompt,
      previewImageGenCap.defaultAspectRatio,
      previewImageGenCap.routeId,
    ],
  );

  const handleHostChatSubmit = useCallback((): void => {
    const trimmed = hostChatInput.trim();
    if (trimmed.length === 0) {
      return;
    }
    handlePreviewSendPrompt(trimmed);
    setHostChatInput('');
  }, [hostChatInput, handlePreviewSendPrompt]);

  const previewMode: SandboxUiLayoutMode = surface.mode ?? 'hud';
  const stageHasNarrativeBridge = hasStageNarrativeBridge(surface.html);
  const isIncompleteStage = previewMode === 'stage' && !stageHasNarrativeBridge;
  const previewCurrentTurn = useMemo(
    () => previewTurns.reduce((max, item) => Math.max(max, item.turn), 0),
    [previewTurns],
  );

  const handleSimulateNarrativeTurn = useCallback((): void => {
    const trimmed = simulatedNarrationInput.trim();
    if (trimmed.length === 0) {
      return;
    }
    const nextTurn = previewCurrentTurn + 1;
    setPreviewTurns((prev) => [
      ...prev,
      {
        turn: prev.reduce((max, item) => Math.max(max, item.turn), 0) + 1,
        status: 'completed',
        segments: [
          {
            kind: 'narration',
            id: `preview-sim-turn-${nextTurn}`,
            markdown: trimmed,
            closed: true,
          },
        ],
      },
    ]);
    setSimulatedNarrationInput('');
    appendLogEntry(
      'simulated-turn',
      formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-log-simulated-turn', {
        turn: nextTurn,
      }),
      trimmed,
    );
  }, [simulatedNarrationInput, previewCurrentTurn, appendLogEntry, l10n]);

  const handleCopyHtmlSource = useCallback((): void => {
    if (typeof navigator !== 'undefined' && navigator.clipboard !== undefined) {
      void navigator.clipboard.writeText(surface.html);
    }
    setCopiedSource(true);
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopiedSource(false);
    }, COPY_FEEDBACK_MS);
  }, [surface.html]);

  const resolvedWorldTitle =
    worldTitle !== undefined && worldTitle.trim().length > 0 ? worldTitle.trim() : undefined;
  const viewportWidthClass = resolveViewportWidthClass(viewportPreset);
  const hasWorldStateKeys = Object.keys(previewWorldState).length > 0;

  const simulatedHostChatPane = (
    <div
      data-sandbox-preview-host-chat="true"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-canvas"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-surface-panel px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-fg-primary">
          <MessageSquareText
            className="h-3.5 w-3.5 shrink-0 text-accent-primary"
            aria-hidden="true"
          />
          <span className="truncate">
            {formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-host-chat-badge')}
          </span>
        </div>
        {previewTurns.length > 0 && (
          <Badge variant="muted" className="font-mono text-[10px]">
            {formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-turns-badge', {
              count: previewTurns.length,
            })}
          </Badge>
        )}
      </div>

      {isIncompleteStage && (
        <div
          data-sandbox-preview-missing-bridge-notice="true"
          className="flex shrink-0 items-start gap-1.5 border-b border-status-warning/35 bg-status-warning/10 px-2.5 py-1.5 text-[11px] leading-snug text-fg-secondary"
        >
          <AlertTriangle
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-status-warning"
            aria-hidden="true"
          />
          <span>{formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-missing-bridge-notice')}</span>
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2.5">
        {previewTurns.length === 0 ? (
          <p className="rounded-md border border-dashed border-border-subtle bg-surface-panel/60 px-2.5 py-3 text-center text-[11px] text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-host-chat-empty')}
          </p>
        ) : (
          previewTurns.map((turnItem) => (
            <div key={`preview-host-turn-${turnItem.turn}`} className="space-y-1.5">
              {turnItem.openingTitle !== undefined && turnItem.openingTitle.trim().length > 0 && (
                <div className="flex justify-center">
                  <Badge variant="muted" className="text-[10px]">
                    {turnItem.openingTitle}
                  </Badge>
                </div>
              )}

              {turnItem.userText !== undefined && turnItem.userText.trim().length > 0 && (
                <div className="flex justify-end">
                  <div className="max-w-[85%] rounded-xl rounded-tr-sm bg-bubble-user px-2.5 py-1.5 text-xs leading-relaxed text-bubble-user-fg">
                    {turnItem.userText}
                  </div>
                </div>
              )}

              {turnItem.segments.map((segment) => {
                if (segment.kind === 'speech') {
                  const speakerName =
                    previewActors[segment.characterId]?.name ?? segment.characterId;
                  return (
                    <div
                      key={segment.id}
                      className="max-w-[92%] space-y-0.5 rounded-xl rounded-tl-sm border border-border-subtle bg-surface-elevated px-2.5 py-1.5 text-xs"
                    >
                      <div className="font-semibold text-accent-primary">{speakerName}</div>
                      <p className="leading-relaxed whitespace-pre-wrap text-fg-primary">
                        {segment.markdown}
                      </p>
                    </div>
                  );
                }
                return (
                  <div
                    key={segment.id}
                    className="rounded-lg border border-border-subtle bg-surface-panel px-2.5 py-1.5 text-xs leading-relaxed whitespace-pre-wrap text-fg-primary"
                  >
                    {segment.markdown}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5 border-t border-border-subtle bg-surface-panel p-2">
        <Input
          value={hostChatInput}
          data-sandbox-preview-host-chat-input="true"
          onChange={(event) => setHostChatInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              handleHostChatSubmit();
            }
          }}
          placeholder={formatFluentAttribute(
            l10n,
            'lanes-sandbox-ui-preview-host-chat-input',
            'placeholder',
          )}
          aria-label={formatFluentAttribute(
            l10n,
            'lanes-sandbox-ui-preview-host-chat-input',
            'aria-label',
          )}
          className="h-8 text-xs"
        />
        <Button
          type="button"
          variant="default"
          size="sm"
          className="h-8 shrink-0 px-2.5 text-xs"
          data-sandbox-preview-host-chat-send="true"
          disabled={hostChatInput.trim().length === 0}
          onClick={handleHostChatSubmit}
        >
          <SendHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-host-chat-send')}</span>
        </Button>
      </div>
    </div>
  );

  const viewportOptions: readonly {
    readonly id: SandboxPreviewViewportPreset;
    readonly labelKey: string;
    readonly icon: typeof Monitor;
  }[] = [
    {
      id: 'fluid',
      labelKey: 'lanes-sandbox-ui-preview-viewport-fluid',
      icon: StretchHorizontal,
    },
    {
      id: 'desktop',
      labelKey: 'lanes-sandbox-ui-preview-viewport-desktop',
      icon: Monitor,
    },
    {
      id: 'mobile',
      labelKey: 'lanes-sandbox-ui-preview-viewport-mobile',
      icon: Smartphone,
    },
  ];

  return (
    <div
      data-sandbox-ui-live-preview="true"
      className={cn(
        fullModal
          ? 'flex min-h-0 flex-1 flex-col gap-2.5 rounded-lg border border-border-subtle bg-surface-panel p-2.5 text-xs'
          : 'space-y-2 rounded-md border border-border-subtle bg-surface-panel p-2.5 text-xs',
        className,
      )}
    >
      {/* Top Preview Controls Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 font-medium text-fg-primary">
          <Eye className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-heading')}</span>
          <Badge variant="muted" className="text-[10px]">
            {formatFluentMessage(l10n, resolvePreviewModeTitleKey(previewMode))}
          </Badge>
          {previewTurns.length > 0 && (
            <Badge variant="muted" className="font-mono text-[10px]">
              {formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-turns-badge', {
                count: previewTurns.length,
              })}
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {/* Viewport Preset Switcher */}
          <fieldset
            aria-label={formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-viewport-group-aria')}
            className="m-0 inline-flex items-center rounded-md border border-border-subtle bg-surface-canvas p-0.5"
          >
            {viewportOptions.map((option) => {
              const Icon = option.icon;
              const active = viewportPreset === option.id;
              const label = formatFluentMessage(l10n, option.labelKey);
              return (
                <button
                  key={option.id}
                  type="button"
                  data-preview-viewport-btn={option.id}
                  aria-pressed={active}
                  aria-label={label}
                  title={label}
                  onClick={() => setViewportPreset(option.id)}
                  className={cn(
                    'inline-flex h-6 cursor-pointer items-center gap-1 rounded px-1.5 text-[11px] font-medium transition-colors',
                    active
                      ? 'bg-accent-primary text-accent-foreground shadow-xs'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                  {fullModal && <span>{label}</span>}
                </button>
              );
            })}
          </fieldset>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-[11px]"
            data-reload-sandbox-preview="true"
            onClick={handleReloadPreview}
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-reload-btn')}</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-[11px]"
            data-reset-sandbox-preview="true"
            onClick={handleResetPreviewState}
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-reset-btn')}</span>
          </Button>

          <Button
            type="button"
            variant={inspectorOpen ? 'secondary' : 'ghost'}
            size="sm"
            className="h-7 px-2 text-[11px]"
            data-toggle-preview-inspector="true"
            aria-expanded={inspectorOpen}
            onClick={() => setInspectorOpen((prev) => !prev)}
          >
            <Terminal className="h-3 w-3" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-inspector-btn')}</span>
          </Button>

          {onEditHtml !== undefined && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-7 px-2 text-[11px]"
              data-edit-sandbox-html="true"
              onClick={onEditHtml}
            >
              <Pencil className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-edit-btn')}</span>
            </Button>
          )}

          {!fullModal && onExpandFullPreview !== undefined && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2 text-[11px]"
              data-expand-sandbox-preview="true"
              onClick={() => onExpandFullPreview(surface)}
            >
              <Maximize2 className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-expand-btn')}</span>
            </Button>
          )}
        </div>
      </div>

      {/* Sandboxed Live Frame Viewport */}
      <div
        data-preview-viewport={viewportPreset}
        className={cn(
          viewportWidthClass,
          fullModal && 'flex min-h-[420px] flex-1 flex-col overflow-hidden',
          fullModal && previewMode === 'hud' && 'overflow-y-auto',
        )}
      >
        {previewMode === 'stage' && stageHasNarrativeBridge ? (
          <div
            data-sandbox-preview-stage-viewport="true"
            className={cn(
              'flex flex-col overflow-hidden rounded-lg border border-border-subtle',
              fullModal ? 'min-h-[420px] flex-1' : 'h-[500px]',
            )}
          >
            <SandboxUiFrame
              key={reloadNonce}
              surface={surface}
              layoutMode="stage"
              hideChrome={true}
              publicWorldState={previewWorldState}
              turn={previewCurrentTurn}
              actors={previewActors}
              turns={previewTurns}
              isStreaming={false}
              {...(resolvedWorldTitle !== undefined ? { worldTitle: resolvedWorldTitle } : {})}
              onLocalAction={handlePreviewLocalAction}
              onSendPrompt={handlePreviewSendPrompt}
              onCancelTurn={handlePreviewCancelTurn}
              onRegenerateTurn={handlePreviewRegenerateTurn}
              onGenerateImage={handlePreviewGenerateImage}
            />
          </div>
        ) : previewMode === 'stage' ? (
          <div
            data-sandbox-preview-stage-viewport="true"
            className={cn(
              'flex flex-col overflow-hidden rounded-lg border border-border-subtle md:flex-row',
              fullModal ? 'min-h-[420px] flex-1' : 'h-[500px]',
            )}
          >
            <div className="flex min-h-[220px] min-w-0 flex-1 flex-col overflow-hidden">
              <SandboxUiFrame
                key={reloadNonce}
                surface={surface}
                layoutMode="stage"
                hideChrome={true}
                publicWorldState={previewWorldState}
                turn={previewCurrentTurn}
                actors={previewActors}
                turns={previewTurns}
                isStreaming={false}
                {...(resolvedWorldTitle !== undefined ? { worldTitle: resolvedWorldTitle } : {})}
                onLocalAction={handlePreviewLocalAction}
                onSendPrompt={handlePreviewSendPrompt}
                onCancelTurn={handlePreviewCancelTurn}
                onRegenerateTurn={handlePreviewRegenerateTurn}
                onGenerateImage={handlePreviewGenerateImage}
              />
            </div>
            <div className="flex min-h-[220px] min-w-0 flex-1 flex-col overflow-hidden border-t border-border-subtle md:w-[340px] md:flex-none md:border-t-0 md:border-l xl:w-[380px]">
              {simulatedHostChatPane}
            </div>
          </div>
        ) : previewMode === 'sidebar' ? (
          <div
            data-sandbox-preview-sidebar-viewport="true"
            className={cn(
              'flex flex-col overflow-hidden rounded-lg border border-border-subtle md:flex-row',
              fullModal ? 'min-h-[420px] flex-1' : 'h-[500px]',
            )}
          >
            <div className="flex h-[240px] w-full shrink-0 flex-col overflow-hidden border-b border-border-subtle md:h-full md:w-[280px] md:border-r md:border-b-0 lg:w-[340px]">
              <SandboxUiFrame
                key={reloadNonce}
                surface={surface}
                layoutMode="sidebar"
                publicWorldState={previewWorldState}
                turn={previewCurrentTurn}
                actors={previewActors}
                turns={previewTurns}
                isStreaming={false}
                {...(resolvedWorldTitle !== undefined ? { worldTitle: resolvedWorldTitle } : {})}
                onLocalAction={handlePreviewLocalAction}
                onSendPrompt={handlePreviewSendPrompt}
                onCancelTurn={handlePreviewCancelTurn}
                onRegenerateTurn={handlePreviewRegenerateTurn}
                onGenerateImage={handlePreviewGenerateImage}
              />
            </div>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {simulatedHostChatPane}
            </div>
          </div>
        ) : (
          <div
            data-sandbox-preview-hud-viewport="true"
            className={cn(
              'flex flex-col overflow-hidden rounded-lg border border-border-subtle bg-surface-canvas',
              fullModal ? 'min-h-[420px] flex-1' : 'min-h-[420px]',
            )}
          >
            <div className="shrink-0 border-b border-border-subtle p-2">
              <SandboxUiFrame
                key={reloadNonce}
                surface={surface}
                layoutMode="hud"
                publicWorldState={previewWorldState}
                turn={previewCurrentTurn}
                actors={previewActors}
                turns={previewTurns}
                isStreaming={false}
                {...(resolvedWorldTitle !== undefined ? { worldTitle: resolvedWorldTitle } : {})}
                onLocalAction={handlePreviewLocalAction}
                onSendPrompt={handlePreviewSendPrompt}
                onCancelTurn={handlePreviewCancelTurn}
                onRegenerateTurn={handlePreviewRegenerateTurn}
                onGenerateImage={handlePreviewGenerateImage}
              />
            </div>
            <div className="flex min-h-[220px] flex-1 flex-col overflow-hidden">
              {simulatedHostChatPane}
            </div>
          </div>
        )}
      </div>

      {/* Collapsible Simulator, Live World State & Copyable HTML Source Inspector */}
      {inspectorOpen && (
        <div
          data-sandbox-preview-inspector="true"
          className={cn(
            'space-y-2.5 rounded-md border border-border-subtle bg-surface-canvas p-2.5',
            fullModal && 'max-h-64 shrink-0 overflow-y-auto',
          )}
        >
          <Tabs
            value={inspectorTab}
            onValueChange={(next) => {
              if (isPreviewInspectorTab(next)) {
                setInspectorTab(next);
              }
            }}
          >
            <TabsList className="h-7">
              <TabsTrigger
                value="simulator"
                data-preview-inspector-tab="simulator"
                className="h-6 px-2 text-[11px]"
              >
                <Terminal className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-tab-simulator')}</span>
              </TabsTrigger>
              <TabsTrigger
                value="source"
                data-preview-inspector-tab="source"
                className="h-6 px-2 text-[11px]"
              >
                <Code2 className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-tab-source')}</span>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="simulator" className="space-y-2.5 pt-2">
              {/* Compact Simulated Narrative Turn Pusher */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-fg-secondary">
                  {formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-simulate-label')}
                </div>
                <div className="flex items-center gap-1.5">
                  <Input
                    value={simulatedNarrationInput}
                    data-simulate-narrative-turn-input="true"
                    onChange={(event) => setSimulatedNarrationInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        handleSimulateNarrativeTurn();
                      }
                    }}
                    placeholder={formatFluentAttribute(
                      l10n,
                      'lanes-sandbox-ui-preview-simulate-input',
                      'placeholder',
                    )}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'lanes-sandbox-ui-preview-simulate-input',
                      'aria-label',
                    )}
                    className="h-8 text-xs"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="h-8 shrink-0 px-2.5 text-xs"
                    data-simulate-narrative-turn-send="true"
                    disabled={simulatedNarrationInput.trim().length === 0}
                    onClick={handleSimulateNarrativeTurn}
                  >
                    <SendHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-simulate-send')}
                    </span>
                  </Button>
                </div>
              </div>

              {/* Live Public World State Inspector */}
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-fg-secondary">
                  {formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-state-heading')}
                </div>
                {hasWorldStateKeys ? (
                  <div
                    data-sandbox-preview-world-state="true"
                    className="max-h-48 overflow-auto rounded border border-border-subtle bg-surface-panel p-2"
                  >
                    <TavernJsonTree
                      data={previewWorldState}
                      label={formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-state-heading')}
                      copyable={true}
                      expandTopLevel={true}
                    />
                  </div>
                ) : (
                  <p className="rounded border border-dashed border-border-subtle bg-surface-panel/60 px-2.5 py-2 text-[11px] text-fg-muted">
                    {formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-state-empty')}
                  </p>
                )}
              </div>

              {/* Recent Interaction Event Log */}
              {actionLog.length > 0 && (
                <div data-sandbox-preview-action-log="true" className="space-y-1">
                  <div className="text-[11px] font-medium text-fg-secondary">
                    {formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-action-log-heading', {
                      count: actionLog.length,
                    })}
                  </div>
                  <ul className="max-h-32 space-y-1 overflow-y-auto">
                    {actionLog.map((entry) => (
                      <li
                        key={entry.id}
                        className="flex items-start justify-between gap-2 rounded border border-border-subtle bg-surface-panel px-2 py-1 text-[11px]"
                      >
                        <span className="font-medium text-fg-primary">{entry.label}</span>
                        {entry.detail !== undefined && (
                          <span className="truncate text-fg-muted">{entry.detail}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </TabsContent>

            <TabsContent value="source" className="space-y-2 pt-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-fg-secondary">
                  {formatFluentMessage(l10n, 'lanes-sandbox-ui-preview-source-heading')}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  data-copy-sandbox-html="true"
                  onClick={handleCopyHtmlSource}
                >
                  {copiedSource ? (
                    <Check className="h-3 w-3 text-status-success" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>
                    {formatFluentMessage(
                      l10n,
                      copiedSource
                        ? 'lanes-sandbox-ui-preview-copied-html'
                        : 'lanes-sandbox-ui-preview-copy-html',
                    )}
                  </span>
                </Button>
              </div>
              <pre
                data-sandbox-preview-html-source="true"
                className="max-h-56 overflow-auto rounded-md border border-border-subtle bg-surface-panel p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-fg-primary"
              >
                {surface.html}
              </pre>
            </TabsContent>
          </Tabs>
        </div>
      )}
    </div>
  );
}
