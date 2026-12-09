import { useLocalization } from '@fluent/react';
import type { CharacterDef, JsonObject, JsonValue, StateFieldSchema } from '@virtualism/shared';
import { Activity, Layers, Sparkles, Users } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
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
  try {
    return resolveCasAssetUrl(character.presentation.avatar);
  } catch {
    return undefined;
  }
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

/**
 * Built-in default Story UI Renderer (`builtin:default`).
 * Renders strictly diegetic in-story data (cast, interactive HUD extensions,
 * world/character state with `$delta` highlights, and queued story actions).
 * Third-party plugins can replace this renderer globally or conditionally via
 * `ctx.tavernStoryUI.registerRenderer(...)`.
 */
export function DefaultStoryRenderer({ data, actions, extensionsSlot }: StoryRendererProps) {
  const { l10n } = useLocalization();

  if (data.sessionId === undefined) {
    return (
      <p
        data-story-no-session="true"
        className="rounded-lg border border-border-subtle bg-surface-canvas p-4 text-center text-xs text-fg-muted"
      >
        {formatFluentMessage(l10n, 'story-stage-no-session')}
      </p>
    );
  }

  const characterList = Object.values(data.characters);
  const changeCount = Object.keys(data.worldState.recentChanges).length;
  const hasState = Object.keys(data.worldState.publicState).length > 0;

  const nodeContext: RenderNodeContext = {
    rootState: data.worldState.publicState,
    changes: data.worldState.recentChanges,
    addedLabel: formatFluentMessage(l10n, 'story-stage-change-added'),
    removedLabel: formatFluentMessage(l10n, 'story-stage-change-removed'),
    modifiedLabel: formatFluentMessage(l10n, 'story-stage-change-modified'),
  };

  return (
    <div className="space-y-4" data-default-story-renderer="true">
      {characterList.length > 0 && (
        <section className="space-y-2" data-story-cast="true">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
              <Users className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'story-stage-cast-heading')}</span>
            </div>
            {data.mode === 'multi-agent' && (
              <Badge variant="muted">
                {formatFluentMessage(l10n, 'story-stage-multi-actor-chip')}
              </Badge>
            )}
          </div>
          <div className="space-y-1.5">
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
                  className="flex items-center gap-2.5 rounded-lg border border-border-subtle bg-surface-canvas px-2.5 py-2"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-actor-accent bg-surface-elevated text-xs font-semibold text-fg-primary">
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
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-fg-primary">
                      {character.name}
                    </div>
                    {character.persona.speechStyle !== undefined &&
                      character.persona.speechStyle.trim().length > 0 && (
                        <div className="truncate text-[11px] text-fg-muted">
                          {character.persona.speechStyle}
                        </div>
                      )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {extensionsSlot !== undefined && (
        <section className="space-y-2" data-story-extensions="true">
          {data.hudSurfaces.length > 0 && (
            <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
              <Layers className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'story-stage-hud-heading')}</span>
            </div>
          )}
          {extensionsSlot}
        </section>
      )}

      <section className="space-y-2.5" data-story-world-state="true">
        {(hasState || data.hasStateTracking) && (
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
        )}

        {hasState ? (
          renderStateEntries(
            data.worldState.publicState,
            data.worldState.contract?.fields,
            '',
            nodeContext,
          )
        ) : data.hasStateTracking ? (
          <p className="rounded-lg border border-border-subtle bg-surface-canvas p-3.5 text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'story-stage-state-awaiting')}
          </p>
        ) : (
          <Card data-zero-state-card="true" className="border-border-subtle bg-surface-canvas">
            <CardHeader className="p-3.5 pb-1.5">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-accent-primary" aria-hidden="true" />
                <CardTitle className="text-xs font-semibold text-fg-primary">
                  {formatFluentMessage(l10n, 'story-stage-zero-state-title')}
                </CardTitle>
              </div>
            </CardHeader>
            <CardContent className="px-3.5 pb-3.5 text-xs text-fg-secondary">
              <p>{formatFluentMessage(l10n, 'story-stage-zero-state-desc')}</p>
            </CardContent>
          </Card>
        )}
      </section>

      {data.worldState.pendingSummaries.length > 0 && (
        <Card data-story-pending-actions="true" className="border-border-subtle bg-surface-canvas">
          <CardHeader className="p-3 pb-1.5">
            <CardTitle className="text-xs">
              {formatFluentMessage(l10n, 'story-stage-pending-heading')}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3">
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
  );
}
