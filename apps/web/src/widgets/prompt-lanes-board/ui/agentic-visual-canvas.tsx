import { useLocalization } from '@fluent/react';
import {
  assertNever,
  type FoldedLayerComposition,
  type LayerId,
  type MediaAssetSummary,
  type PromptLayerDef,
  type SandboxUiSurfaceDef,
  type WorkspaceRelPath,
} from '@virtualism/shared';
import { Check, Loader2, Sparkles, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import type { TavernRpcClient } from '../../../shared/rpc-client.ts';
import { Button } from '../../../shared/ui.ts';
import type { LayerAlgebraWorkbenchStore } from '../model/layer-algebra-store.ts';
import type { SemanticFilePresentation } from '../model/semantic-file-lens.ts';
import {
  isProtectedWorkspaceEntryPath,
  type WorkspaceFilesStore,
} from '../model/workspace-files-store.ts';
import {
  VisualCastActorEditor,
  VisualCastPlayerEditor,
  VisualLoreTriggerEditor,
  VisualManifestEditor,
  VisualOpeningEditor,
  VisualPromptSectionEditor,
  VisualStateContractEditor,
} from './agentic-visual-canvas/canonical-story-editors.tsx';
import {
  VisualDataTableEditor,
  VisualFallbackAiModuleCard,
  VisualFallbackDocumentCard,
  VisualFallbackStructuredDataCard,
  VisualMechanicRuleCard,
  VisualMediaAssetCard,
  VisualUiStageCanvas,
} from './agentic-visual-canvas/runtime-and-fallback-cards.tsx';

export interface AgenticVisualCanvasProps {
  readonly presentation: SemanticFilePresentation | undefined;
  readonly draftLayer: PromptLayerDef;
  readonly folded: FoldedLayerComposition;
  readonly projectTitle: string;
  readonly projectMediaAssets: readonly MediaAssetSummary[];
  readonly layerTitles: ReadonlyMap<LayerId, string>;
  readonly algebraStore: LayerAlgebraWorkbenchStore;
  readonly filesStore: WorkspaceFilesStore;
  readonly rpc?: Pick<TavernRpcClient, 'call'>;
  readonly onOpenFullFrontendPreview: (surface: SandboxUiSurfaceDef) => void;
  readonly onOpenModuleLibrary?: () => void;
  readonly onOpenSettings: () => void;
  readonly onMediaChanged: () => void;
  readonly onDeleteEntry?: (relPath: WorkspaceRelPath) => Promise<boolean>;
  readonly onSendAiInstruction: (instruction: string) => void;
}

export function AgenticVisualCanvas({
  presentation,
  draftLayer,
  folded,
  projectTitle,
  projectMediaAssets,
  layerTitles,
  algebraStore,
  filesStore,
  rpc,
  onOpenFullFrontendPreview,
  onOpenModuleLibrary,
  onOpenSettings,
  onMediaChanged,
  onDeleteEntry,
  onSendAiInstruction,
}: AgenticVisualCanvasProps) {
  const { l10n } = useLocalization();
  const [pendingDeletePath, setPendingDeletePath] = useState<WorkspaceRelPath | null>(null);
  const [deletingPath, setDeletingPath] = useState<WorkspaceRelPath | null>(null);

  const activeRelPath = presentation?.target.relPath;

  useEffect(() => {
    setPendingDeletePath((prev) => (prev === activeRelPath ? prev : null));
  }, [activeRelPath]);

  useEffect(() => {
    if (pendingDeletePath === null || deletingPath !== null) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setPendingDeletePath(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [pendingDeletePath, deletingPath]);

  const handleConfirmDelete = useCallback(
    async (relPath: WorkspaceRelPath): Promise<void> => {
      if (onDeleteEntry === undefined || deletingPath !== null) {
        return;
      }
      setDeletingPath(relPath);
      try {
        await onDeleteEntry(relPath);
      } finally {
        setDeletingPath((prev) => (prev === relPath ? null : prev));
        setPendingDeletePath((prev) => (prev === relPath ? null : prev));
      }
    },
    [onDeleteEntry, deletingPath],
  );

  if (presentation === undefined) {
    return (
      <div
        data-agentic-visual-canvas="empty"
        className="flex min-h-0 flex-1 flex-col items-center justify-center p-8 text-center"
      >
        <div className="flex max-w-md flex-col items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-primary/15 text-accent-primary">
            <Sparkles className="h-6 w-6" aria-hidden="true" />
          </div>
          <h3 className="text-sm font-semibold text-fg-primary">{projectTitle}</h3>
          <p className="text-xs leading-relaxed text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-agentic-no-ui-desc')}
          </p>
        </div>
      </div>
    );
  }

  const { target, titleSource } = presentation;
  const resolvedTitle =
    titleSource.kind === 'fluent'
      ? formatFluentMessage(l10n, titleSource.messageId)
      : titleSource.text;

  const isFullHeightStage = target.kind === 'ui-stage';
  const canDeleteFile =
    onDeleteEntry !== undefined && !isProtectedWorkspaceEntryPath(target.relPath);
  const isDeleteArmed = pendingDeletePath === target.relPath;
  const isDeletingFile = deletingPath === target.relPath;

  const renderTargetSurface = () => {
    switch (target.kind) {
      case 'manifest':
        return (
          <VisualManifestEditor
            relPath={target.relPath}
            draftLayer={draftLayer}
            folded={folded}
            layerTitles={layerTitles}
            algebraStore={algebraStore}
            {...(onOpenModuleLibrary !== undefined ? { onOpenModuleLibrary } : {})}
            onSendAiInstruction={onSendAiInstruction}
          />
        );

      case 'prompt-section':
        return (
          <VisualPromptSectionEditor
            relPath={target.relPath}
            sectionId={target.sectionId}
            section={target.section}
            algebraStore={algebraStore}
            onSendAiInstruction={onSendAiInstruction}
          />
        );

      case 'lore-trigger':
        return (
          <VisualLoreTriggerEditor
            relPath={target.relPath}
            triggerId={target.triggerId}
            trigger={target.trigger}
            isRuleTrigger={target.isRuleTrigger}
            algebraStore={algebraStore}
            onSendAiInstruction={onSendAiInstruction}
          />
        );

      case 'cast-actor':
        return (
          <VisualCastActorEditor
            relPath={target.relPath}
            actor={target.actor}
            {...(target.inlinePersonaSection !== undefined
              ? { inlinePersonaSection: target.inlinePersonaSection }
              : {})}
            draftLayer={draftLayer}
            projectMediaAssets={projectMediaAssets}
            algebraStore={algebraStore}
            filesStore={filesStore}
            onOpenSettings={onOpenSettings}
            onMediaChanged={onMediaChanged}
            onSendAiInstruction={onSendAiInstruction}
          />
        );

      case 'cast-player':
        return (
          <VisualCastPlayerEditor
            relPath={target.relPath}
            {...(target.persona !== undefined ? { persona: target.persona } : {})}
            draftLayer={draftLayer}
            algebraStore={algebraStore}
            onSendAiInstruction={onSendAiInstruction}
          />
        );

      case 'opening-scene':
        return (
          <VisualOpeningEditor
            relPath={target.relPath}
            opening={target.opening}
            draftLayer={draftLayer}
            folded={folded}
            algebraStore={algebraStore}
            onSendAiInstruction={onSendAiInstruction}
          />
        );

      case 'state':
        return (
          <VisualStateContractEditor
            relPath={target.relPath}
            draftLayer={draftLayer}
            folded={folded}
            algebraStore={algebraStore}
            onSendAiInstruction={onSendAiInstruction}
          />
        );

      case 'data-table':
        return (
          <VisualDataTableEditor
            relPath={target.relPath}
            tableKey={target.tableKey}
            tableData={target.tableData}
            algebraStore={algebraStore}
            onSendAiInstruction={onSendAiInstruction}
          />
        );

      case 'mechanic-script':
        return (
          <VisualMechanicRuleCard
            relPath={target.relPath}
            scriptId={target.scriptId}
            script={target.script}
            summaryTitle={target.summaryTitle}
            summaryDetail={target.summaryDetail}
            folded={folded}
            {...(rpc !== undefined ? { rpc } : {})}
            onSendAiInstruction={onSendAiInstruction}
          />
        );

      case 'ui-stage':
        return (
          <VisualUiStageCanvas
            relPath={target.relPath}
            projectTitle={projectTitle}
            folded={folded}
            onOpenFullFrontendPreview={onOpenFullFrontendPreview}
            onSendAiInstruction={onSendAiInstruction}
          />
        );

      case 'media-asset':
        return (
          <VisualMediaAssetCard
            relPath={target.relPath}
            mimeType={target.mimeType}
            {...(target.assetUri !== undefined ? { assetUri: target.assetUri } : {})}
            projectId={draftLayer.id}
            projectMediaAssets={projectMediaAssets}
            filesStore={filesStore}
            onOpenSettings={onOpenSettings}
            onMediaChanged={onMediaChanged}
            onSendAiInstruction={onSendAiInstruction}
          />
        );

      case 'fallback-document':
        return (
          <VisualFallbackDocumentCard
            relPath={target.relPath}
            displayTitle={resolvedTitle}
            isMarkdown={target.isMarkdown}
            filesStore={filesStore}
            onSendAiInstruction={onSendAiInstruction}
          />
        );

      case 'fallback-structured-data':
        return (
          <VisualFallbackStructuredDataCard
            relPath={target.relPath}
            displayTitle={resolvedTitle}
            format={target.format}
            filesStore={filesStore}
            onSendAiInstruction={onSendAiInstruction}
          />
        );

      case 'fallback-ai-module':
        return (
          <VisualFallbackAiModuleCard
            relPath={target.relPath}
            displayTitle={resolvedTitle}
            filesStore={filesStore}
            onSendAiInstruction={onSendAiInstruction}
          />
        );

      default:
        return assertNever(target);
    }
  };

  return (
    <section
      data-agentic-visual-canvas={target.kind}
      data-agentic-selected-path={target.relPath}
      className={
        isFullHeightStage
          ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-canvas p-3'
          : 'min-h-0 min-w-0 flex-1 overflow-y-auto bg-surface-canvas p-5'
      }
    >
      {canDeleteFile && (
        <div
          data-agentic-canvas-header="true"
          className={
            isFullHeightStage
              ? 'mb-2 flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle pb-1.5'
              : 'mx-auto mb-3 flex w-full max-w-4xl items-center justify-between gap-2 border-b border-border-subtle pb-2'
          }
        >
          <span
            title={target.relPath}
            className="min-w-0 truncate text-xs font-medium text-fg-muted"
          >
            {resolvedTitle}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            {isDeleteArmed ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isDeletingFile}
                  data-visual-canvas-confirm-delete={target.relPath}
                  aria-label={formatFluentAttribute(
                    l10n,
                    'lanes-ws-confirm-delete-file-aria',
                    'aria-label',
                    { path: target.relPath },
                  )}
                  onClick={() => {
                    void handleConfirmDelete(target.relPath);
                  }}
                  className="h-7 gap-1 bg-status-danger/15 px-2 text-xs font-medium text-status-danger hover:bg-status-danger/25"
                >
                  {isDeletingFile ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{formatFluentMessage(l10n, 'lanes-ws-delete-confirm-btn')}</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isDeletingFile}
                  data-visual-canvas-cancel-delete={target.relPath}
                  aria-label={formatFluentAttribute(
                    l10n,
                    'lanes-ws-cancel-delete-aria',
                    'aria-label',
                  )}
                  onClick={() => setPendingDeletePath(null)}
                  className="h-7 gap-1 px-2 text-xs text-fg-secondary hover:text-fg-primary"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'common-action-cancel')}</span>
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-visual-canvas-delete={target.relPath}
                aria-label={formatFluentAttribute(l10n, 'lanes-ws-delete-file-aria', 'aria-label', {
                  path: target.relPath,
                })}
                title={formatFluentAttribute(l10n, 'lanes-ws-delete-file-aria', 'title', {
                  path: target.relPath,
                })}
                onClick={() => setPendingDeletePath(target.relPath)}
                className="h-7 gap-1 px-2 text-xs text-fg-muted hover:bg-status-danger/15 hover:text-status-danger"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-ws-delete-entry-btn')}</span>
              </Button>
            )}
          </div>
        </div>
      )}
      {renderTargetSurface()}
    </section>
  );
}
