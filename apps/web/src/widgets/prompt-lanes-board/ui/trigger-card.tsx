import { useLocalization } from '@fluent/react';
import {
  formatTriggerMention,
  type LayerId,
  type LayerProvenanceEntry,
  type ResolvedLayerTrigger,
} from '@virtualism/shared';
import { Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button } from '../../../shared/ui.ts';
import type { TriggerDiffEntry } from '../model/tree-diff.ts';
import { AiReferenceButton } from './ai-reference-button.tsx';
import { ExpandablePromptBody } from './expandable-prompt-body.tsx';
import { ProvenanceBadge } from './provenance-badge.tsx';
import { TriggerInlineDiff } from './text-diff-block.tsx';

export interface TriggerCardProps {
  readonly trigger: ResolvedLayerTrigger;
  readonly layerId?: LayerId;
  readonly provenance?: LayerProvenanceEntry;
  readonly triggerDiff?: TriggerDiffEntry;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly canRevertSelf?: boolean;
  readonly onEdit: (trigger: ResolvedLayerTrigger) => void;
  readonly onSuppress: (triggerId: string) => void;
  readonly onRevertSelf?: (triggerId: string) => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

export function TriggerCard({
  trigger,
  layerId,
  provenance,
  triggerDiff,
  layerTitles,
  canRevertSelf = false,
  onEdit,
  onSuppress,
  onRevertSelf,
  onReferenceInAiChat,
}: TriggerCardProps) {
  const { l10n } = useLocalization();

  return (
    <div
      data-trigger-card={trigger.id}
      className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface-canvas p-3 text-xs shadow-xs"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="truncate font-mono font-semibold text-fg-primary">{trigger.id}</span>
          <Badge variant={trigger.channel === 'rule' ? 'warning' : 'accent'}>
            {formatFluentMessage(
              l10n,
              trigger.channel === 'rule'
                ? 'lanes-trigger-channel-rule'
                : 'lanes-trigger-channel-lore',
            )}
          </Badge>
          {trigger.actor !== undefined && (
            <Badge variant="muted" className="font-mono text-[10px]">
              {trigger.actor}
            </Badge>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {onReferenceInAiChat !== undefined && (
            <AiReferenceButton
              mention={formatTriggerMention(trigger.id, provenance?.winningLayerId ?? layerId)}
              onReference={onReferenceInAiChat}
            />
          )}
          {canRevertSelf && onRevertSelf !== undefined && (
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              data-revert-trigger={trigger.id}
              aria-label={formatFluentAttribute(l10n, 'lanes-trigger-revert-self', 'aria-label')}
              title={formatFluentAttribute(l10n, 'lanes-trigger-revert-self', 'title')}
              onClick={() => onRevertSelf(trigger.id)}
            >
              <RotateCcw className="h-3 w-3 text-accent-primary" aria-hidden="true" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            aria-label={formatFluentMessage(l10n, 'common-action-edit')}
            onClick={() => onEdit(trigger)}
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            aria-label={formatFluentAttribute(l10n, 'lanes-trigger-suppress', 'aria-label')}
            title={formatFluentAttribute(l10n, 'lanes-trigger-suppress', 'title')}
            onClick={() => onSuppress(trigger.id)}
          >
            <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <ProvenanceBadge entry={provenance} {...(layerTitles !== undefined ? { layerTitles } : {})} />

      {triggerDiff !== undefined && triggerDiff.status === 'modified' && (
        <TriggerInlineDiff
          diff={triggerDiff}
          {...(layerTitles !== undefined ? { layerTitles } : {})}
        />
      )}

      <div className="flex flex-wrap gap-1">
        {trigger.guard !== undefined && (
          <Badge variant="warning" className="font-mono text-[11px]">
            {formatFluentMessage(l10n, 'lanes-tier2-when-badge', { when: trigger.guard })}
          </Badge>
        )}
        {trigger.anchors.length > 0 && (
          <Badge variant="muted">
            {formatFluentMessage(l10n, 'lanes-tier2-keywords-badge', {
              keywords: trigger.anchors.join(', '),
            })}
          </Badge>
        )}
        {trigger.lifecycle?.stickyTurns !== undefined && (
          <Badge variant="accent">
            {formatFluentMessage(l10n, 'lanes-tier2-sticky-badge', {
              sticky: trigger.lifecycle.stickyTurns,
            })}
          </Badge>
        )}
        {trigger.lifecycle?.cooldownTurns !== undefined && (
          <Badge variant="muted">
            {formatFluentMessage(l10n, 'lanes-tier2-cooldown-badge', {
              cooldown: trigger.lifecycle.cooldownTurns,
            })}
          </Badge>
        )}
      </div>

      {trigger.cue !== undefined && (
        <p className="rounded bg-surface-panel/70 px-2 py-1 text-[11px] italic text-fg-muted">
          {formatFluentMessage(l10n, 'lanes-trigger-cue-preview', { cue: trigger.cue })}
        </p>
      )}

      <ExpandablePromptBody content={trigger.content} />
    </div>
  );
}
