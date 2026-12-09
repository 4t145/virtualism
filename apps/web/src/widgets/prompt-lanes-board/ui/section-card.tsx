import { useLocalization } from '@fluent/react';
import type {
  LayerId,
  LayerProvenanceEntry,
  LayerSectionMode,
  ResolvedLayerSection,
} from '@virtualism/shared';
import { Pencil, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '../../../shared/ui.ts';
import type { SectionDiffEntry } from '../model/tree-diff.ts';
import { ProvenanceBadge } from './provenance-badge.tsx';
import { SectionInlineDiff } from './text-diff-block.tsx';

export interface SectionCardProps {
  readonly section: ResolvedLayerSection;
  readonly provenance?: LayerProvenanceEntry;
  readonly sectionDiff?: SectionDiffEntry;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onSavePatch: (
    sectionId: string,
    patch: Readonly<{ mode: LayerSectionMode; content: string; title?: string }>,
  ) => boolean;
  readonly onSuppress: (sectionId: string) => void;
}

export function SectionCard({
  section,
  provenance,
  sectionDiff,
  layerTitles,
  onSavePatch,
  onSuppress,
}: SectionCardProps) {
  const { l10n } = useLocalization();
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<LayerSectionMode>('replace');
  const [draftContent, setDraftContent] = useState(section.content);

  useEffect(() => {
    if (!editing) {
      setDraftContent(section.content);
    }
  }, [section.content, editing]);

  const handleOpenEdit = (): void => {
    setMode('replace');
    setDraftContent(section.content);
    setEditing(true);
  };

  const handleModeChange = (nextMode: string): void => {
    if (nextMode === 'replace' || nextMode === 'append' || nextMode === 'prepend') {
      setMode(nextMode);
      if (nextMode === 'replace') {
        setDraftContent(section.content);
      } else {
        setDraftContent('');
      }
    }
  };

  const handleCommit = (): void => {
    const ok = onSavePatch(section.id, {
      mode,
      content: draftContent,
      ...(section.title !== undefined ? { title: section.title } : {}),
    });
    if (ok) {
      setEditing(false);
    }
  };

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
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            aria-label={formatFluentMessage(l10n, 'common-action-edit')}
            onClick={handleOpenEdit}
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

      {!editing && sectionDiff !== undefined && sectionDiff.status === 'modified' && (
        <SectionInlineDiff
          diff={sectionDiff}
          {...(layerTitles !== undefined ? { layerTitles } : {})}
        />
      )}

      {editing ? (
        <div className="space-y-2 border-t border-border-subtle pt-2">
          <div className="flex items-center gap-2">
            <span className="text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-section-mode-label')}
            </span>
            <Select value={mode} onValueChange={handleModeChange}>
              <SelectTrigger
                aria-label={formatFluentMessage(l10n, 'lanes-section-mode-label')}
                className="h-7 w-36 text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="replace">
                  {formatFluentMessage(l10n, 'lanes-prov-action-replace')}
                </SelectItem>
                <SelectItem value="append">
                  {formatFluentMessage(l10n, 'lanes-prov-action-append')}
                </SelectItem>
                <SelectItem value="prepend">
                  {formatFluentMessage(l10n, 'lanes-prov-action-prepend')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Textarea
            value={draftContent}
            onChange={(event) => setDraftContent(event.target.value)}
            aria-label={section.id}
            rows={4}
          />
          <div className="flex justify-end gap-1.5">
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              {formatFluentMessage(l10n, 'common-action-cancel')}
            </Button>
            <Button variant="default" size="sm" onClick={handleCommit}>
              {formatFluentMessage(l10n, 'common-action-save')}
            </Button>
          </div>
        </div>
      ) : (
        <p className="line-clamp-4 whitespace-pre-wrap text-fg-secondary">{section.content}</p>
      )}
    </div>
  );
}
