import { useLocalization } from '@fluent/react';
import type { LayerId, LayerProvenanceEntry, ResolvedLayerSection } from '@virtualism/shared';
import { Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button } from '../../../shared/ui.ts';
import type { SectionDiffEntry } from '../model/tree-diff.ts';
import { ExpandablePromptBody } from './expandable-prompt-body.tsx';
import { ProvenanceBadge } from './provenance-badge.tsx';
import { SectionInlineDiff } from './text-diff-block.tsx';

export interface SectionCardProps {
  readonly section: ResolvedLayerSection;
  readonly provenance?: LayerProvenanceEntry;
  readonly sectionDiff?: SectionDiffEntry;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly canRevertSelf?: boolean;
  readonly onEdit: (section: ResolvedLayerSection) => void;
  readonly onSuppress: (sectionId: string) => void;
  readonly onRevertSelf?: (sectionId: string) => void;
}

export function SectionCard({
  section,
  provenance,
  sectionDiff,
  layerTitles,
  canRevertSelf = false,
  onEdit,
  onSuppress,
  onRevertSelf,
}: SectionCardProps) {
  const { l10n } = useLocalization();

  return (
    <div
      data-section-card={section.id}
      className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface-canvas p-3 text-xs shadow-xs"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate font-mono font-semibold text-fg-primary">
              {section.title ?? section.id}
            </span>
            <Badge variant="muted" className="font-mono text-[10px]">
              #{section.order}
            </Badge>
            {section.actor !== undefined && (
              <Badge variant="accent" className="font-mono text-[10px]">
                {section.actor}
              </Badge>
            )}
          </div>
          {section.title !== undefined && section.title !== section.id && (
            <div className="truncate font-mono text-[11px] text-fg-muted">{section.id}</div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {canRevertSelf && onRevertSelf !== undefined && (
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              data-revert-section={section.id}
              aria-label={formatFluentAttribute(l10n, 'lanes-section-revert-self', 'aria-label')}
              title={formatFluentAttribute(l10n, 'lanes-section-revert-self', 'title')}
              onClick={() => onRevertSelf(section.id)}
            >
              <RotateCcw className="h-3 w-3 text-accent-primary" aria-hidden="true" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            aria-label={formatFluentMessage(l10n, 'common-action-edit')}
            onClick={() => onEdit(section)}
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            aria-label={formatFluentAttribute(l10n, 'lanes-section-suppress', 'aria-label')}
            title={formatFluentAttribute(l10n, 'lanes-section-suppress', 'title')}
            onClick={() => onSuppress(section.id)}
          >
            <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <ProvenanceBadge entry={provenance} {...(layerTitles !== undefined ? { layerTitles } : {})} />

      {sectionDiff !== undefined && sectionDiff.status === 'modified' && (
        <SectionInlineDiff
          diff={sectionDiff}
          {...(layerTitles !== undefined ? { layerTitles } : {})}
        />
      )}

      <ExpandablePromptBody content={section.content} />
    </div>
  );
}
