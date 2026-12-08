import { useLocalization } from '@fluent/react';
import type { JsonObject, JsonValue, SessionId, StateFieldSchema } from '@virtualism/shared';
import { Activity, Gauge, Layers, Sparkles } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import type { StateChangeEntry, WorldStateSnapshot } from '../entities/world-state.ts';
import { formatFluentMessage } from '../shared/i18n.ts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  Progress,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useTavernShell,
} from '../shared/ui.ts';

export type InspectorTabId = 'observability' | 'state' | 'extensions';

export interface StateInspectorWidgetProps {
  readonly sessionId?: SessionId;
  readonly snapshot: WorldStateSnapshot;
  /** True when the session's folded layer stack declares state tracking; false for pure companion chat. */
  readonly hasStateTracking?: boolean;
  /** Conversation Observability panel (`CacheDiagnosticsWidget`) composed by `ChatPage` to uphold FSD. */
  readonly observabilityPanel?: ReactNode;
  readonly onClearHighlights?: () => void;
  readonly className?: string;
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

function renderDeltaBadge(
  change: StateChangeEntry | undefined,
  addedLabel: string,
  removedLabel: string,
): ReactNode {
  if (change === undefined) {
    return null;
  }
  if (change.kind === 'added') {
    return <Badge variant="success">{addedLabel}</Badge>;
  }
  if (change.kind === 'removed') {
    return <Badge variant="danger">{removedLabel}</Badge>;
  }
  if (change.numericDelta !== undefined) {
    const sign = change.numericDelta > 0 ? '+' : '';
    return (
      <Badge variant={change.numericDelta >= 0 ? 'success' : 'danger'}>
        {`${sign}${change.numericDelta}`}
      </Badge>
    );
  }
  return <Badge variant="accent">Δ</Badge>;
}

interface RenderNodeContext {
  readonly rootState: Readonly<JsonObject>;
  readonly changes: Readonly<Record<string, StateChangeEntry>>;
  readonly addedLabel: string;
  readonly removedLabel: string;
}

function renderStateEntries(
  obj: Readonly<Record<string, JsonValue>>,
  fields: Readonly<Record<string, StateFieldSchema>> | undefined,
  pathPrefix: string,
  ctx: RenderNodeContext,
): ReactNode {
  const keys = Object.keys(obj);
  if (keys.length === 0) {
    return null;
  }

  return (
    <div className="space-y-2">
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
                {renderDeltaBadge(change, ctx.addedLabel, ctx.removedLabel)}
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
              'flex flex-col gap-1 rounded-md px-2 py-1.5 text-xs transition-colors',
              highlighted
                ? 'bg-accent-primary/15 ring-1 ring-accent-primary/40'
                : 'bg-surface-panel/60',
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
                {renderDeltaBadge(change, ctx.addedLabel, ctx.removedLabel)}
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

export function StateInspectorWidget({
  sessionId,
  snapshot,
  hasStateTracking,
  observabilityPanel,
  onClearHighlights,
  className,
}: StateInspectorWidgetProps) {
  const { l10n } = useLocalization();
  const { renderSlot } = useTavernShell();

  const changeCount = Object.keys(snapshot.recentChanges).length;
  const hasState = Object.keys(snapshot.publicState).length > 0;
  const isZeroStateSession = !hasState && changeCount === 0 && hasStateTracking !== true;

  const [activeTab, setActiveTab] = useState<InspectorTabId>('observability');

  // When switching to a new session without world state, ensure the inspector lands on Observability.
  useEffect(() => {
    if (sessionId !== undefined && !hasState) {
      setActiveTab('observability');
    }
  }, [sessionId, hasState]);

  const addedLabel = formatFluentMessage(l10n, 'inspector-change-added');
  const removedLabel = formatFluentMessage(l10n, 'inspector-change-removed');

  return (
    <aside
      data-conversation-inspector="true"
      className={cn(
        'flex h-full w-84 shrink-0 flex-col border-l border-border-subtle bg-surface-panel',
        className,
      )}
    >
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-4">
        <div className="flex items-center gap-2">
          <Gauge className="h-4 w-4 text-accent-primary" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-fg-primary">
            {formatFluentMessage(l10n, 'inspector-title')}
          </h2>
        </div>
        {changeCount > 0 ? (
          <Badge variant="accent">
            {formatFluentMessage(l10n, 'inspector-changes-badge', { count: changeCount })}
          </Badge>
        ) : (
          isZeroStateSession &&
          sessionId !== undefined && (
            <Badge variant="muted">{formatFluentMessage(l10n, 'inspector-zero-state-chip')}</Badge>
          )
        )}
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(val) => {
          if (val === 'observability' || val === 'state' || val === 'extensions') {
            setActiveTab(val);
          }
        }}
        className="flex min-h-0 flex-1 flex-col p-3"
      >
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="observability">
            <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'inspector-tab-observability')}</span>
          </TabsTrigger>
          <TabsTrigger value="state">
            <Activity className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'inspector-tab-state')}</span>
          </TabsTrigger>
          <TabsTrigger value="extensions">
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'inspector-tab-extensions')}</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="observability" className="min-h-0 flex-1 overflow-y-auto pr-1">
          {observabilityPanel ?? (
            <p className="rounded-lg border border-border-subtle bg-surface-canvas p-4 text-center text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'inspector-observability-empty')}
            </p>
          )}
        </TabsContent>

        <TabsContent value="state" className="min-h-0 flex-1 overflow-y-auto pr-1">
          <div className="space-y-3">
            {changeCount > 0 && onClearHighlights !== undefined && (
              <div className="flex justify-end">
                <Button variant="ghost" size="sm" onClick={onClearHighlights}>
                  {formatFluentMessage(l10n, 'inspector-clear-highlights')}
                </Button>
              </div>
            )}

            {hasState ? (
              renderStateEntries(snapshot.publicState, snapshot.contract?.fields, '', {
                rootState: snapshot.publicState,
                changes: snapshot.recentChanges,
                addedLabel,
                removedLabel,
              })
            ) : (
              <Card data-zero-state-card="true" className="border-border-subtle bg-surface-canvas">
                <CardHeader className="p-3.5 pb-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-accent-primary" aria-hidden="true" />
                    <CardTitle className="text-xs font-semibold text-fg-primary">
                      {formatFluentMessage(l10n, 'inspector-zero-state-title')}
                    </CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2.5 px-3.5 pb-3.5 text-xs text-fg-secondary">
                  <p>{formatFluentMessage(l10n, 'inspector-zero-state-desc')}</p>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    onClick={() => setActiveTab('observability')}
                  >
                    <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'inspector-zero-state-goto-obs')}</span>
                  </Button>
                </CardContent>
              </Card>
            )}

            {snapshot.pendingSummaries.length > 0 && (
              <Card>
                <CardHeader className="p-3">
                  <CardTitle className="text-xs">
                    {formatFluentMessage(l10n, 'inspector-pending-heading')}
                  </CardTitle>
                </CardHeader>
                <CardContent className="px-3 pb-3">
                  <ul className="space-y-1 text-xs text-fg-secondary">
                    {snapshot.pendingSummaries.map((summary, idx) => (
                      <li key={`pending-${idx}`} className="rounded bg-surface-canvas px-2 py-1">
                        {summary}
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            )}
          </div>
        </TabsContent>

        <TabsContent value="extensions" className="min-h-0 flex-1 overflow-y-auto pr-1">
          <div className="space-y-3">
            {sessionId !== undefined ? (
              renderSlot(
                'tavern.sidebar.right',
                {},
                {
                  fallback: (
                    <p className="rounded-lg border border-border-subtle bg-surface-canvas p-4 text-center text-xs text-fg-muted">
                      {formatFluentMessage(l10n, 'inspector-extensions-empty')}
                    </p>
                  ),
                },
              )
            ) : (
              <p className="rounded-lg border border-border-subtle bg-surface-canvas p-4 text-center text-xs text-fg-muted">
                {formatFluentMessage(l10n, 'inspector-extensions-empty')}
              </p>
            )}
          </div>
        </TabsContent>
      </Tabs>
    </aside>
  );
}
