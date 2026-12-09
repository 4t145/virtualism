import { useLocalization } from '@fluent/react';
import type {
  LayerId,
  LayerProvenanceEntry,
  LayerTriggerPatch,
  ResolvedLayerTrigger,
} from '@virtualism/shared';
import { Pencil, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button, Input, Textarea } from '../../../shared/ui.ts';
import type { TriggerDiffEntry } from '../model/tree-diff.ts';
import { ProvenanceBadge } from './provenance-badge.tsx';
import { TriggerInlineDiff } from './text-diff-block.tsx';

export interface TriggerCardProps {
  readonly trigger: ResolvedLayerTrigger;
  readonly provenance?: LayerProvenanceEntry;
  readonly triggerDiff?: TriggerDiffEntry;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onSavePatch: (triggerId: string, patch: Readonly<LayerTriggerPatch>) => void;
  readonly onSuppress: (triggerId: string) => void;
}

export function TriggerCard({
  trigger,
  provenance,
  triggerDiff,
  layerTitles,
  onSavePatch,
  onSuppress,
}: TriggerCardProps) {
  const { l10n } = useLocalization();
  const [editing, setEditing] = useState(false);
  const [draftContent, setDraftContent] = useState(trigger.content);
  const [draftGuard, setDraftGuard] = useState(trigger.guard ?? '');
  const [draftCue, setDraftCue] = useState(trigger.cue ?? '');
  const [draftAnchors, setDraftAnchors] = useState(trigger.anchors.join(', '));

  useEffect(() => {
    if (!editing) {
      setDraftContent(trigger.content);
      setDraftGuard(trigger.guard ?? '');
      setDraftCue(trigger.cue ?? '');
      setDraftAnchors(trigger.anchors.join(', '));
    }
  }, [trigger, editing]);

  const handleSave = (): void => {
    const anchors = draftAnchors
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    const trimmedGuard = draftGuard.trim();
    const trimmedCue = draftCue.trim();
    onSavePatch(trigger.id, {
      content: draftContent,
      guard: trimmedGuard.length > 0 ? trimmedGuard : null,
      cue: trimmedCue.length > 0 ? trimmedCue : null,
      anchors,
      channel: trigger.channel,
    });
    setEditing(false);
  };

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
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            aria-label={formatFluentMessage(l10n, 'common-action-edit')}
            onClick={() => setEditing(true)}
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

      {!editing && triggerDiff !== undefined && triggerDiff.status === 'modified' && (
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

      {trigger.cue !== undefined && !editing && (
        <p className="rounded bg-surface-panel/70 px-2 py-1 text-[11px] italic text-fg-muted">
          {formatFluentMessage(l10n, 'lanes-trigger-cue-preview', { cue: trigger.cue })}
        </p>
      )}

      {editing ? (
        <div className="space-y-2 border-t border-border-subtle pt-2">
          <Input
            value={draftGuard}
            onChange={(event) => setDraftGuard(event.target.value)}
            placeholder={formatFluentAttribute(l10n, 'lanes-trigger-guard-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'lanes-trigger-guard-input', 'aria-label')}
          />
          <Input
            value={draftAnchors}
            onChange={(event) => setDraftAnchors(event.target.value)}
            placeholder={formatFluentAttribute(l10n, 'lanes-trigger-anchors-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'lanes-trigger-anchors-input', 'aria-label')}
          />
          <Input
            value={draftCue}
            onChange={(event) => setDraftCue(event.target.value)}
            placeholder={formatFluentAttribute(l10n, 'lanes-trigger-cue-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'lanes-trigger-cue-input', 'aria-label')}
          />
          <Textarea
            value={draftContent}
            onChange={(event) => setDraftContent(event.target.value)}
            aria-label={trigger.id}
            rows={3}
          />
          <div className="flex justify-end gap-1.5">
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              {formatFluentMessage(l10n, 'common-action-cancel')}
            </Button>
            <Button variant="default" size="sm" onClick={handleSave}>
              {formatFluentMessage(l10n, 'common-action-save')}
            </Button>
          </div>
        </div>
      ) : (
        <p className="line-clamp-4 whitespace-pre-wrap text-fg-secondary">{trigger.content}</p>
      )}
    </div>
  );
}
