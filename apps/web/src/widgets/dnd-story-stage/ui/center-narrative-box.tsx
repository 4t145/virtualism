import { useLocalization } from '@fluent/react';
import { type CharacterDef, isPlainObject, type SessionId } from '@virtualism/shared';
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  Dices,
  Eye,
  Feather,
  RotateCcw,
  Sparkles,
  Swords,
} from 'lucide-react';
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { resolveCasAssetUrl } from '../../../shared/rpc-client.ts';
import type { NarrativeTurn, TurnToolInvocation } from '../../../shared/story-ui.ts';
import { Badge, Button, SafeMarkdown, useTavernShell } from '../../../shared/ui.ts';

interface ActorHueStyle extends CSSProperties {
  readonly '--vt-actor-hue'?: string;
}

export interface CenterNarrativeBoxProps {
  readonly sessionId?: SessionId;
  readonly heroName: string;
  readonly turns: readonly NarrativeTurn[];
  readonly characters: Readonly<Record<string, CharacterDef>>;
  readonly isStreaming: boolean;
  readonly pendingSummaries: readonly string[];
  readonly onOpenCustomInput: () => void;
  readonly onCancelTurn: () => void;
  readonly onRegenerateTurn: (turnNumber: number) => void;
}

function resolvePortrait(
  character: CharacterDef | undefined,
  emotion: string | undefined,
): string | undefined {
  if (character === undefined) {
    return undefined;
  }
  const sprite =
    emotion !== undefined && character.presentation.sprites !== undefined
      ? character.presentation.sprites[emotion]
      : undefined;
  try {
    return resolveCasAssetUrl(sprite ?? character.presentation.avatar);
  } catch {
    return undefined;
  }
}

function renderDiegeticRollPlaque(
  l10n: ReturnType<typeof useLocalization>['l10n'],
  call: TurnToolInvocation,
): ReactNode {
  // Never show internal housekeeping tools (`commit_turn_effects`, `render_a2ui`) inside the RPG story window.
  if (call.name === 'commit_turn_effects' || call.name === 'render_a2ui') {
    return null;
  }

  const res = isPlainObject(call.resultJson) ? call.resultJson : undefined;
  if (res === undefined) {
    if (call.status === 'running') {
      return (
        <div
          key={call.callId}
          className="flex items-center gap-2 rounded-xl border border-accent-primary/40 bg-accent-primary/10 px-3 py-2 text-xs text-accent-primary"
        >
          <Dices className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'dnd-roll-running')}</span>
        </div>
      );
    }
    return null;
  }

  const mechanicId = typeof res['mechanicId'] === 'string' ? res['mechanicId'] : call.name;

  if (mechanicId === 'dnd_attack_roll') {
    const keptD20 = typeof res['keptD20'] === 'number' ? res['keptD20'] : undefined;
    const toHit = typeof res['toHitTotal'] === 'number' ? res['toHitTotal'] : undefined;
    const targetAc = typeof res['targetAc'] === 'number' ? res['targetAc'] : undefined;
    const weapon =
      typeof res['weaponOrSpell'] === 'string'
        ? res['weaponOrSpell']
        : formatFluentMessage(l10n, 'dnd-act-weapon-default');
    const hitOutcome = typeof res['hitOutcome'] === 'string' ? res['hitOutcome'] : 'miss';
    const damageTotal = typeof res['damageTotal'] === 'number' ? res['damageTotal'] : 0;

    if (keptD20 === undefined || toHit === undefined || targetAc === undefined) {
      return null;
    }

    const outcomeBadge =
      hitOutcome === 'critical_hit' ? (
        <Badge variant="accent">{formatFluentMessage(l10n, 'dnd-roll-outcome-crit-hit')}</Badge>
      ) : hitOutcome === 'hit' ? (
        <Badge variant="success">{formatFluentMessage(l10n, 'dnd-roll-outcome-hit')}</Badge>
      ) : hitOutcome === 'critical_miss' ? (
        <Badge variant="danger">{formatFluentMessage(l10n, 'dnd-roll-outcome-crit-miss')}</Badge>
      ) : (
        <Badge variant="muted">{formatFluentMessage(l10n, 'dnd-roll-outcome-miss')}</Badge>
      );

    return (
      <div
        key={call.callId}
        data-dnd-scene-roll="attack"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-strong bg-surface-canvas/90 px-3.5 py-2 text-xs shadow-xs"
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-7 items-center gap-1 rounded-lg border border-accent-primary/40 bg-accent-primary/15 px-2 font-mono font-bold text-accent-primary">
            <Swords className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'dnd-roll-d20-chip', { d20: keptD20 })}</span>
          </div>
          <span className="font-medium text-fg-primary">
            {formatFluentMessage(l10n, 'dnd-roll-attack-summary', {
              weapon,
              toHit,
              ac: targetAc,
            })}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {outcomeBadge}
          {damageTotal > 0 && (
            <Badge variant="warning">
              {formatFluentMessage(l10n, 'dnd-roll-attack-damage', { damage: damageTotal })}
            </Badge>
          )}
        </div>
      </div>
    );
  }

  if (mechanicId === 'dnd_ability_check' || mechanicId === 'dice_check') {
    const keptD20 =
      typeof res['keptD20'] === 'number'
        ? res['keptD20']
        : Array.isArray(res['rolls']) && typeof res['rolls'][0] === 'number'
          ? res['rolls'][0]
          : undefined;
    const total = typeof res['total'] === 'number' ? res['total'] : undefined;
    const dc = typeof res['dc'] === 'number' ? res['dc'] : undefined;
    const skill = typeof res['skill'] === 'string' ? res['skill'] : undefined;
    const ability = typeof res['ability'] === 'string' ? res['ability'] : undefined;
    const outcome = typeof res['outcome'] === 'string' ? res['outcome'] : undefined;

    if (total === undefined) {
      return null;
    }

    const label =
      skill ?? (ability !== undefined ? formatFluentMessage(l10n, `dnd-ability-${ability}`) : '—');

    const outcomeBadge =
      outcome === 'critical_success' ? (
        <Badge variant="accent">{formatFluentMessage(l10n, 'dnd-roll-outcome-crit-success')}</Badge>
      ) : outcome === 'success' ? (
        <Badge variant="success">{formatFluentMessage(l10n, 'dnd-roll-outcome-success')}</Badge>
      ) : outcome === 'critical_failure' ? (
        <Badge variant="danger">{formatFluentMessage(l10n, 'dnd-roll-outcome-crit-fail')}</Badge>
      ) : outcome === 'failure' ? (
        <Badge variant="danger">{formatFluentMessage(l10n, 'dnd-roll-outcome-fail')}</Badge>
      ) : null;

    return (
      <div
        key={call.callId}
        data-dnd-scene-roll="ability"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-strong bg-surface-canvas/90 px-3.5 py-2 text-xs shadow-xs"
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-7 items-center gap-1 rounded-lg border border-accent-primary/40 bg-accent-primary/15 px-2 font-mono font-bold text-accent-primary">
            <Dices className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {keptD20 !== undefined
                ? formatFluentMessage(l10n, 'dnd-roll-d20-chip', { d20: keptD20 })
                : total}
            </span>
          </div>
          <span className="font-medium text-fg-primary">
            {formatFluentMessage(l10n, 'dnd-roll-ability-summary', { label, total })}
          </span>
          {dc !== undefined && (
            <span className="font-mono text-fg-muted">
              {formatFluentMessage(l10n, 'dnd-roll-ability-dc', { dc })}
            </span>
          )}
        </div>
        {outcomeBadge}
      </div>
    );
  }

  if (mechanicId === 'reveal_secret' && res['unlocked'] === true) {
    const secretText =
      typeof res['value'] === 'string' && res['value'].trim().length > 0
        ? res['value'].trim()
        : typeof res['secretPath'] === 'string'
          ? res['secretPath']
          : '';
    return (
      <div
        key={call.callId}
        data-dnd-scene-roll="secret"
        className="flex items-center gap-2 rounded-xl border border-status-success/40 bg-status-success/10 px-3.5 py-2 text-xs text-status-success"
      >
        <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="font-medium">
          {formatFluentMessage(l10n, 'dnd-roll-secret-unlocked', { secret: secretText })}
        </span>
      </div>
    );
  }

  return null;
}

/**
 * Center-Screen RPG Narrative & Dialogue Window (`data-dnd-center-narrative-box="true"`).
 * Positioned in the middle of the game viewport, presenting the active scene's dice rolls,
 * DM chronicle prose, character portrait dialogue boxes, and contextual A2UI choices
 * with `◄ / ►` scene stepping—never a sprawling chat-app feed.
 */
export function CenterNarrativeBox({
  sessionId,
  heroName,
  turns,
  characters,
  isStreaming,
  pendingSummaries,
  onOpenCustomInput,
  onCancelTurn,
  onRegenerateTurn,
}: CenterNarrativeBoxProps) {
  const { l10n } = useLocalization();
  const { renderSlot } = useTavernShell();

  const [selectedIndex, setSelectedIndex] = useState<number>(() => Math.max(0, turns.length - 1));
  const prevTurnCountRef = useRef<number>(turns.length);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  // Automatically jump to the newest scene whenever a new turn begins or session reloads.
  useEffect(() => {
    if (turns.length !== prevTurnCountRef.current) {
      setSelectedIndex(Math.max(0, turns.length - 1));
      prevTurnCountRef.current = turns.length;
    }
  }, [turns.length]);

  const clampedIndex = Math.max(0, Math.min(turns.length - 1, selectedIndex));
  const activeTurn = turns[clampedIndex];
  const isLatestScene = clampedIndex >= turns.length - 1;

  // Keep streaming prose scrolled cleanly inside the center narrative box.
  const latestTextLength = activeTurn?.segments.reduce((acc, s) => acc + s.markdown.length, 0) ?? 0;
  useEffect(() => {
    if (isStreaming && isLatestScene && scrollBodyRef.current !== null) {
      scrollBodyRef.current.scrollTop = scrollBodyRef.current.scrollHeight;
    }
  }, [isStreaming, isLatestScene, latestTextLength]);

  if (turns.length === 0 || activeTurn === undefined) {
    return (
      <div
        data-dnd-center-narrative-box="true"
        className="mx-auto my-auto flex w-full max-w-2xl flex-col items-center justify-center gap-4 rounded-2xl border-2 border-border-strong bg-surface-panel/95 p-8 text-center shadow-lg backdrop-blur-md"
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-accent-primary/40 bg-accent-primary/15 text-accent-primary">
          <Compass className="h-6 w-6" aria-hidden="true" />
        </div>
        <div className="space-y-1.5">
          <h3 className="text-base font-bold text-fg-primary">
            {formatFluentMessage(l10n, 'dnd-scene-empty-title')}
          </h3>
          <p className="max-w-md text-xs leading-relaxed text-fg-secondary">
            {formatFluentMessage(l10n, 'dnd-scene-empty-desc')}
          </p>
        </div>
        <Button variant="default" size="sm" onClick={onOpenCustomInput}>
          <Feather className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'dnd-scene-empty-input-btn')}</span>
        </Button>
      </div>
    );
  }

  const sceneTitle =
    activeTurn.openingTitle ??
    (activeTurn.turn === 0
      ? formatFluentMessage(l10n, 'dnd-scene-prologue')
      : formatFluentMessage(l10n, 'dnd-scene-chapter', { turn: activeTurn.turn }));

  const rollPlaques = activeTurn.toolCalls
    .map((call) => renderDiegeticRollPlaque(l10n, call))
    .filter((node): node is NonNullable<ReactNode> => node !== null && node !== undefined);

  return (
    <div
      data-dnd-center-narrative-box="true"
      className="mx-auto my-auto flex max-h-full w-full max-w-3xl flex-col overflow-hidden rounded-2xl border-2 border-border-strong bg-surface-panel/95 shadow-xl backdrop-blur-md"
    >
      {/* Top Ornate RPG Scene Header & Stepper */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface-elevated/70 px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
          <span className="truncate text-xs font-bold text-fg-primary">{sceneTitle}</span>
        </div>

        <div className="flex items-center gap-1">
          {!isLatestScene && (
            <Button
              variant="secondary"
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={() => setSelectedIndex(turns.length - 1)}
            >
              {formatFluentMessage(l10n, 'dnd-scene-latest-btn')}
            </Button>
          )}

          {turns.length > 1 && (
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-border-subtle bg-surface-canvas px-1 py-0.5">
              <button
                type="button"
                disabled={clampedIndex <= 0}
                aria-label={formatFluentAttribute(l10n, 'dnd-scene-prev-aria', 'aria-label')}
                title={formatFluentAttribute(l10n, 'dnd-scene-prev-aria', 'title')}
                onClick={() => setSelectedIndex((idx) => Math.max(0, idx - 1))}
                className="rounded p-0.5 text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="px-1.5 font-mono text-[11px] text-fg-muted">
                {formatFluentMessage(l10n, 'dnd-scene-counter', {
                  current: clampedIndex + 1,
                  total: turns.length,
                })}
              </span>
              <button
                type="button"
                disabled={clampedIndex >= turns.length - 1}
                aria-label={formatFluentAttribute(l10n, 'dnd-scene-next-aria', 'aria-label')}
                title={formatFluentAttribute(l10n, 'dnd-scene-next-aria', 'title')}
                onClick={() => setSelectedIndex((idx) => Math.min(turns.length - 1, idx + 1))}
                className="rounded p-0.5 text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {activeTurn.turn > 0 && !isStreaming && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              aria-label={formatFluentAttribute(l10n, 'dnd-scene-reroll-aria', 'aria-label')}
              title={formatFluentAttribute(l10n, 'dnd-scene-reroll-aria', 'title')}
              onClick={() => onRegenerateTurn(activeTurn.turn)}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {/* Scrollable Inner RPG Dialogue & Narration Viewport */}
      <div ref={scrollBodyRef} className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
        {/* Hero's Declared Action Callout for This Scene */}
        {activeTurn.userText !== undefined && activeTurn.userText.trim().length > 0 && (
          <div className="rounded-xl border border-accent-primary/35 bg-accent-primary/10 px-3.5 py-2.5">
            <div className="mb-0.5 flex items-center gap-1.5 text-[11px] font-semibold text-accent-primary">
              <Swords className="h-3 w-3" aria-hidden="true" />
              <span>
                {formatFluentMessage(l10n, 'dnd-scene-player-action-label', { name: heroName })}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-fg-primary">{activeTurn.userText}</p>
          </div>
        )}

        {/* Diegetic D20 Dice Roll Plaques */}
        {rollPlaques.length > 0 && <div className="space-y-2">{rollPlaques}</div>}

        {/* DM Narration & Character Portrait Dialogue Boxes */}
        {activeTurn.segments.map((segment) => {
          if (segment.kind === 'narration') {
            return (
              <div
                key={segment.id}
                className="rounded-xl border border-border-subtle bg-surface-canvas/75 px-4 py-3 text-sm leading-relaxed text-fg-primary"
              >
                <SafeMarkdown content={segment.markdown} />
              </div>
            );
          }

          const speaker = characters[segment.characterId];
          const displayName = speaker?.name ?? segment.characterId;
          const emotion = segment.attributes['emotion'];
          const portraitUrl = resolvePortrait(speaker, emotion);
          const hueStyle: ActorHueStyle | undefined =
            speaker?.presentation.accentHue !== undefined
              ? { '--vt-actor-hue': String(speaker.presentation.accentHue) }
              : undefined;
          const initial = displayName.trim().slice(0, 1).toUpperCase() || '?';

          return (
            <div
              key={segment.id}
              style={hueStyle}
              className="flex items-start gap-3.5 rounded-xl border border-border-strong bg-surface-elevated/85 p-3.5 shadow-xs"
            >
              <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border-2 border-actor-accent bg-surface-canvas text-sm font-bold text-fg-primary">
                {portraitUrl !== undefined ? (
                  <img
                    src={portraitUrl}
                    alt={formatFluentMessage(l10n, 'dnd-companion-avatar-alt', {
                      name: displayName,
                    })}
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <span>{initial}</span>
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-actor-accent">{displayName}</span>
                  {emotion !== undefined && emotion.length > 0 && (
                    <Badge variant="muted" className="text-[10px]">
                      {emotion}
                    </Badge>
                  )}
                  {!segment.closed && (
                    <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-actor-accent" />
                  )}
                </div>
                <div className="text-sm leading-relaxed text-fg-primary">
                  <SafeMarkdown content={segment.markdown} />
                </div>
              </div>
            </div>
          );
        })}

        {/* Multi-Actor Room Transcript Fallback (if a D&D recipe runs in multi-agent mode) */}
        {activeTurn.roomEntries.length > 0 && (
          <div className="space-y-2">
            {activeTurn.roomEntries.map((entry) => (
              <div
                key={`room-${entry.roomSeq}`}
                className="rounded-xl border border-border-subtle bg-surface-canvas/85 px-3.5 py-2.5 text-sm text-fg-primary"
              >
                <div className="mb-1 text-xs font-bold text-accent-primary">{entry.speakerId}</div>
                <SafeMarkdown content={entry.markdown} />
              </div>
            ))}
          </div>
        )}

        {/* Contextual DM Inline Tactical Choice Cards (A2UI slot="inline" for this scene) */}
        {sessionId !== undefined && (
          <div data-dnd-scene-inline-choices="true" className="empty:hidden pt-1">
            {renderSlot('tavern.message.inline', { turn: activeTurn.turn })}
          </div>
        )}

        {/* Live DM Streaming Indicator */}
        {isStreaming && isLatestScene && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-accent-primary/35 bg-accent-primary/10 px-3.5 py-2 text-xs">
            <div className="flex items-center gap-2 text-accent-primary">
              <Dices className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'dnd-scene-dm-streaming')}</span>
            </div>
            <Button variant="ghost" size="sm" className="h-6 px-2" onClick={onCancelTurn}>
              {formatFluentMessage(l10n, 'dnd-scene-cancel-btn')}
            </Button>
          </div>
        )}
      </div>

      {/* Queued Instant Action Footer Toast (e.g. Quaffed Healing Potion +7 HP) */}
      {isLatestScene && pendingSummaries.length > 0 && (
        <div
          data-dnd-queued-actions="true"
          className="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-status-success/35 bg-status-success/10 px-4 py-1.5 text-xs"
        >
          {pendingSummaries.map((summary, idx) => (
            <Badge key={`queued-${idx}`} variant="success">
              {formatFluentMessage(l10n, 'dnd-stage-queued-toast', { summary })}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}
