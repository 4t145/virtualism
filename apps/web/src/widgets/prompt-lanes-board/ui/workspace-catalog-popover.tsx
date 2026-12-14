import { useLocalization } from '@fluent/react';
import type { WorkspaceUnitTemplate } from '@virtualism/shared';
import { Coffee, Dices, FilePlus2, ScrollText, Terminal, X } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from '../../../shared/ui.ts';
import {
  type ExplorerSectionKind,
  StudioExplorerPane,
  type StudioExplorerPaneProps,
} from './studio-explorer-pane.tsx';

export interface WorkspaceCatalogPopoverProps
  extends Omit<
    StudioExplorerPaneProps,
    'layout' | 'requestedSection' | 'requestedSectionNonce' | 'onClosePopover'
  > {
  readonly open: boolean;
  readonly section?: ExplorerSectionKind;
  readonly sectionNonce?: number;
  readonly onOpenChange: (nextOpen: boolean) => void;
}

/**
 * Shared floating "Projects & Modules" popover panel accessible from both Agentic View and IDE View.
 * Keeps the main editing workspace 100% dedicated to the active work while offering instant
 * 1-click project switching, folder organization, import/export, and shared module mounting.
 */
export function WorkspaceCatalogPopover({
  open,
  section,
  sectionNonce,
  onOpenChange,
  onOpenLayer,
  onOpenProjectLocalLayer,
  ...explorerProps
}: WorkspaceCatalogPopoverProps) {
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onOpenChange(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onOpenChange]);

  if (!open) {
    return null;
  }

  return (
    <>
      <div
        data-workspace-catalog-backdrop="true"
        aria-hidden="true"
        onClick={() => onOpenChange(false)}
        className="fixed inset-0 z-30 bg-surface-canvas/35 backdrop-blur-[1px]"
      />
      <div
        data-workspace-catalog-popover="true"
        className="absolute top-13 left-3 z-40 flex h-[min(76vh,640px)] w-[min(92vw,420px)] flex-col overflow-hidden rounded-2xl border border-border-strong bg-surface-panel shadow-xl"
      >
        <StudioExplorerPane
          {...explorerProps}
          layout="popover"
          {...(section !== undefined ? { requestedSection: section } : {})}
          {...(sectionNonce !== undefined ? { requestedSectionNonce: sectionNonce } : {})}
          onClosePopover={() => onOpenChange(false)}
          onOpenLayer={(layerId) => {
            onOpenLayer(layerId);
            onOpenChange(false);
          }}
          onOpenProjectLocalLayer={(projectId, localLayerId) => {
            onOpenProjectLocalLayer(projectId, localLayerId);
            onOpenChange(false);
          }}
        />
      </div>
    </>
  );
}

// ── Cross-Genre Project Starter Template Picker Dialog ───────────────────────

export type SelectableProjectTemplate = Exclude<WorkspaceUnitTemplate, 'interactive-stage'>;

interface TemplateCardSpec {
  readonly id: SelectableProjectTemplate;
  readonly titleKey: string;
  readonly genreKey: string;
  readonly descKey: string;
  readonly defaultNameKey: string;
  readonly renderIcon: () => ReactNode;
}

const PROJECT_TEMPLATE_SPECS: readonly TemplateCardSpec[] = [
  {
    id: 'blank',
    titleKey: 'lanes-tpl-blank-title',
    genreKey: 'lanes-tpl-blank-genre',
    descKey: 'lanes-tpl-blank-desc',
    defaultNameKey: 'lanes-tpl-blank-default-name',
    renderIcon: () => <FilePlus2 className="h-4 w-4" aria-hidden="true" />,
  },
  {
    id: 'companion',
    titleKey: 'lanes-tpl-companion-title',
    genreKey: 'lanes-tpl-companion-genre',
    descKey: 'lanes-tpl-companion-desc',
    defaultNameKey: 'lanes-tpl-companion-default-name',
    renderIcon: () => <Coffee className="h-4 w-4" aria-hidden="true" />,
  },
  {
    id: 'scifi',
    titleKey: 'lanes-tpl-scifi-title',
    genreKey: 'lanes-tpl-scifi-genre',
    descKey: 'lanes-tpl-scifi-desc',
    defaultNameKey: 'lanes-tpl-scifi-default-name',
    renderIcon: () => <Terminal className="h-4 w-4" aria-hidden="true" />,
  },
  {
    id: 'ancient',
    titleKey: 'lanes-tpl-ancient-title',
    genreKey: 'lanes-tpl-ancient-genre',
    descKey: 'lanes-tpl-ancient-desc',
    defaultNameKey: 'lanes-tpl-ancient-default-name',
    renderIcon: () => <ScrollText className="h-4 w-4" aria-hidden="true" />,
  },
  {
    id: 'dnd',
    titleKey: 'lanes-tpl-dnd-title',
    genreKey: 'lanes-tpl-dnd-genre',
    descKey: 'lanes-tpl-dnd-desc',
    defaultNameKey: 'lanes-tpl-dnd-default-name',
    renderIcon: () => <Dices className="h-4 w-4" aria-hidden="true" />,
  },
];

export interface CreateProjectTemplateDialogProps {
  readonly open: boolean;
  readonly targetFolder?: string;
  readonly creating: boolean;
  readonly onOpenChange: (nextOpen: boolean) => void;
  readonly onConfirmCreate: (input: {
    readonly title: string;
    readonly template: SelectableProjectTemplate;
    readonly folder?: string;
  }) => Promise<void>;
}

export function CreateProjectTemplateDialog({
  open,
  targetFolder,
  creating,
  onOpenChange,
  onConfirmCreate,
}: CreateProjectTemplateDialogProps) {
  const { l10n } = useLocalization();
  const [selectedTemplate, setSelectedTemplate] = useState<SelectableProjectTemplate>('blank');
  const [customTitle, setCustomTitle] = useState('');

  useEffect(() => {
    if (open) {
      setSelectedTemplate('blank');
      setCustomTitle('');
    }
  }, [open]);

  const activeSpec =
    PROJECT_TEMPLATE_SPECS.find((item) => item.id === selectedTemplate) ??
    PROJECT_TEMPLATE_SPECS[0];

  const handleSubmit = async (): Promise<void> => {
    if (activeSpec === undefined || creating) {
      return;
    }
    const trimmed = customTitle.trim();
    const effectiveTitle =
      trimmed.length > 0 ? trimmed : formatFluentMessage(l10n, activeSpec.defaultNameKey);
    await onConfirmCreate({
      title: effectiveTitle,
      template: selectedTemplate,
      ...(targetFolder !== undefined && targetFolder.length > 0 ? { folder: targetFolder } : {}),
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-create-project-template-dialog="true"
        className="max-w-2xl border-border-strong bg-surface-panel p-6"
      >
        <DialogHeader className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <DialogTitle className="text-base font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'lanes-tpl-dialog-title')}
            </DialogTitle>
            {targetFolder !== undefined && targetFolder.length > 0 && (
              <Badge variant="muted" className="font-mono text-[11px]">
                {targetFolder}
              </Badge>
            )}
          </div>
          <DialogDescription className="text-xs text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-tpl-dialog-subtitle')}
          </DialogDescription>
        </DialogHeader>

        <div className="mt-3 space-y-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {PROJECT_TEMPLATE_SPECS.map((spec) => {
              const isSelected = spec.id === selectedTemplate;
              return (
                <button
                  key={spec.id}
                  type="button"
                  data-project-template-option={spec.id}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedTemplate(spec.id)}
                  className={cn(
                    'flex flex-col gap-1.5 rounded-xl border p-3.5 text-left transition-colors cursor-pointer',
                    spec.id === 'blank' && 'sm:col-span-2',
                    isSelected
                      ? 'border-accent-primary bg-accent-primary/10 shadow-xs'
                      : 'border-border-subtle bg-surface-canvas hover:border-border-strong hover:bg-surface-elevated/60',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
                          isSelected
                            ? 'bg-accent-primary text-accent-foreground'
                            : 'bg-surface-elevated text-accent-primary',
                        )}
                      >
                        {spec.renderIcon()}
                      </span>
                      <span className="text-xs font-semibold text-fg-primary">
                        {formatFluentMessage(l10n, spec.titleKey)}
                      </span>
                    </div>
                    <Badge variant={isSelected ? 'accent' : 'muted'} className="text-[10px]">
                      {formatFluentMessage(l10n, spec.genreKey)}
                    </Badge>
                  </div>
                  <p className="text-[11px] leading-relaxed text-fg-secondary">
                    {formatFluentMessage(l10n, spec.descKey)}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="vt-new-project-template-title"
              className="block text-xs font-semibold text-fg-primary"
            >
              {formatFluentMessage(l10n, 'lanes-tpl-title-label')}
            </label>
            <Input
              id="vt-new-project-template-title"
              data-project-template-title-input="true"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder={
                activeSpec !== undefined
                  ? formatFluentMessage(l10n, activeSpec.defaultNameKey)
                  : formatFluentAttribute(l10n, 'lanes-tpl-title-input', 'placeholder')
              }
              aria-label={formatFluentAttribute(l10n, 'lanes-tpl-title-input', 'aria-label')}
              className="h-9 text-xs"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={creating}
              onClick={() => onOpenChange(false)}
              className="gap-1 text-xs"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'common-action-cancel')}</span>
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={creating}
              data-project-template-confirm="true"
              onClick={() => {
                void handleSubmit();
              }}
              className="px-4 text-xs"
            >
              {formatFluentMessage(
                l10n,
                creating ? 'lanes-tpl-creating-btn' : 'lanes-tpl-create-btn',
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
