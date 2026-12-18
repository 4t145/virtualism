import { useLocalization } from '@fluent/react';
import {
  type CharacterDef,
  hasStageNarrativeBridge,
  type JsonObject,
  type JsonValue,
  type SandboxUiLayoutMode,
  type StateFieldSchema,
} from '@virtualism/shared';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Bug,
  ChevronDown,
  ChevronUp,
  Layers,
  Maximize2,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { type CSSProperties, type ReactNode, useEffect, useMemo, useState } from 'react';
import {
  type SandboxNarrativeTurnView,
  SandboxUiFrame,
  type SandboxUiFrameProps,
} from '../../../entities/sandbox-hud.ts';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { resolveCasAssetUrl } from '../../../shared/rpc-client.ts';
import type { StateChangeEntry, StoryRendererProps } from '../../../shared/story-ui.ts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  Progress,
} from '../../../shared/ui.ts';

interface ActorHueStyle extends CSSProperties {
  readonly '--vt-actor-hue'?: string;
}

function isJsonObjectValue(value: JsonValue | undefined): value is JsonObject {
  return (
    value !== undefined && typeof value === 'object' && value !== null && !Array.isArray(value)
  );
}

function lookupChildSchema(
  schema: StateFieldSchema | undefined,
  key: string,
): StateFieldSchema | undefined {
  if (schema === undefined) {
    return undefined;
  }
  if (schema.kind === 'object') {
    return schema.properties[key];
  }
  if (schema.kind === 'collection') {
    return { kind: 'object', properties: schema.itemFields };
  }
  return undefined;
}

function resolveNumericMax(
  schema: StateFieldSchema | undefined,
  parentObj: Readonly<Record<string, JsonValue>>,
  rootObj: Readonly<JsonObject>,
): number | undefined {
  if (schema === undefined || (schema.kind !== 'number' && schema.kind !== 'integer')) {
    return undefined;
  }
  if (schema.maxRef !== undefined) {
    if (!schema.maxRef.includes('.')) {
      const sibling = parentObj[schema.maxRef];
      if (typeof sibling === 'number' && Number.isFinite(sibling) && sibling > 0) {
        return sibling;
      }
    } else {
      let cursor: JsonValue | undefined = rootObj;
      for (const part of schema.maxRef.split('.')) {
        if (!isJsonObjectValue(cursor)) {
          cursor = undefined;
          break;
        }
        cursor = cursor[part];
      }
      if (typeof cursor === 'number' && Number.isFinite(cursor) && cursor > 0) {
        return cursor;
      }
    }
  }
  if (typeof schema.max === 'number' && Number.isFinite(schema.max) && schema.max > 0) {
    return schema.max;
  }
  return undefined;
}

function resolveCharacterAvatar(character: CharacterDef): string | undefined {
  if (character.presentation.avatar === undefined) {
    return undefined;
  }
  try {
    return resolveCasAssetUrl(character.presentation.avatar);
  } catch {
    return undefined;
  }
}

interface HeadlineVitalPill {
  readonly path: string;
  readonly label: string;
  readonly displayValue: string;
  readonly numericValue?: number;
  readonly numericMax?: number;
  readonly change?: StateChangeEntry;
  readonly rank: number;
}

function collectReferencedMaxPaths(
  obj: Readonly<Record<string, JsonValue>>,
  fields: Readonly<Record<string, StateFieldSchema>> | undefined,
  pathPrefix: string,
  out: Set<string>,
): void {
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val === undefined) {
      continue;
    }
    const fullPath = pathPrefix.length > 0 ? `${pathPrefix}.${key}` : key;
    const schema = fields?.[key];

    if (isJsonObjectValue(val)) {
      if (schema?.kind === 'collection') {
        for (const [itemId, itemVal] of Object.entries(val)) {
          if (isJsonObjectValue(itemVal)) {
            collectReferencedMaxPaths(itemVal, schema.itemFields, `${fullPath}.${itemId}`, out);
          }
        }
      } else {
        const nestedFields = schema?.kind === 'object' ? schema.properties : undefined;
        collectReferencedMaxPaths(val, nestedFields, fullPath, out);
      }
      continue;
    }

    if ((schema?.kind === 'number' || schema?.kind === 'integer') && schema.maxRef !== undefined) {
      if (!schema.maxRef.includes('.')) {
        const siblingPath =
          pathPrefix.length > 0 ? `${pathPrefix}.${schema.maxRef}` : schema.maxRef;
        out.add(siblingPath);
      } else {
        out.add(schema.maxRef);
      }
    }
  }
}

/**
 * Projects up to `maxPills` scannable headline vitals from `publicState` + `contract`
 * for the inline stage HUD strip, prioritizing recently mutated fields and bounded
 * gauges (`hp / maxHp`, `sanity / 100`, resources) while omitting redundant `maxRef`
 * denominator fields (`maxHp`).
 */
function extractHeadlineVitalPills(
  rootState: Readonly<JsonObject>,
  fields: Readonly<Record<string, StateFieldSchema>> | undefined,
  changes: Readonly<Record<string, StateChangeEntry>>,
  maxPills = 6,
): readonly HeadlineVitalPill[] {
  const skippedMaxPaths = new Set<string>();
  collectReferencedMaxPaths(rootState, fields, '', skippedMaxPaths);

  const candidates: HeadlineVitalPill[] = [];

  const visit = (
    obj: Readonly<Record<string, JsonValue>>,
    currentFields: Readonly<Record<string, StateFieldSchema>> | undefined,
    pathPrefix: string,
    labelPrefix: string,
    depth: number,
  ): void => {
    if (depth > 3) {
      return;
    }
    for (const key of Object.keys(obj)) {
      const value = obj[key];
      if (value === undefined || Array.isArray(value)) {
        continue;
      }
      const fullPath = pathPrefix.length > 0 ? `${pathPrefix}.${key}` : key;
      if (skippedMaxPaths.has(fullPath)) {
        continue;
      }
      const schema = currentFields?.[key];

      if (isJsonObjectValue(value)) {
        if (schema?.kind === 'collection') {
          for (const [itemId, itemVal] of Object.entries(value)) {
            if (isJsonObjectValue(itemVal)) {
              const itemName =
                typeof itemVal['name'] === 'string' && itemVal['name'].trim().length > 0
                  ? itemVal['name'].trim()
                  : itemId;
              visit(itemVal, schema.itemFields, `${fullPath}.${itemId}`, itemName, depth + 1);
            }
          }
        } else {
          const nextPrefix =
            typeof value['name'] === 'string' && value['name'].trim().length > 0
              ? value['name'].trim()
              : depth === 0 && (key === 'stats' || key === 'pc' || key === 'clock')
                ? ''
                : key;
          const nestedFields = schema?.kind === 'object' ? schema.properties : undefined;
          visit(value, nestedFields, fullPath, nextPrefix, depth + 1);
        }
        continue;
      }

      if (key === 'name' && labelPrefix.length > 0) {
        continue;
      }

      const change = changes[fullPath];
      const numericMax =
        typeof value === 'number' ? resolveNumericMax(schema, obj, rootState) : undefined;
      const displayValue =
        numericMax !== undefined && typeof value === 'number'
          ? `${value} / ${numericMax}`
          : String(value);

      const label = labelPrefix.length > 0 ? `${labelPrefix} · ${key}` : key;
      const rank =
        (change !== undefined ? 100 : 0) + (numericMax !== undefined ? 40 : 10) - depth * 3;

      candidates.push({
        path: fullPath,
        label,
        displayValue,
        ...(typeof value === 'number' ? { numericValue: value } : {}),
        ...(numericMax !== undefined ? { numericMax } : {}),
        ...(change !== undefined ? { change } : {}),
        rank,
      });
    }
  };

  visit(rootState, fields, '', '', 0);
  candidates.sort((a, b) => b.rank - a.rank);
  return candidates.slice(0, maxPills);
}

interface RenderNodeContext {
  readonly rootState: Readonly<JsonObject>;
  readonly changes: Readonly<Record<string, StateChangeEntry>>;
  readonly addedLabel: string;
  readonly removedLabel: string;
  readonly modifiedLabel: string;
}

function renderDeltaBadge(change: StateChangeEntry | undefined, ctx: RenderNodeContext): ReactNode {
  if (change === undefined) {
    return null;
  }
  if (change.kind === 'added') {
    return <Badge variant="success">{ctx.addedLabel}</Badge>;
  }
  if (change.kind === 'removed') {
    return <Badge variant="danger">{ctx.removedLabel}</Badge>;
  }
  if (change.numericDelta !== undefined) {
    const sign = change.numericDelta > 0 ? '+' : '';
    return (
      <Badge variant={change.numericDelta >= 0 ? 'success' : 'danger'}>
        {`${sign}${change.numericDelta}`}
      </Badge>
    );
  }
  return <Badge variant="accent">{ctx.modifiedLabel}</Badge>;
}

function renderStateEntries(
  obj: Readonly<Record<string, JsonValue>>,
  fields: Readonly<Record<string, StateFieldSchema>> | undefined,
  pathPrefix: string,
  ctx: RenderNodeContext,
  topLevelGrid = false,
): ReactNode {
  const keys = Object.keys(obj);
  if (keys.length === 0) {
    return null;
  }

  return (
    <div className={cn(topLevelGrid ? 'grid gap-2.5 sm:grid-cols-2' : 'space-y-2')}>
      {keys.map((key) => {
        const value = obj[key];
        if (value === undefined) {
          return null;
        }
        const fullPath = pathPrefix.length > 0 ? `${pathPrefix}.${key}` : key;
        const fieldSchema = fields?.[key];
        const change = ctx.changes[fullPath];
        const highlighted = change !== undefined;

        if (isJsonObjectValue(value)) {
          const nestedFields =
            fieldSchema?.kind === 'object'
              ? fieldSchema.properties
              : fieldSchema?.kind === 'collection'
                ? undefined
                : undefined;

          return (
            <div
              key={fullPath}
              className={cn(
                'rounded-lg border p-2.5 transition-colors',
                highlighted
                  ? 'border-accent-primary bg-accent-primary/10'
                  : 'border-border-subtle bg-surface-canvas',
              )}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-fg-primary">{key}</span>
                {renderDeltaBadge(change, ctx)}
              </div>
              {fieldSchema?.kind === 'collection' ? (
                <div className="space-y-2">
                  {Object.entries(value).map(([itemId, itemVal]) => {
                    const itemPath = `${fullPath}.${itemId}`;
                    if (isJsonObjectValue(itemVal)) {
                      return (
                        <div
                          key={itemPath}
                          className="rounded-md border border-border-subtle bg-surface-panel p-2"
                        >
                          <div className="mb-1 font-mono text-xs font-medium text-accent-primary">
                            {itemId}
                          </div>
                          {renderStateEntries(itemVal, fieldSchema.itemFields, itemPath, ctx)}
                        </div>
                      );
                    }
                    return (
                      <div key={itemPath} className="flex items-center justify-between text-xs">
                        <span className="font-mono text-fg-secondary">{itemId}</span>
                        <span className="font-mono text-fg-primary">{String(itemVal)}</span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                renderStateEntries(
                  value,
                  nestedFields ??
                    (fieldSchema !== undefined
                      ? Object.fromEntries(
                          Object.keys(value)
                            .map((k) => [k, lookupChildSchema(fieldSchema, k)] as const)
                            .filter(
                              (entry): entry is readonly [string, StateFieldSchema] =>
                                entry[1] !== undefined,
                            ),
                        )
                      : undefined),
                  fullPath,
                  ctx,
                )
              )}
            </div>
          );
        }

        const numericMax =
          typeof value === 'number'
            ? resolveNumericMax(fieldSchema, obj, ctx.rootState)
            : undefined;

        return (
          <div
            key={fullPath}
            className={cn(
              'flex flex-col gap-1 rounded-md px-2.5 py-1.5 text-xs transition-colors',
              highlighted
                ? 'bg-accent-primary/15 ring-1 ring-accent-primary/40'
                : 'border border-border-subtle bg-surface-canvas',
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-mono text-fg-secondary">{key}</span>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="font-mono font-medium text-fg-primary">
                  {numericMax !== undefined && typeof value === 'number'
                    ? `${value} / ${numericMax}`
                    : Array.isArray(value)
                      ? JSON.stringify(value)
                      : String(value)}
                </span>
                {renderDeltaBadge(change, ctx)}
              </div>
            </div>
            {numericMax !== undefined && typeof value === 'number' && (
              <Progress value={value} max={numericMax} />
            )}
          </div>
        );
      })}
    </div>
  );
}

export interface DefaultStoryRendererProps extends StoryRendererProps {
  /** Controlled override supplied by `StoryStageWidget` when switching `'stage'` to Classic View. */
  readonly stageClassicOverride?: boolean;
  /** Controlled toggle callback supplied by `StoryStageWidget` (renders switcher in top 48px header). */
  readonly onToggleStageClassic?: () => void;
  /** When true, mounts `'stage'` `<SandboxUiFrame>` 100% edge-to-edge without an inner title bar. */
  readonly hideStageChrome?: boolean;
  /** When true, immersive fullscreen mode collapses any fallback right dialogue pane & restore pill. */
  readonly immersiveStage?: boolean;
  /** Invoked when a custom HTML UI calls `window.Virtualism.generateImage(...)` in an image-gen-enabled session. */
  readonly onGenerateImage?: SandboxUiFrameProps['onGenerateImage'];
  /** Invoked when a custom HTML UI calls `window.Virtualism.regenerateImage(...)` to regenerate a story CG in place. */
  readonly onRegenerateImage?: SandboxUiFrameProps['onRegenerateImage'];
  /** Invoked when a custom stage alert action opens the Debug Observability panel. */
  readonly onOpenDebug?: () => void;
  /** Invoked when an isolated stage iframe forwards an unhandled Escape keypress. */
  readonly onEscape?: () => void;
}

type CustomStageAlert =
  | {
      readonly key: string;
      readonly kind: 'stream-error';
      readonly severity: 'danger';
      readonly detail: string;
    }
  | {
      readonly key: string;
      readonly kind: 'max-tokens-empty';
      readonly severity: 'danger';
      readonly turn: number;
    }
  | {
      readonly key: string;
      readonly kind: 'max-tokens-partial';
      readonly severity: 'warning';
      readonly turn: number;
    }
  | {
      readonly key: string;
      readonly kind: 'turn-error';
      readonly severity: 'danger';
      readonly turn: number;
      readonly detail?: string;
    };

/**
 * Built-in default Unified Story Stage Renderer (`builtin:default`).
 * Supports all 3 `sandboxUi` layout topologies:
 * - `'stage'`: 100% full-viewport custom frontend (hiding native stream & composer)
 * - `'sidebar'`: left side-docked full-height split panel beside native conversation stream
 * - `'hud'` / classic: collapsible inline top strip above the narrative stream
 *
 * Third-party `dsh.client` plugins can override this entire stage (e.g., to build a
 * Visual Novel / Galgame / CRPG Tabletop UI) via `ctx.tavernStoryUI.registerRenderer(...)`.
 */
export function DefaultStoryRenderer({
  data,
  actions,
  parts,
  stageClassicOverride,
  onToggleStageClassic,
  hideStageChrome = false,
  immersiveStage = false,
  onGenerateImage,
  onRegenerateImage,
  onOpenDebug,
  onEscape,
}: DefaultStoryRendererProps) {
  const { l10n } = useLocalization();
  const effectiveOnRegenerateImage = onRegenerateImage ?? actions.regenerateStoryImage;

  const characterList = Object.values(data.characters);
  const changeCount = Object.keys(data.worldState.recentChanges).length;
  const hasState = Object.keys(data.worldState.publicState).length > 0;
  const hasHudSurfaces = data.hudSurfaces.length > 0;
  const hasPendingActions = data.worldState.pendingSummaries.length > 0;
  const hasExpandableSheet =
    hasState || data.hasStateTracking || hasHudSurfaces || hasPendingActions;

  const [sheetOpen, setSheetOpen] = useState<boolean>(hasHudSurfaces);

  // Auto-open the inline sheet when interactive A2UI HUD surfaces arrive in the session.
  useEffect(() => {
    if (hasHudSurfaces) {
      setSheetOpen(true);
    }
  }, [hasHudSurfaces]);

  const headlinePills = useMemo(
    () =>
      hasState
        ? extractHeadlineVitalPills(
            data.worldState.publicState,
            data.worldState.contract?.fields,
            data.worldState.recentChanges,
          )
        : [],
    [
      hasState,
      data.worldState.publicState,
      data.worldState.contract,
      data.worldState.recentChanges,
    ],
  );

  const nodeContext: RenderNodeContext = {
    rootState: data.worldState.publicState,
    changes: data.worldState.recentChanges,
    addedLabel: formatFluentMessage(l10n, 'story-stage-change-added'),
    removedLabel: formatFluentMessage(l10n, 'story-stage-change-removed'),
    modifiedLabel: formatFluentMessage(l10n, 'story-stage-change-modified'),
  };

  const showInStageHudDeck =
    data.sessionId !== undefined && (characterList.length > 0 || hasExpandableSheet);
  const currentTurn = useMemo(
    () =>
      Math.max(
        data.worldState.latestTurn,
        data.conversation.turns.reduce((max, item) => Math.max(max, item.turn), 0),
      ),
    [data.worldState.latestTurn, data.conversation.turns],
  );

  const sandboxTurns = useMemo<readonly SandboxNarrativeTurnView[]>(
    () =>
      data.conversation.turns.map((item) => ({
        turn: item.turn,
        status: item.status,
        ...(item.stopReason !== undefined ? { stopReason: item.stopReason } : {}),
        ...(item.truncationNotice !== undefined ? { truncationNotice: item.truncationNotice } : {}),
        ...(item.openingTitle !== undefined ? { openingTitle: item.openingTitle } : {}),
        ...(item.userText !== undefined ? { userText: item.userText } : {}),
        segments: item.segments,
        ...(item.errorMessage !== undefined ? { errorMessage: item.errorMessage } : {}),
      })),
    [data.conversation.turns],
  );

  const effectiveSandboxMode: SandboxUiLayoutMode | undefined =
    data.sandboxUi !== undefined ? (data.sandboxUi.mode ?? 'hud') : undefined;
  const stageHasNarrativeBridge =
    data.sandboxUi !== undefined && hasStageNarrativeBridge(data.sandboxUi.html);
  const effectiveSessionScope = data.continuityKey ?? data.sessionId;
  const [internalStageOverrideClassic, setInternalStageOverrideClassic] = useState(false);
  const [dismissedStageFallbackChat, setDismissedStageFallbackChat] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [dismissedAlertKey, setDismissedAlertKey] = useState<string | null>(null);

  // Reset the temporary classic-view override whenever switching session continuity scopes or sandbox mode.
  useEffect(() => {
    setInternalStageOverrideClassic(false);
  }, [effectiveSessionScope, effectiveSandboxMode]);

  // Reset fallback dialogue dismissal whenever switching session continuity scopes or updating the custom stage HTML.
  useEffect(() => {
    setDismissedStageFallbackChat(false);
  }, [effectiveSessionScope, data.sandboxUi?.html]);

  useEffect(() => {
    setSidebarCollapsed(false);
  }, [effectiveSessionScope, effectiveSandboxMode]);

  useEffect(() => {
    setDismissedAlertKey(null);
  }, [data.sessionId]);

  const isControlledStageOverride = stageClassicOverride !== undefined;
  const effectiveStageOverrideClassic = isControlledStageOverride
    ? stageClassicOverride
    : internalStageOverrideClassic;
  const handleToggleStageClassic =
    onToggleStageClassic ?? (() => setInternalStageOverrideClassic((prev) => !prev));

  const isConfiguredStage = effectiveSandboxMode === 'stage';
  const isConfiguredSidebar = effectiveSandboxMode === 'sidebar';
  const isConfiguredHud = effectiveSandboxMode === 'hud';

  const latestTurn = data.conversation.turns[data.conversation.turns.length - 1];
  const customStageAlert = useMemo<CustomStageAlert | null>(() => {
    if (data.conversation.streamError !== null) {
      return {
        key: `stream:${data.conversation.streamError}`,
        kind: 'stream-error',
        severity: 'danger',
        detail: data.conversation.streamError,
      };
    }
    if (latestTurn === undefined) {
      return null;
    }
    if (latestTurn.truncationNotice === 'max-tokens-empty') {
      return {
        key: `turn:${latestTurn.turn}:max-tokens-empty`,
        kind: 'max-tokens-empty',
        severity: 'danger',
        turn: latestTurn.turn,
      };
    }
    if (latestTurn.status === 'error') {
      return {
        key: `turn:${latestTurn.turn}:error:${latestTurn.errorMessage ?? ''}`,
        kind: 'turn-error',
        severity: 'danger',
        turn: latestTurn.turn,
        ...(latestTurn.errorMessage !== undefined ? { detail: latestTurn.errorMessage } : {}),
      };
    }
    if (latestTurn.truncationNotice === 'max-tokens-partial') {
      return {
        key: `turn:${latestTurn.turn}:max-tokens-partial`,
        kind: 'max-tokens-partial',
        severity: 'warning',
        turn: latestTurn.turn,
      };
    }
    return null;
  }, [data.conversation.streamError, latestTurn]);

  const showCustomStageAlert =
    customStageAlert !== null &&
    dismissedAlertKey !== customStageAlert.key &&
    data.sandboxUi !== undefined &&
    !effectiveStageOverrideClassic &&
    (isConfiguredStage || isConfiguredSidebar);

  const customStageFloatingAlert = showCustomStageAlert ? (
    <div
      role="alert"
      data-story-stage-alert-banner="true"
      data-stage-alert-kind={customStageAlert.kind}
      className={cn(
        'pointer-events-auto absolute top-3 left-3 z-20 mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 rounded-xl border bg-surface-panel/95 px-3 py-2 text-xs shadow-lg backdrop-blur-sm',
        immersiveStage ? 'right-28' : 'right-3',
        customStageAlert.severity === 'danger'
          ? 'border-status-danger/45 text-status-danger'
          : 'border-status-warning/45 text-status-warning',
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 leading-relaxed text-fg-primary">
          {customStageAlert.kind === 'stream-error'
            ? formatFluentMessage(l10n, 'story-stage-stream-error', {
                message: customStageAlert.detail,
              })
            : customStageAlert.kind === 'max-tokens-empty'
              ? formatFluentMessage(l10n, 'story-stage-alert-max-tokens-empty')
              : customStageAlert.kind === 'max-tokens-partial'
                ? formatFluentMessage(l10n, 'story-stage-alert-max-tokens-partial')
                : customStageAlert.detail !== undefined && customStageAlert.detail.trim().length > 0
                  ? formatFluentMessage(l10n, 'story-stage-alert-turn-error', {
                      detail: customStageAlert.detail,
                    })
                  : formatFluentMessage(l10n, 'story-stage-alert-turn-error-unknown')}
        </span>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1">
        {'turn' in customStageAlert &&
          customStageAlert.turn >= 1 &&
          !data.conversation.isStreaming && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-6 px-2 text-[11px]"
              data-stage-alert-regenerate="true"
              onClick={() => {
                void actions.regenerateTurn(customStageAlert.turn);
              }}
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'story-stage-alert-regenerate-btn')}</span>
            </Button>
          )}
        {isConfiguredStage && !effectiveStageOverrideClassic && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-6 px-2 text-[11px]"
            data-stage-alert-classic="true"
            onClick={handleToggleStageClassic}
          >
            <BookOpen className="h-3 w-3" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'story-stage-alert-classic-btn')}</span>
          </Button>
        )}
        {!immersiveStage && onOpenDebug !== undefined && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-6 px-2 text-[11px]"
            data-stage-alert-debug="true"
            onClick={onOpenDebug}
          >
            <Bug className="h-3 w-3" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'story-stage-alert-debug-btn')}</span>
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-6 w-6 shrink-0"
          data-stage-alert-dismiss="true"
          aria-label={formatFluentAttribute(l10n, 'story-stage-alert-dismiss-btn', 'aria-label')}
          title={formatFluentAttribute(l10n, 'story-stage-alert-dismiss-btn', 'title')}
          onClick={() => setDismissedAlertKey(customStageAlert.key)}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  ) : null;

  const streamErrorBanner =
    data.conversation.streamError !== null &&
    !(showCustomStageAlert && customStageAlert.kind === 'stream-error') ? (
      <div className="shrink-0 border-b border-border-subtle bg-surface-panel px-4 py-2">
        <div className="mx-auto max-w-4xl">
          <Badge variant="danger">
            {formatFluentMessage(l10n, 'story-stage-stream-error', {
              message: data.conversation.streamError,
            })}
          </Badge>
        </div>
      </div>
    ) : null;

  if (isConfiguredStage && !effectiveStageOverrideClassic && data.sandboxUi !== undefined) {
    const stageFrame = (
      <SandboxUiFrame
        surface={data.sandboxUi}
        layoutMode="stage"
        hideChrome={hideStageChrome}
        publicWorldState={data.worldState.publicState}
        turn={currentTurn}
        actors={data.characters}
        turns={sandboxTurns}
        generatedImages={data.conversation.generatedImages}
        isStreaming={data.conversation.isStreaming}
        {...(data.worldTitle !== undefined ? { worldTitle: data.worldTitle } : {})}
        onLocalAction={actions.submitLocalAction}
        onSendPrompt={(prompt) => {
          void actions.sendTurn(prompt);
        }}
        onCancelTurn={() => {
          void actions.cancelTurn();
        }}
        onRegenerateTurn={(turn) => {
          void actions.regenerateTurn(turn);
        }}
        {...(onGenerateImage !== undefined ? { onGenerateImage } : {})}
        {...(effectiveOnRegenerateImage !== undefined
          ? { onRegenerateImage: effectiveOnRegenerateImage }
          : {})}
        {...(onEscape !== undefined ? { onEscape } : {})}
        {...(!hideStageChrome
          ? {
              headerActions: (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  data-toggle-stage-classic="true"
                  onClick={handleToggleStageClassic}
                >
                  <BookOpen className="h-3 w-3" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'story-stage-switch-classic-btn')}</span>
                </Button>
              ),
            }
          : {})}
      />
    );

    if (immersiveStage || stageHasNarrativeBridge || dismissedStageFallbackChat) {
      return (
        <div
          data-default-story-renderer="true"
          data-story-stage-mode="stage"
          className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-canvas"
        >
          {streamErrorBanner}
          {customStageFloatingAlert}

          {/* Keep session-scoped Cordis extensions slot mounted while full-viewport stage is active */}
          {parts.extensionsSlot !== undefined && (
            <div className="hidden" aria-hidden="true">
              {parts.extensionsSlot}
            </div>
          )}

          {stageFrame}

          {!immersiveStage && !stageHasNarrativeBridge && dismissedStageFallbackChat && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-restore-stage-fallback-chat="true"
              className="absolute right-3 bottom-3 z-20 h-8 rounded-full border border-border-subtle bg-surface-panel/90 px-3 text-xs shadow-sm backdrop-blur-xs"
              onClick={() => setDismissedStageFallbackChat(false)}
            >
              <MessageSquareText className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'story-stage-fallback-restore-btn')}</span>
            </Button>
          )}
        </div>
      );
    }

    // Incomplete stage HTML (missing `snap.turns` or `sendPrompt`): preserve native main dialogue
    // in a responsive docked column so the creator never loses the ability to converse or play.
    return (
      <div
        data-default-story-renderer="true"
        data-story-stage-mode="stage"
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-canvas md:flex-row"
      >
        {/* Keep session-scoped Cordis extensions slot mounted while stage is active */}
        {parts.extensionsSlot !== undefined && (
          <div className="hidden" aria-hidden="true">
            {parts.extensionsSlot}
          </div>
        )}

        <div className="relative flex min-h-[300px] min-w-0 flex-1 flex-col overflow-hidden">
          {customStageFloatingAlert}
          {stageFrame}
        </div>

        <div
          data-stage-fallback-narrative-pane="true"
          className="flex min-h-0 min-w-[320px] flex-1 flex-col overflow-hidden border-t border-border-subtle bg-surface-canvas md:w-[420px] md:flex-none md:border-t-0 md:border-l xl:w-[460px]"
        >
          <div
            data-stage-fallback-banner="true"
            className="flex shrink-0 items-start justify-between gap-2 border-b border-status-warning/35 bg-status-warning/10 px-3 py-2 text-xs text-fg-secondary"
          >
            <div className="flex min-w-0 items-start gap-1.5">
              <AlertTriangle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-status-warning"
                aria-hidden="true"
              />
              <span className="leading-relaxed">
                {formatFluentMessage(l10n, 'story-stage-fallback-chat-notice')}
              </span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 shrink-0 px-2 text-[11px]"
              data-hide-stage-fallback-chat="true"
              onClick={() => setDismissedStageFallbackChat(true)}
            >
              <PanelRightClose className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'story-stage-fallback-hide-btn')}</span>
            </Button>
          </div>

          {streamErrorBanner}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {parts.conversationStream}
          </div>
          {parts.composer}
        </div>
      </div>
    );
  }

  const inStageHudDeck = showInStageHudDeck ? (
    <div
      data-story-hud-deck="true"
      className="shrink-0 border-b border-border-subtle bg-surface-panel/80 px-4 py-2 backdrop-blur-xs"
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2.5">
        {/* Compact In-Stage HUD Strip: Cast + Headline Vital Gauges + Expand World Sheet */}
        <div
          data-story-hud-bar="true"
          className="flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {characterList.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5" data-story-cast="true">
                {characterList.map((character) => {
                  const avatarUrl = resolveCharacterAvatar(character);
                  const hueStyle: ActorHueStyle | undefined =
                    character.presentation.accentHue !== undefined
                      ? { '--vt-actor-hue': String(character.presentation.accentHue) }
                      : undefined;
                  const initial = character.name.trim().slice(0, 1).toUpperCase() || '?';

                  return (
                    <div
                      key={character.id}
                      style={hueStyle}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-canvas py-0.5 pr-2.5 pl-1 text-xs"
                    >
                      <div className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-full border border-actor-accent bg-surface-elevated text-[10px] font-semibold text-fg-primary">
                        {avatarUrl !== undefined ? (
                          <img
                            src={avatarUrl}
                            alt={formatFluentMessage(l10n, 'story-stage-avatar-alt', {
                              name: character.name,
                            })}
                            className="h-full w-full object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <span>{initial}</span>
                        )}
                      </div>
                      <span className="font-medium text-fg-primary">{character.name}</span>
                      {characterList.length === 1 &&
                        !hasExpandableSheet &&
                        character.persona.speechStyle !== undefined &&
                        character.persona.speechStyle.trim().length > 0 && (
                          <span className="hidden max-w-56 truncate text-[11px] text-fg-muted sm:inline">
                            {character.persona.speechStyle}
                          </span>
                        )}
                    </div>
                  );
                })}
                {data.mode === 'multi-agent' && (
                  <Badge variant="muted">
                    {formatFluentMessage(l10n, 'story-stage-multi-actor-chip')}
                  </Badge>
                )}
                {!hasExpandableSheet && (
                  <Badge variant="muted">
                    <Sparkles className="mr-1 h-3 w-3 text-accent-primary" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'story-stage-freeform-chip')}</span>
                  </Badge>
                )}
              </div>
            )}

            {headlinePills.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5" data-story-vital-pills="true">
                {headlinePills.map((pill) => (
                  <div
                    key={pill.path}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs transition-colors',
                      pill.change !== undefined
                        ? 'border-accent-primary bg-accent-primary/15'
                        : 'border-border-subtle bg-surface-canvas',
                    )}
                  >
                    <span className="font-mono text-[11px] text-fg-muted">{pill.label}</span>
                    <span className="font-mono font-semibold text-fg-primary">
                      {pill.displayValue}
                    </span>
                    {pill.numericValue !== undefined && pill.numericMax !== undefined && (
                      <div className="w-12">
                        <Progress value={pill.numericValue} max={pill.numericMax} />
                      </div>
                    )}
                    {renderDeltaBadge(pill.change, nodeContext)}
                  </div>
                ))}
              </div>
            )}
          </div>

          {hasExpandableSheet && (
            <div className="flex shrink-0 items-center gap-1.5">
              {changeCount > 0 && (
                <Badge variant="accent">
                  {formatFluentMessage(l10n, 'story-stage-changes-badge', {
                    count: changeCount,
                  })}
                </Badge>
              )}
              <Button
                variant={sheetOpen ? 'secondary' : 'outline'}
                size="sm"
                data-toggle-world-sheet="true"
                aria-expanded={sheetOpen}
                aria-label={formatFluentAttribute(
                  l10n,
                  sheetOpen ? 'story-stage-world-sheet-close' : 'story-stage-world-sheet-open',
                  'aria-label',
                )}
                title={formatFluentAttribute(
                  l10n,
                  sheetOpen ? 'story-stage-world-sheet-close' : 'story-stage-world-sheet-open',
                  'title',
                )}
                onClick={() => setSheetOpen((prev) => !prev)}
              >
                <Activity className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'story-stage-world-sheet-toggle')}</span>
                {sheetOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </Button>
            </div>
          )}
        </div>

        {/* Keep session-scoped extensionsSlot mounted inside the stage; reveal full World Sheet when expanded */}
        <div
          data-story-world-sheet="true"
          className={cn(
            'max-h-[42vh] space-y-3 overflow-y-auto rounded-xl border border-border-subtle bg-surface-panel p-3',
            !sheetOpen && 'hidden',
          )}
        >
          {parts.extensionsSlot !== undefined && (
            <section
              data-story-extensions="true"
              className={cn('space-y-2', !hasHudSurfaces && 'empty:hidden')}
            >
              {hasHudSurfaces && (
                <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
                  <Layers className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'story-stage-hud-heading')}</span>
                </div>
              )}
              {parts.extensionsSlot}
            </section>
          )}

          {(hasState || data.hasStateTracking) && (
            <section className="space-y-2" data-story-world-state="true">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
                  <Activity className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'story-stage-state-heading')}</span>
                </div>
                {changeCount > 0 && (
                  <Button variant="ghost" size="sm" onClick={actions.clearHighlights}>
                    {formatFluentMessage(l10n, 'story-stage-clear-highlights')}
                  </Button>
                )}
              </div>

              {hasState ? (
                renderStateEntries(
                  data.worldState.publicState,
                  data.worldState.contract?.fields,
                  '',
                  nodeContext,
                  true,
                )
              ) : (
                <p className="rounded-lg border border-border-subtle bg-surface-canvas p-3 text-xs text-fg-muted">
                  {formatFluentMessage(l10n, 'story-stage-state-awaiting')}
                </p>
              )}
            </section>
          )}

          {hasPendingActions && (
            <Card
              data-story-pending-actions="true"
              className="border-border-subtle bg-surface-canvas"
            >
              <CardHeader className="p-2.5 pb-1">
                <CardTitle className="text-xs">
                  {formatFluentMessage(l10n, 'story-stage-pending-heading')}
                </CardTitle>
              </CardHeader>
              <CardContent className="px-2.5 pb-2.5">
                <ul className="space-y-1 text-xs text-fg-secondary">
                  {data.worldState.pendingSummaries.map((summary, idx) => (
                    <li key={`pending-${idx}`} className="rounded bg-surface-panel px-2 py-1">
                      {summary}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  ) : null;

  if (isConfiguredSidebar && !effectiveStageOverrideClassic && data.sandboxUi !== undefined) {
    return (
      <div
        data-default-story-renderer="true"
        data-story-stage-mode="sidebar"
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-canvas md:flex-row"
      >
        {customStageFloatingAlert}
        {/* Left Side-Docked Full-Height Custom Companion Panel */}
        {sidebarCollapsed ? (
          <div
            data-story-sidebar-collapsed="true"
            className="flex shrink-0 items-center justify-center border-b border-border-subtle bg-surface-panel px-2 py-1.5 md:h-full md:w-10 md:flex-col md:justify-start md:border-r md:border-b-0 md:px-1 md:py-2"
          >
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 shrink-0"
              data-toggle-story-sidebar="true"
              aria-label={formatFluentAttribute(
                l10n,
                'story-stage-sidebar-expand-btn',
                'aria-label',
              )}
              title={formatFluentAttribute(l10n, 'story-stage-sidebar-expand-btn', 'title')}
              onClick={() => setSidebarCollapsed(false)}
            >
              <PanelLeftOpen className="h-4 w-4 text-accent-primary" aria-hidden="true" />
            </Button>
          </div>
        ) : (
          <div
            data-story-sidebar-pane="true"
            className="flex h-[300px] w-full shrink-0 flex-col border-b border-border-subtle md:h-full md:w-[380px] md:border-r md:border-b-0 lg:w-[430px] xl:w-[480px]"
          >
            <SandboxUiFrame
              surface={data.sandboxUi}
              layoutMode="sidebar"
              publicWorldState={data.worldState.publicState}
              turn={currentTurn}
              actors={data.characters}
              turns={sandboxTurns}
              generatedImages={data.conversation.generatedImages}
              isStreaming={data.conversation.isStreaming}
              {...(data.worldTitle !== undefined ? { worldTitle: data.worldTitle } : {})}
              onLocalAction={actions.submitLocalAction}
              onSendPrompt={(prompt) => {
                void actions.sendTurn(prompt);
              }}
              onCancelTurn={() => {
                void actions.cancelTurn();
              }}
              onRegenerateTurn={(turn) => {
                void actions.regenerateTurn(turn);
              }}
              {...(onGenerateImage !== undefined ? { onGenerateImage } : {})}
              {...(effectiveOnRegenerateImage !== undefined
                ? { onRegenerateImage: effectiveOnRegenerateImage }
                : {})}
              headerActions={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 shrink-0"
                  data-toggle-story-sidebar="true"
                  aria-label={formatFluentAttribute(
                    l10n,
                    'story-stage-sidebar-collapse-btn',
                    'aria-label',
                  )}
                  title={formatFluentAttribute(l10n, 'story-stage-sidebar-collapse-btn', 'title')}
                  onClick={() => setSidebarCollapsed(true)}
                >
                  <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              }
            />
          </div>
        )}

        {/* Right Native Narrative Stream & Composer Column */}
        <div
          data-story-narrative-pane="true"
          className="flex min-h-0 min-w-[320px] flex-1 flex-col overflow-hidden"
        >
          {streamErrorBanner}
          {inStageHudDeck}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {parts.conversationStream}
          </div>
          {parts.composer}
        </div>
      </div>
    );
  }

  return (
    <div
      data-default-story-renderer="true"
      data-story-stage-mode={!effectiveStageOverrideClassic && isConfiguredHud ? 'hud' : 'classic'}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-canvas"
    >
      {streamErrorBanner}

      {isConfiguredStage && effectiveStageOverrideClassic && !isControlledStageOverride && (
        <div
          data-story-stage-return-bar="true"
          className="shrink-0 border-b border-border-subtle bg-surface-elevated/70 px-4 py-1.5"
        >
          <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-fg-secondary">
              {formatFluentMessage(l10n, 'story-stage-classic-override-hint')}
            </span>
            <Button
              variant="secondary"
              size="sm"
              className="h-7 px-2.5 text-xs"
              data-return-custom-stage="true"
              onClick={handleToggleStageClassic}
            >
              <Maximize2 className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'story-stage-return-stage-btn')}</span>
            </Button>
          </div>
        </div>
      )}

      {inStageHudDeck}

      {/* Tier-1 Cross-Origin-Isolated Story UI Sandbox (`sandboxUiSnapshot`, compact top HUD mode) */}
      {isConfiguredHud && !effectiveStageOverrideClassic && data.sandboxUi !== undefined && (
        <div className="shrink-0 border-b border-border-subtle bg-surface-canvas px-4 py-2.5">
          <div className="mx-auto w-full max-w-4xl">
            <SandboxUiFrame
              surface={data.sandboxUi}
              layoutMode="hud"
              publicWorldState={data.worldState.publicState}
              turn={currentTurn}
              actors={data.characters}
              turns={sandboxTurns}
              generatedImages={data.conversation.generatedImages}
              isStreaming={data.conversation.isStreaming}
              {...(data.worldTitle !== undefined ? { worldTitle: data.worldTitle } : {})}
              onLocalAction={actions.submitLocalAction}
              onSendPrompt={(prompt) => {
                void actions.sendTurn(prompt);
              }}
              onCancelTurn={() => {
                void actions.cancelTurn();
              }}
              onRegenerateTurn={(turn) => {
                void actions.regenerateTurn(turn);
              }}
              {...(onGenerateImage !== undefined ? { onGenerateImage } : {})}
              {...(effectiveOnRegenerateImage !== undefined
                ? { onRegenerateImage: effectiveOnRegenerateImage }
                : {})}
            />
          </div>
        </div>
      )}

      {/* Unified Narrative Conversation Stream + Bottom Player Composer */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {parts.conversationStream}
      </div>
      {parts.composer}
    </div>
  );
}
