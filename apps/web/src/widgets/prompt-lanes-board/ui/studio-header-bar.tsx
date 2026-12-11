import { useLocalization } from '@fluent/react';
import type { LayerKind, LayerOpeningDef, PromptLayerDef } from '@virtualism/shared';
import {
  AlertCircle,
  Check,
  ChevronRight,
  FileCode2,
  LayoutPanelTop,
  Loader2,
  Package,
  PanelLeft,
  Play,
  SlidersHorizontal,
  Sparkles,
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
import type {
  ActiveLayerEditorState,
  AutoSaveStatus,
  StudioStackFocus,
} from '../model/layer-algebra-store.ts';

export interface StudioHeaderBarProps {
  readonly activeWork: ActiveLayerEditorState;
  readonly focus: StudioStackFocus;
  readonly focusedLocalLayer?: PromptLayerDef;
  readonly explorerOpen: boolean;
  readonly docPropsOpen: boolean;
  readonly studioAgentOpen?: boolean;
  readonly autoSaveStatus: AutoSaveStatus;
  readonly hasPendingDirty: boolean;
  readonly autoSaveError?: string;
  readonly launchingSession: boolean;
  readonly availableOpenings: readonly LayerOpeningDef[];
  readonly selectedOpeningId: string;
  readonly onToggleExplorer: () => void;
  readonly onToggleDocProps: () => void;
  readonly onToggleStudioAgent?: () => void;
  readonly onSelectProjectRoot: () => void;
  readonly onUpdateTitle: (title: string) => void;
  readonly onUpdateKind: (kind: LayerKind) => void;
  readonly onSelectOpeningId: (openingId: string) => void;
  readonly onOpenCompilePreview: () => void;
  readonly hasSandboxUi?: boolean;
  readonly onOpenFrontendPreview?: () => void;
  readonly onRetryAutoSave: () => void;
  readonly onStartSession: () => Promise<void>;
}

/**
 * Single sleek 48px IDE top bar: Explorer toggle, inline breadcrumb & title editor
 * (targeting the active Project root or focused Project-Local Layer), live real-time
 * auto-save indicator, Document Properties modal trigger, Compile Preview, and Test Play.
 */
export function StudioHeaderBar({
  activeWork,
  focus,
  focusedLocalLayer,
  explorerOpen,
  docPropsOpen,
  studioAgentOpen = false,
  autoSaveStatus,
  hasPendingDirty,
  autoSaveError,
  launchingSession,
  availableOpenings,
  selectedOpeningId,
  onToggleExplorer,
  onToggleDocProps,
  onToggleStudioAgent,
  onSelectProjectRoot,
  onUpdateTitle,
  onUpdateKind,
  onSelectOpeningId,
  onOpenCompilePreview,
  hasSandboxUi = false,
  onOpenFrontendPreview,
  onRetryAutoSave,
  onStartSession,
}: StudioHeaderBarProps) {
  const { l10n } = useLocalization();
  const { draft } = activeWork;
  const kind = resolveLayerKind(draft);
  const editingLocalLayer = focus.kind === 'local-layer' && focusedLocalLayer !== undefined;
  const projectDisplayTitle =
    draft.title.trim().length > 0
      ? draft.title.trim()
      : formatFluentMessage(l10n, 'lanes-studio-untitled-layer');

  const effectiveAutoSave: AutoSaveStatus =
    autoSaveStatus === 'error'
      ? 'error'
      : autoSaveStatus === 'saving' || hasPendingDirty
        ? 'saving'
        : 'saved';

  const effectiveOpeningId =
    selectedOpeningId.length > 0 && availableOpenings.some((o) => o.id === selectedOpeningId)
      ? selectedOpeningId
      : (availableOpenings[0]?.id ?? '');
  const effectiveOpeningTitle = availableOpenings.find((o) => o.id === effectiveOpeningId)?.title;

  return (
    <header
      data-studio-header-bar="true"
      className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-surface-panel px-3"
    >
      {/* Left: Explorer toggle, Kind switcher or Local Layer breadcrumb, Inline title, Properties toggle */}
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

        {editingLocalLayer && focusedLocalLayer !== undefined ? (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <button
              type="button"
              data-studio-breadcrumb-project="true"
              onClick={onSelectProjectRoot}
              className="max-w-[160px] shrink-0 truncate rounded px-1.5 py-1 text-xs font-medium text-fg-secondary transition-colors hover:bg-surface-elevated hover:text-fg-primary cursor-pointer"
            >
              {projectDisplayTitle}
            </button>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
            <Badge variant="accent" className="shrink-0 px-1.5 py-0 text-[10px]">
              {formatFluentMessage(l10n, 'lanes-stack-local-badge')}
            </Badge>
            <Input
              data-studio-inline-title="true"
              value={focusedLocalLayer.title}
              onChange={(event) => onUpdateTitle(event.target.value)}
              placeholder={formatFluentAttribute(l10n, 'lanes-editor-title-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'lanes-editor-title-input', 'aria-label')}
              className="h-8 min-w-[120px] max-w-[260px] flex-1 border-transparent bg-transparent px-2 text-sm font-semibold text-fg-primary shadow-none hover:border-border-subtle focus-visible:border-accent-primary focus-visible:bg-surface-canvas"
            />
          </div>
        ) : (
          <>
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
          </>
        )}

        <Button
          variant={docPropsOpen ? 'secondary' : 'ghost'}
          size="sm"
          className="h-7 shrink-0 gap-1.5 px-2 text-xs text-fg-secondary hover:text-fg-primary"
          data-toggle-doc-properties="true"
          aria-haspopup="dialog"
          aria-expanded={docPropsOpen}
          onClick={onToggleDocProps}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-studio-doc-props-btn')}</span>
        </Button>
      </div>

      {/* Right: Live Auto-Save status + Compile Preview + Opening selector + Test Play */}
      <div className="flex shrink-0 items-center gap-1.5">
        {effectiveAutoSave === 'error' ? (
          <button
            type="button"
            data-studio-autosave-status="error"
            title={autoSaveError}
            onClick={onRetryAutoSave}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-status-danger/50 bg-status-danger/10 px-2 text-[11px] font-medium text-status-danger transition-colors hover:bg-status-danger/20 cursor-pointer"
          >
            <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-autosave-error')}</span>
          </button>
        ) : effectiveAutoSave === 'saving' ? (
          <span
            data-studio-autosave-status="saving"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border-subtle bg-surface-canvas px-2 text-[11px] text-fg-secondary"
          >
            <Loader2
              className="h-3 w-3 shrink-0 animate-spin text-accent-primary"
              aria-hidden="true"
            />
            <span>{formatFluentMessage(l10n, 'lanes-studio-autosave-saving')}</span>
          </span>
        ) : (
          <span
            data-studio-autosave-status="saved"
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-status-success"
          >
            <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-autosave-saved')}</span>
          </span>
        )}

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

        {hasSandboxUi && onOpenFrontendPreview !== undefined && (
          <Button
            variant="secondary"
            size="sm"
            className="h-8 gap-1.5 border border-accent-primary/40 bg-accent-primary/10 px-2.5 text-xs text-fg-primary hover:bg-accent-primary/20"
            data-open-frontend-preview="true"
            onClick={onOpenFrontendPreview}
          >
            <LayoutPanelTop className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-frontend-preview-btn')}</span>
          </Button>
        )}

        {onToggleStudioAgent !== undefined && (
          <Button
            variant={studioAgentOpen ? 'secondary' : 'ghost'}
            size="sm"
            className="h-8 gap-1.5 px-2.5 text-xs"
            data-toggle-studio-agent="true"
            aria-pressed={studioAgentOpen}
            onClick={onToggleStudioAgent}
          >
            <Sparkles className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-ai-agent-btn')}</span>
          </Button>
        )}

        {availableOpenings.length > 1 && (
          <div className="min-w-0 w-40 max-w-[180px]">
            <Select value={effectiveOpeningId} onValueChange={onSelectOpeningId}>
              <SelectTrigger
                data-studio-opening-select="true"
                aria-label={formatFluentMessage(l10n, 'lanes-studio-opening-select-aria')}
                {...(effectiveOpeningTitle !== undefined ? { title: effectiveOpeningTitle } : {})}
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
