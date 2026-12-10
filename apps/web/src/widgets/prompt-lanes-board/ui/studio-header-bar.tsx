import { useLocalization } from '@fluent/react';
import type { LayerKind, LayerOpeningDef } from '@virtualism/shared';
import {
  ChevronDown,
  FileCode2,
  Package,
  PanelLeft,
  Play,
  Save,
  SlidersHorizontal,
} from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  cn,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/ui.ts';
import { resolveLayerKind } from '../model/folder-tags.ts';
import type { ActiveLayerEditorState } from '../model/layer-algebra-store.ts';

export interface StudioHeaderBarProps {
  readonly activeWork: ActiveLayerEditorState;
  readonly explorerOpen: boolean;
  readonly docPropsOpen: boolean;
  readonly saving: boolean;
  readonly launchingSession: boolean;
  readonly availableOpenings: readonly LayerOpeningDef[];
  readonly selectedOpeningId: string;
  readonly onToggleExplorer: () => void;
  readonly onToggleDocProps: () => void;
  readonly onUpdateTitle: (title: string) => void;
  readonly onUpdateKind: (kind: LayerKind) => void;
  readonly onSelectOpeningId: (openingId: string) => void;
  readonly onOpenCompilePreview: () => void;
  readonly onSaveWork: () => void;
  readonly onStartSession: () => Promise<void>;
}

/**
 * Single sleek 48px IDE top bar: Explorer toggle, compact vlayer/vrecipe switcher,
 * inline editable document title, dirty/saved badge, collapsible Document Properties toggle,
 * and calm 3-action bar (Compile Preview, Save, Test Play).
 */
export function StudioHeaderBar({
  activeWork,
  explorerOpen,
  docPropsOpen,
  saving,
  launchingSession,
  availableOpenings,
  selectedOpeningId,
  onToggleExplorer,
  onToggleDocProps,
  onUpdateTitle,
  onUpdateKind,
  onSelectOpeningId,
  onOpenCompilePreview,
  onSaveWork,
  onStartSession,
}: StudioHeaderBarProps) {
  const { l10n } = useLocalization();
  const { draft, isNew, isDirty } = activeWork;
  const kind = resolveLayerKind(draft);

  const isUnsaved = isNew || isDirty;
  const statusKey = isUnsaved ? 'lanes-studio-status-unsaved' : 'lanes-studio-saved-badge';
  const statusVariant = isUnsaved ? 'warning' : 'success';

  const effectiveOpeningId =
    selectedOpeningId.length > 0 && availableOpenings.some((o) => o.id === selectedOpeningId)
      ? selectedOpeningId
      : (availableOpenings[0]?.id ?? '');

  return (
    <header
      data-studio-header-bar="true"
      className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-surface-panel px-3"
    >
      {/* Left: Explorer toggle, Kind switcher, Inline title input, Dirty/Saved pill, Properties toggle */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Button
          variant={explorerOpen ? 'secondary' : 'ghost'}
          size="icon"
          className="h-8 w-8 shrink-0"
          data-toggle-studio-explorer="true"
          aria-pressed={explorerOpen}
          aria-label={formatFluentAttribute(l10n, 'lanes-studio-toggle-explorer', 'aria-label')}
          title={formatFluentAttribute(l10n, 'lanes-studio-toggle-explorer', 'title')}
          onClick={onToggleExplorer}
        >
          <PanelLeft className="h-4 w-4" aria-hidden="true" />
        </Button>

        <fieldset
          data-layer-kind-toggle="true"
          aria-label={formatFluentMessage(l10n, 'lanes-editor-kind-label')}
          className="m-0 inline-flex shrink-0 items-center rounded-lg border border-border-subtle bg-surface-canvas p-0.5"
        >
          <button
            type="button"
            data-kind-option="vlayer"
            aria-pressed={kind === 'vlayer'}
            onClick={() => onUpdateKind('vlayer')}
            className={cn(
              'flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors cursor-pointer',
              kind === 'vlayer'
                ? 'bg-accent-primary text-accent-foreground shadow-xs'
                : 'text-fg-secondary hover:text-fg-primary',
            )}
          >
            <Package className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-kind-short-vlayer')}</span>
          </button>
          <button
            type="button"
            data-kind-option="vrecipe"
            aria-pressed={kind === 'vrecipe'}
            onClick={() => onUpdateKind('vrecipe')}
            className={cn(
              'flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors cursor-pointer',
              kind === 'vrecipe'
                ? 'bg-status-success text-accent-foreground shadow-xs'
                : 'text-fg-secondary hover:text-fg-primary',
            )}
          >
            <Play className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-kind-short-vrecipe')}</span>
          </button>
        </fieldset>

        <Input
          data-studio-inline-title="true"
          value={draft.title}
          onChange={(event) => onUpdateTitle(event.target.value)}
          placeholder={formatFluentAttribute(l10n, 'lanes-editor-title-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-editor-title-input', 'aria-label')}
          className="h-8 min-w-[140px] max-w-[280px] flex-1 border-transparent bg-transparent px-2 text-sm font-semibold text-fg-primary shadow-none hover:border-border-subtle focus-visible:border-accent-primary focus-visible:bg-surface-canvas"
        />

        <Badge
          variant={statusVariant}
          data-studio-doc-status={isNew ? 'draft' : isDirty ? 'dirty' : 'saved'}
          className="shrink-0 text-[10px]"
        >
          {formatFluentMessage(l10n, statusKey)}
        </Badge>

        <Button
          variant={docPropsOpen ? 'secondary' : 'ghost'}
          size="sm"
          className="h-7 shrink-0 gap-1 px-2 text-xs text-fg-secondary hover:text-fg-primary"
          data-toggle-doc-properties="true"
          aria-expanded={docPropsOpen}
          onClick={onToggleDocProps}
        >
          <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-studio-doc-props-btn')}</span>
          <ChevronDown
            className={cn('h-3 w-3 transition-transform', docPropsOpen && 'rotate-180')}
            aria-hidden="true"
          />
        </Button>
      </div>

      {/* Right: Calm 3-action bar (Compile Preview, Save, Opening + Test Play) */}
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          className="h-8 px-2.5 text-xs"
          data-open-compile-preview="true"
          onClick={onOpenCompilePreview}
        >
          <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-studio-compile-preview-btn')}</span>
        </Button>

        <Button
          variant={isUnsaved ? 'secondary' : 'outline'}
          size="sm"
          className="h-8 px-2.5 text-xs"
          disabled={saving}
          data-studio-save-btn="true"
          onClick={onSaveWork}
        >
          <Save className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {saving
              ? formatFluentMessage(l10n, 'lanes-save-submitting')
              : formatFluentMessage(l10n, 'lanes-studio-save-btn')}
          </span>
        </Button>

        {availableOpenings.length > 1 && (
          <div className="w-36">
            <Select value={effectiveOpeningId} onValueChange={onSelectOpeningId}>
              <SelectTrigger
                aria-label={formatFluentMessage(l10n, 'lanes-studio-opening-select-aria')}
                className="h-8 text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {availableOpenings.map((opening) => (
                  <SelectItem key={opening.id} value={opening.id}>
                    {opening.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <Button
          variant="default"
          size="sm"
          className="h-8 px-3 text-xs"
          disabled={launchingSession}
          data-studio-test-play="true"
          onClick={() => {
            void onStartSession();
          }}
        >
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {launchingSession
              ? formatFluentMessage(l10n, 'lanes-stack-launching')
              : formatFluentMessage(l10n, 'lanes-studio-try-run-btn')}
          </span>
        </Button>
      </div>
    </header>
  );
}
