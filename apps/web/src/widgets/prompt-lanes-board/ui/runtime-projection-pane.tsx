import { useLocalization } from '@fluent/react';
import {
  BUILTIN_CAPABILITY_IDS,
  type FoldedLayerComposition,
  readCastCapability,
  readOpeningsCapability,
} from '@virtualism/shared';
import { Anchor, Cpu, Database, FileCode2, FlaskConical, Sparkles, Wrench } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  CollapsiblePanel,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TavernJsonTree,
} from '../../../shared/ui.ts';
import { filterPublicWorldState, readMultiActorMaxTurns } from '../model/capability-editors.ts';
import { CompiledPrefixPreview } from './compiled-prefix-preview.tsx';
import { TriggerProbePanel } from './trigger-probe-panel.tsx';

export interface RuntimeProjectionPaneProps {
  readonly folded: FoldedLayerComposition;
  readonly estimatedPrefixTokens: number;
  readonly hostCompiledTier0?: string;
  readonly targetLabel: string;
  readonly embedded?: boolean;
}

type RuntimeTab = 'lanes' | 'probe';

export function RuntimeProjectionPane({
  folded,
  estimatedPrefixTokens,
  hostCompiledTier0,
  targetLabel,
  embedded = false,
}: RuntimeProjectionPaneProps) {
  const { l10n } = useLocalization();
  const [activeTab, setActiveTab] = useState<RuntimeTab>('lanes');

  const isDramaXml = Object.hasOwn(folded.capabilities, BUILTIN_CAPABILITY_IDS.dramaXml);
  const isMultiActor = Object.hasOwn(folded.capabilities, BUILTIN_CAPABILITY_IDS.multiActor);
  const maxActorsPerTurn = readMultiActorMaxTurns(folded.capabilities);
  const castData = useMemo(() => readCastCapability(folded.capabilities), [folded.capabilities]);
  const actorCount = Object.keys(castData.actors).length;
  const openings = useMemo(
    () => readOpeningsCapability(folded.capabilities),
    [folded.capabilities],
  );
  const publicWorldState = useMemo(
    () => filterPublicWorldState(folded.initialWorldState, folded.stateContract),
    [folded.initialWorldState, folded.stateContract],
  );

  return (
    <aside
      data-runtime-projection-pane="true"
      className={
        embedded
          ? 'flex min-h-0 flex-col gap-3'
          : 'flex min-h-0 flex-col gap-3 rounded-xl border border-border-subtle bg-surface-panel p-3'
      }
    >
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-fg-primary">
            {formatFluentMessage(l10n, 'lanes-runtime-pane-heading')}
          </span>
          <Badge variant="muted" className="max-w-[180px] truncate text-[10px]">
            {targetLabel}
          </Badge>
        </div>
      )}

      <Tabs
        value={activeTab}
        onValueChange={(next) => {
          if (next === 'lanes' || next === 'probe') {
            setActiveTab(next);
          }
        }}
      >
        <TabsList className="w-full justify-start">
          <TabsTrigger value="lanes" className="flex-1">
            <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-runtime-tab-lanes')}</span>
          </TabsTrigger>
          <TabsTrigger value="probe" className="flex-1">
            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-runtime-tab-probe')}</span>
            {folded.triggers.length > 0 && (
              <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
                {folded.triggers.length}
              </Badge>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="lanes" className="space-y-3">
          {/* Lane 0 Summary */}
          <div
            data-runtime-lane="tier0"
            className="space-y-1.5 rounded-lg border border-border-subtle border-l-4 border-l-lane-pinned bg-surface-canvas p-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
                <Anchor className="h-3.5 w-3.5 text-lane-pinned" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-runtime-lane0-title')}</span>
              </div>
              <Badge variant="accent" className="font-mono text-[10px]">
                {formatFluentMessage(l10n, 'lanes-prefix-tokens-badge', {
                  tokens: estimatedPrefixTokens,
                })}
              </Badge>
            </div>
            <p className="text-[11px] text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-tier0-section-count', {
                count: folded.sections.length,
              })}
            </p>
          </div>

          {/* Emergent Tool Contract */}
          <div
            data-emergent-tools="true"
            className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-2.5 text-xs"
          >
            <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
              <Wrench className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-tools-heading')}</span>
            </div>
            {folded.activeToolNames.length === 0 ? (
              <div className="space-y-1 rounded-md border border-status-success/40 bg-status-success/10 p-2">
                <Badge variant="success">
                  {formatFluentMessage(l10n, 'lanes-tools-zero-badge')}
                </Badge>
                <p className="text-[11px] text-fg-secondary">
                  {formatFluentMessage(l10n, 'lanes-tools-zero-desc')}
                </p>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {folded.activeToolNames.map((toolName) => (
                  <Badge key={toolName} variant="accent" className="font-mono text-[11px]">
                    {toolName}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          {/* Lane 1 Expression Contract */}
          <div
            data-runtime-lane="tier1"
            className="space-y-1.5 rounded-lg border border-border-subtle border-l-4 border-l-lane-ledger bg-surface-canvas p-2.5 text-xs"
          >
            <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
              <Cpu className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-runtime-lane1-title')}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant={isDramaXml ? 'accent' : 'success'}>
                {formatFluentMessage(
                  l10n,
                  isDramaXml ? 'lanes-runtime-expr-drama' : 'lanes-runtime-expr-markdown',
                )}
              </Badge>
              {isMultiActor && (
                <Badge variant="accent">
                  {formatFluentMessage(l10n, 'lanes-runtime-multi-actor-badge', {
                    max: maxActorsPerTurn,
                  })}
                </Badge>
              )}
              {actorCount > 0 && (
                <Badge variant="muted">
                  {formatFluentMessage(l10n, 'lanes-actors-heading', { count: actorCount })}
                </Badge>
              )}
              {openings.length > 0 && (
                <Badge variant="muted">
                  {formatFluentMessage(l10n, 'lanes-runtime-openings-badge', {
                    count: openings.length,
                  })}
                </Badge>
              )}
            </div>
          </div>

          {/* Lane 2 Ephemeral Tail & Public State */}
          <div
            data-runtime-lane="tier2"
            className="space-y-2 rounded-lg border border-border-subtle border-l-4 border-l-lane-ephemeral bg-surface-canvas p-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
                <Sparkles className="h-3.5 w-3.5 text-lane-ephemeral" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-runtime-lane2-title')}</span>
              </div>
              <Badge variant="muted">
                {formatFluentMessage(l10n, 'lanes-triggers-section', {
                  count: folded.triggers.length,
                })}
              </Badge>
            </div>

            {folded.hasStateTracking ? (
              <CollapsiblePanel
                title={formatFluentMessage(l10n, 'lanes-runtime-public-state-toggle')}
                defaultOpen={true}
              >
                <div data-runtime-public-state="true" className="max-h-56 overflow-auto">
                  <TavernJsonTree
                    data={publicWorldState}
                    label={formatFluentMessage(l10n, 'lanes-runtime-public-state-toggle')}
                    copyable={true}
                    expandTopLevel={true}
                  />
                </div>
              </CollapsiblePanel>
            ) : (
              <div className="flex items-center gap-1.5 text-[11px] text-fg-muted">
                <Database className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-state-zero-badge')}</span>
              </div>
            )}
          </div>

          {/* Full Compiled Tier 0 Preview */}
          <CompiledPrefixPreview
            {...(hostCompiledTier0 !== undefined ? { hostCompiledTier0 } : {})}
            fallbackSections={folded.sections}
            estimatedPrefixTokens={estimatedPrefixTokens}
          />
        </TabsContent>

        <TabsContent value="probe">
          <TriggerProbePanel
            triggers={folded.triggers}
            initialWorldState={folded.initialWorldState}
          />
        </TabsContent>
      </Tabs>
    </aside>
  );
}
