import { type ReactLocalization, useLocalization } from '@fluent/react';
import {
  BUILTIN_CAPABILITY_IDS,
  type FoldedLayerComposition,
  type LayerId,
  type LayerProvenanceEntry,
  type LayerSectionMode,
  type LayerTriggerPatch,
  readCastCapability,
  readOpeningsCapability,
} from '@virtualism/shared';
import { Anchor, Ban, Cpu, Database, Plus, Sparkles, Wrench } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  CollapsiblePanel,
  Input,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '../../../shared/ui.ts';
import type { StudioPrimitiveKey } from '../model/geometric-matrix.ts';
import type { DraftTweakState } from '../model/layer-algebra-store.ts';
import {
  type CapabilityDiffEntry,
  resolveLayerDisplayTitle,
  type SectionDiffEntry,
  type TreeDiffResult,
  type TriggerDiffEntry,
} from '../model/tree-diff.ts';
import { ProvenanceBadge } from './provenance-badge.tsx';
import { SectionCard } from './section-card.tsx';
import { StateTreeDiffExplorer } from './state-tree-diff-explorer.tsx';
import { DeletedDiffCard } from './text-diff-block.tsx';
import { TriggerCard } from './trigger-card.tsx';

export interface FoldedPrimitivesViewProps {
  readonly activeTab: StudioPrimitiveKey;
  readonly onTabChange: (tab: StudioPrimitiveKey) => void;
  readonly folded: FoldedLayerComposition;
  readonly draftTweak: DraftTweakState;
  readonly removedSections: readonly LayerProvenanceEntry[];
  readonly removedTriggers: readonly LayerProvenanceEntry[];
  readonly stateTreeDiff: TreeDiffResult;
  readonly capabilityDiffs: readonly CapabilityDiffEntry[];
  readonly sectionDiffs: Readonly<Record<string, SectionDiffEntry>>;
  readonly triggerDiffs: Readonly<Record<string, TriggerDiffEntry>>;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onUpsertSectionPatch: (
    sectionId: string,
    patch: Readonly<{ mode: LayerSectionMode; content: string; title?: string }>,
  ) => boolean;
  readonly onSuppressSection: (sectionId: string) => void;
  readonly onRestoreSection: (sectionId: string) => void;
  readonly onUpsertTriggerPatch: (triggerId: string, patch: Readonly<LayerTriggerPatch>) => void;
  readonly onSuppressTrigger: (triggerId: string) => void;
  readonly onRestoreTrigger: (triggerId: string) => void;
  readonly onToggleCapability: (capabilityId: string, enabled: boolean) => void;
}

const FOLDED_CAPABILITY_TOGGLES = [
  {
    id: BUILTIN_CAPABILITY_IDS.dramaXml,
    labelKey: 'lanes-cap-drama-xml-label',
    descKey: 'lanes-cap-drama-xml-desc',
  },
  {
    id: BUILTIN_CAPABILITY_IDS.mechanics,
    labelKey: 'lanes-cap-mechanics-label',
    descKey: 'lanes-cap-mechanics-desc',
  },
  {
    id: BUILTIN_CAPABILITY_IDS.a2ui,
    labelKey: 'lanes-cap-a2ui-label',
    descKey: 'lanes-cap-a2ui-desc',
  },
  {
    id: BUILTIN_CAPABILITY_IDS.multiActor,
    labelKey: 'lanes-cap-multi-actor-label',
    descKey: 'lanes-cap-multi-actor-desc',
  },
] as const;

const TOGGLE_CAPABILITY_IDS: ReadonlySet<string> = new Set(
  FOLDED_CAPABILITY_TOGGLES.map((cap) => cap.id),
);

function resolveCapabilityDisplayName(l10n: ReactLocalization, capId: string): string {
  switch (capId) {
    case BUILTIN_CAPABILITY_IDS.dramaXml:
      return formatFluentMessage(l10n, 'lanes-cap-drama-xml-label');
    case BUILTIN_CAPABILITY_IDS.mechanics:
      return formatFluentMessage(l10n, 'lanes-cap-mechanics-label');
    case BUILTIN_CAPABILITY_IDS.a2ui:
      return formatFluentMessage(l10n, 'lanes-cap-a2ui-label');
    case BUILTIN_CAPABILITY_IDS.multiActor:
      return formatFluentMessage(l10n, 'lanes-cap-multi-actor-label');
    case BUILTIN_CAPABILITY_IDS.cast:
      return formatFluentMessage(l10n, 'lanes-cap-cast-label');
    case BUILTIN_CAPABILITY_IDS.openings:
      return formatFluentMessage(l10n, 'lanes-cap-openings-label');
    default:
      return capId;
  }
}

export function FoldedPrimitivesView({
  activeTab,
  onTabChange,
  folded,
  draftTweak,
  removedSections,
  removedTriggers,
  stateTreeDiff,
  capabilityDiffs,
  sectionDiffs,
  triggerDiffs,
  layerTitles,
  onUpsertSectionPatch,
  onSuppressSection,
  onRestoreSection,
  onUpsertTriggerPatch,
  onSuppressTrigger,
  onRestoreTrigger,
  onToggleCapability,
}: FoldedPrimitivesViewProps) {
  const { l10n } = useLocalization();
  const [addingSection, setAddingSection] = useState(false);
  const [newSectionId, setNewSectionId] = useState('');
  const [newSectionTitle, setNewSectionTitle] = useState('');
  const [newSectionContent, setNewSectionContent] = useState('');

  const [addingTrigger, setAddingTrigger] = useState(false);
  const [newTriggerId, setNewTriggerId] = useState('');
  const [newTriggerAnchors, setNewTriggerAnchors] = useState('');
  const [newTriggerCue, setNewTriggerCue] = useState('');
  const [newTriggerGuard, setNewTriggerGuard] = useState('');
  const [newTriggerContent, setNewTriggerContent] = useState('');

  const capDiffById = useMemo(() => {
    const map = new Map<string, CapabilityDiffEntry>();
    for (const item of capabilityDiffs) {
      map.set(item.capabilityId, item);
    }
    return map;
  }, [capabilityDiffs]);

  const customStructuredCapDiffs = useMemo(
    () =>
      capabilityDiffs.filter(
        (item) =>
          item.active &&
          item.configTreeDiff !== undefined &&
          !TOGGLE_CAPABILITY_IDS.has(item.capabilityId) &&
          item.capabilityId !== BUILTIN_CAPABILITY_IDS.cast &&
          item.capabilityId !== BUILTIN_CAPABILITY_IDS.openings,
      ),
    [capabilityDiffs],
  );

  const removedNonToggleCapDiffs = useMemo(
    () =>
      capabilityDiffs.filter(
        (item) => !item.active && !TOGGLE_CAPABILITY_IDS.has(item.capabilityId),
      ),
    [capabilityDiffs],
  );

  const castDiff = capDiffById.get(BUILTIN_CAPABILITY_IDS.cast);
  const openingsDiff = capDiffById.get(BUILTIN_CAPABILITY_IDS.openings);
  const stateRootCount = stateTreeDiff.roots.length;
  const actorProfiles = Object.values(readCastCapability(folded.capabilities).actors);
  const foldedOpenings = readOpeningsCapability(folded.capabilities);
  const capCount = Object.keys(folded.capabilities).length;

  return (
    <section
      data-folded-primitives-view="true"
      className="rounded-xl border border-border-subtle bg-surface-panel p-3.5"
    >
      <Tabs
        value={activeTab}
        onValueChange={(next) => {
          if (
            next === 'sections' ||
            next === 'triggers' ||
            next === 'state' ||
            next === 'capabilities'
          ) {
            onTabChange(next);
          }
        }}
      >
        <TabsList className="w-full justify-start overflow-x-auto">
          <TabsTrigger value="sections" data-primitive-tab="sections">
            <Anchor className="h-3.5 w-3.5 text-lane-pinned" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-prim-tab-sections')}</span>
            <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
              {folded.sections.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="triggers" data-primitive-tab="triggers">
            <Sparkles className="h-3.5 w-3.5 text-lane-ephemeral" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-prim-tab-triggers')}</span>
            <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
              {folded.triggers.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="state" data-primitive-tab="state">
            <Database className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-prim-tab-state')}</span>
            <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
              {stateRootCount}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="capabilities" data-primitive-tab="capabilities">
            <Cpu className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-prim-tab-capabilities')}</span>
            <Badge variant="muted" className="ml-0.5 font-mono text-[10px]">
              {capCount}
            </Badge>
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Folded Sections + Inline Git Diffs + Deleted Section Diff Cards */}
        <TabsContent value="sections" className="space-y-3 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-tier0-hint')}
            </span>
            <Button variant="secondary" size="sm" onClick={() => setAddingSection(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-tier0-add-block')}</span>
            </Button>
          </div>

          {addingSection && (
            <div className="space-y-2 rounded-lg border border-border-strong bg-surface-canvas p-3">
              <Input
                value={newSectionId}
                onChange={(event) => setNewSectionId(event.target.value)}
                placeholder={formatFluentAttribute(l10n, 'lanes-tier0-block-id', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'lanes-tier0-block-id', 'aria-label')}
              />
              <Input
                value={newSectionTitle}
                onChange={(event) => setNewSectionTitle(event.target.value)}
                placeholder={formatFluentAttribute(l10n, 'lanes-tier0-block-title', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'lanes-tier0-block-title', 'aria-label')}
              />
              <Textarea
                value={newSectionContent}
                onChange={(event) => setNewSectionContent(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-tier0-block-content',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-tier0-block-content', 'aria-label')}
                rows={3}
              />
              <div className="flex justify-end gap-1.5">
                <Button variant="ghost" size="sm" onClick={() => setAddingSection(false)}>
                  {formatFluentMessage(l10n, 'common-action-cancel')}
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  disabled={
                    newSectionId.trim().length === 0 || newSectionContent.trim().length === 0
                  }
                  onClick={() => {
                    const ok = onUpsertSectionPatch(newSectionId.trim(), {
                      ...(newSectionTitle.trim().length > 0
                        ? { title: newSectionTitle.trim() }
                        : {}),
                      mode: 'replace',
                      content: newSectionContent,
                    });
                    if (ok) {
                      setNewSectionId('');
                      setNewSectionTitle('');
                      setNewSectionContent('');
                      setAddingSection(false);
                    }
                  }}
                >
                  {formatFluentMessage(l10n, 'common-action-save')}
                </Button>
              </div>
            </div>
          )}

          {folded.sections.length === 0 && removedSections.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border-strong bg-surface-canvas/60 p-4 text-center text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-tier0-empty')}
            </p>
          ) : (
            <div className="space-y-2">
              {folded.sections.map((section) => {
                const prov = folded.provenance.sections[section.id];
                const diff = sectionDiffs[section.id];
                return (
                  <SectionCard
                    key={section.id}
                    section={section}
                    {...(prov !== undefined ? { provenance: prov } : {})}
                    {...(diff !== undefined ? { sectionDiff: diff } : {})}
                    {...(layerTitles !== undefined ? { layerTitles } : {})}
                    onSavePatch={onUpsertSectionPatch}
                    onSuppress={onSuppressSection}
                  />
                );
              })}

              {removedSections.map((entry) => {
                const diff = sectionDiffs[entry.key];
                const canRestore = Object.hasOwn(draftTweak.sections, entry.key);
                return (
                  <DeletedDiffCard
                    key={entry.key}
                    kind="section"
                    itemId={entry.key}
                    {...(diff?.previous?.title !== undefined
                      ? { itemTitle: diff.previous.title }
                      : {})}
                    {...(diff?.previous?.content !== undefined
                      ? { deletedContent: diff.previous.content }
                      : {})}
                    removedByLayerId={diff?.removedByLayerId ?? entry.winningLayerId}
                    removedByLayerTitle={diff?.removedByLayerTitle ?? entry.winningLayerId}
                    {...(diff?.previousLayerId !== undefined
                      ? { previousLayerId: diff.previousLayerId }
                      : entry.originLayerId !== entry.winningLayerId
                        ? { previousLayerId: entry.originLayerId }
                        : {})}
                    {...(diff?.previousLayerTitle !== undefined
                      ? { previousLayerTitle: diff.previousLayerTitle }
                      : {})}
                    {...(layerTitles !== undefined ? { layerTitles } : {})}
                    canRestore={canRestore}
                    onRestore={() => onRestoreSection(entry.key)}
                  />
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* Tab 2: Folded Triggers + Inline Git Field/Text Diffs + Deleted Trigger Diff Cards */}
        <TabsContent value="triggers" className="space-y-3 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-tier2-hint')}
            </span>
            <Button variant="secondary" size="sm" onClick={() => setAddingTrigger(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-triggers-add')}</span>
            </Button>
          </div>

          {addingTrigger && (
            <div className="space-y-2 rounded-lg border border-border-strong bg-surface-canvas p-3">
              <Input
                value={newTriggerId}
                onChange={(event) => setNewTriggerId(event.target.value)}
                placeholder={formatFluentAttribute(l10n, 'lanes-trigger-id-input', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'lanes-trigger-id-input', 'aria-label')}
              />
              <Input
                value={newTriggerAnchors}
                onChange={(event) => setNewTriggerAnchors(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-trigger-anchors-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-trigger-anchors-input',
                  'aria-label',
                )}
              />
              <Input
                value={newTriggerCue}
                onChange={(event) => setNewTriggerCue(event.target.value)}
                placeholder={formatFluentAttribute(l10n, 'lanes-trigger-cue-input', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'lanes-trigger-cue-input', 'aria-label')}
              />
              <Input
                value={newTriggerGuard}
                onChange={(event) => setNewTriggerGuard(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-trigger-guard-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-trigger-guard-input', 'aria-label')}
              />
              <Textarea
                value={newTriggerContent}
                onChange={(event) => setNewTriggerContent(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-trigger-content-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-trigger-content-input',
                  'aria-label',
                )}
                rows={3}
              />
              <div className="flex justify-end gap-1.5">
                <Button variant="ghost" size="sm" onClick={() => setAddingTrigger(false)}>
                  {formatFluentMessage(l10n, 'common-action-cancel')}
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  disabled={
                    newTriggerId.trim().length === 0 || newTriggerContent.trim().length === 0
                  }
                  onClick={() => {
                    const anchors = newTriggerAnchors
                      .split(',')
                      .map((item) => item.trim())
                      .filter((item) => item.length > 0);
                    onUpsertTriggerPatch(newTriggerId.trim(), {
                      ...(anchors.length > 0 ? { anchors } : {}),
                      ...(newTriggerCue.trim().length > 0 ? { cue: newTriggerCue.trim() } : {}),
                      ...(newTriggerGuard.trim().length > 0
                        ? { guard: newTriggerGuard.trim() }
                        : {}),
                      content: newTriggerContent,
                      channel:
                        anchors.length === 0 &&
                        newTriggerCue.trim().length === 0 &&
                        newTriggerGuard.trim().length > 0
                          ? 'rule'
                          : 'lore',
                    });
                    setNewTriggerId('');
                    setNewTriggerAnchors('');
                    setNewTriggerCue('');
                    setNewTriggerGuard('');
                    setNewTriggerContent('');
                    setAddingTrigger(false);
                  }}
                >
                  {formatFluentMessage(l10n, 'common-action-save')}
                </Button>
              </div>
            </div>
          )}

          {folded.triggers.length === 0 && removedTriggers.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border-strong bg-surface-canvas/60 p-4 text-center text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-triggers-empty')}
            </p>
          ) : (
            <div className="space-y-2">
              {folded.triggers.map((trigger) => {
                const prov = folded.provenance.triggers[trigger.id];
                const diff = triggerDiffs[trigger.id];
                return (
                  <TriggerCard
                    key={trigger.id}
                    trigger={trigger}
                    {...(prov !== undefined ? { provenance: prov } : {})}
                    {...(diff !== undefined ? { triggerDiff: diff } : {})}
                    {...(layerTitles !== undefined ? { layerTitles } : {})}
                    onSavePatch={onUpsertTriggerPatch}
                    onSuppress={onSuppressTrigger}
                  />
                );
              })}

              {removedTriggers.map((entry) => {
                const diff = triggerDiffs[entry.key];
                const canRestore = Object.hasOwn(draftTweak.triggers, entry.key);
                const metaParts: string[] = [];
                if (diff?.previous?.guard !== undefined) {
                  metaParts.push(
                    formatFluentMessage(l10n, 'lanes-tier2-when-badge', {
                      when: diff.previous.guard,
                    }),
                  );
                }
                if (diff?.previous !== undefined && diff.previous.anchors.length > 0) {
                  metaParts.push(
                    formatFluentMessage(l10n, 'lanes-tier2-keywords-badge', {
                      keywords: diff.previous.anchors.join(', '),
                    }),
                  );
                }
                return (
                  <DeletedDiffCard
                    key={entry.key}
                    kind="trigger"
                    itemId={entry.key}
                    {...(metaParts.length > 0 ? { deletedMetaSummary: metaParts.join(' · ') } : {})}
                    {...(diff?.previous?.content !== undefined
                      ? { deletedContent: diff.previous.content }
                      : {})}
                    removedByLayerId={diff?.removedByLayerId ?? entry.winningLayerId}
                    removedByLayerTitle={diff?.removedByLayerTitle ?? entry.winningLayerId}
                    {...(diff?.previousLayerId !== undefined
                      ? { previousLayerId: diff.previousLayerId }
                      : entry.originLayerId !== entry.winningLayerId
                        ? { previousLayerId: entry.originLayerId }
                        : {})}
                    {...(diff?.previousLayerTitle !== undefined
                      ? { previousLayerTitle: diff.previousLayerTitle }
                      : {})}
                    {...(layerTitles !== undefined ? { layerTitles } : {})}
                    canRestore={canRestore}
                    onRestore={() => onRestoreTrigger(entry.key)}
                  />
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* Tab 3: Interactive Recursive World State Tree Diff Explorer */}
        <TabsContent value="state" className="space-y-3 pt-2 text-xs">
          <div
            className={
              folded.hasStateTracking
                ? 'flex items-start gap-2.5 rounded-lg border border-accent-primary/40 bg-accent-primary/10 p-3'
                : 'flex items-start gap-2.5 rounded-lg border border-status-success/40 bg-status-success/10 p-3'
            }
          >
            <Database
              className={
                folded.hasStateTracking
                  ? 'mt-0.5 h-4 w-4 shrink-0 text-accent-primary'
                  : 'mt-0.5 h-4 w-4 shrink-0 text-status-success'
              }
              aria-hidden="true"
            />
            <div className="space-y-1">
              <Badge variant={folded.hasStateTracking ? 'accent' : 'success'}>
                {formatFluentMessage(
                  l10n,
                  folded.hasStateTracking
                    ? 'lanes-state-emergent-active-badge'
                    : 'lanes-state-zero-badge',
                )}
              </Badge>
              <p className="text-[11px] text-fg-secondary">
                {formatFluentMessage(
                  l10n,
                  folded.hasStateTracking
                    ? 'lanes-state-emergent-active-desc'
                    : 'lanes-state-zero-desc',
                )}
              </p>
            </div>
          </div>

          {stateTreeDiff.roots.length > 0 && (
            <StateTreeDiffExplorer
              diff={stateTreeDiff}
              {...(layerTitles !== undefined ? { layerTitles } : {})}
              scope="folded-state"
            />
          )}

          {Object.keys(folded.initialWorldState).length > 0 && (
            <CollapsiblePanel
              title={formatFluentMessage(l10n, 'lanes-folded-initial-state-toggle')}
              defaultOpen={false}
            >
              <pre className="max-h-56 overflow-auto rounded bg-surface-canvas p-2.5 font-mono text-[11px] text-fg-secondary">
                {JSON.stringify(folded.initialWorldState, null, 2)}
              </pre>
            </CollapsiblePanel>
          )}
        </TabsContent>

        {/* Tab 4: Folded Capabilities, Tree Diffs, Emergent Tools, Cast & Openings */}
        <TabsContent value="capabilities" className="space-y-3 pt-2 text-xs">
          <div className="space-y-2">
            {FOLDED_CAPABILITY_TOGGLES.map((cap) => {
              const enabled = Object.hasOwn(folded.capabilities, cap.id);
              const prov = folded.provenance.capabilities[cap.id];
              const capDiff = capDiffById.get(cap.id);
              const isDisabledDiff = capDiff !== undefined && !capDiff.active;
              const removerTitle =
                capDiff?.removedByLayerId !== undefined
                  ? resolveLayerDisplayTitle(
                      capDiff.removedByLayerId,
                      layerTitles,
                      capDiff.removedByLayerTitle,
                    )
                  : undefined;
              const prevTitle =
                capDiff?.previousLayerId !== undefined
                  ? resolveLayerDisplayTitle(
                      capDiff.previousLayerId,
                      layerTitles,
                      capDiff.previousLayerTitle,
                    )
                  : capDiff !== undefined
                    ? resolveLayerDisplayTitle(
                        capDiff.originLayerId,
                        layerTitles,
                        capDiff.originLayerTitle,
                      )
                    : undefined;

              return (
                <div
                  key={cap.id}
                  data-capability-row={cap.id}
                  className={
                    isDisabledDiff
                      ? 'space-y-2 rounded-lg border border-status-danger/45 bg-status-danger/10 p-2.5'
                      : 'space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-2.5'
                  }
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-fg-primary">
                        {formatFluentMessage(l10n, cap.labelKey)}
                      </div>
                      <p className="text-[11px] text-fg-muted">
                        {formatFluentMessage(l10n, cap.descKey)}
                      </p>
                    </div>
                    <Switch
                      checked={enabled}
                      aria-label={formatFluentMessage(l10n, cap.labelKey)}
                      onCheckedChange={(checked) => onToggleCapability(cap.id, checked)}
                    />
                  </div>
                  {isDisabledDiff && removerTitle !== undefined && prevTitle !== undefined ? (
                    <div
                      data-capability-disabled-diff={cap.id}
                      className="flex items-center gap-1.5 text-[11px] text-status-danger"
                    >
                      <Ban className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {formatFluentMessage(l10n, 'lanes-diff-cap-disabled-notice', {
                          remover: removerTitle,
                          origin: prevTitle,
                        })}
                      </span>
                    </div>
                  ) : (
                    prov !== undefined && (
                      <ProvenanceBadge
                        entry={prov}
                        {...(layerTitles !== undefined ? { layerTitles } : {})}
                      />
                    )
                  )}
                  {capDiff?.configTreeDiff !== undefined && (
                    <StateTreeDiffExplorer
                      diff={capDiff.configTreeDiff}
                      {...(layerTitles !== undefined ? { layerTitles } : {})}
                      scope={`capability:${cap.id}`}
                      compact={true}
                    />
                  )}
                </div>
              );
            })}
          </div>

          <div className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-3">
            <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
              <Wrench className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-tools-heading')}</span>
            </div>
            {folded.activeToolNames.length === 0 ? (
              <Badge variant="success">{formatFluentMessage(l10n, 'lanes-tools-zero-badge')}</Badge>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {folded.activeToolNames.map((toolName) => (
                  <Badge key={toolName} variant="accent" className="font-mono">
                    {toolName}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          {/* Cast Capability Summary + Config Tree Diff */}
          {(actorProfiles.length > 0 || castDiff?.active === true) && (
            <div
              data-capability-diff-card="cast"
              className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-fg-primary">
                <span>
                  {formatFluentMessage(l10n, 'lanes-actors-heading', {
                    count: actorProfiles.length,
                  })}
                </span>
                {folded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.cast] !== undefined && (
                  <ProvenanceBadge
                    entry={folded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.cast]}
                    {...(layerTitles !== undefined ? { layerTitles } : {})}
                  />
                )}
              </div>
              {actorProfiles.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {actorProfiles.map((actor) => (
                    <Badge key={actor.id} variant="muted">
                      {actor.name}
                    </Badge>
                  ))}
                </div>
              )}
              {castDiff?.configTreeDiff !== undefined && (
                <StateTreeDiffExplorer
                  diff={castDiff.configTreeDiff}
                  {...(layerTitles !== undefined ? { layerTitles } : {})}
                  scope="capability:cast"
                />
              )}
            </div>
          )}

          {/* Openings Capability Summary + Config Tree Diff */}
          {(foldedOpenings.length > 0 || openingsDiff?.active === true) && (
            <div
              data-capability-diff-card="openings"
              className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-fg-primary">
                <div className="flex items-center gap-1.5">
                  <span>{formatFluentMessage(l10n, 'lanes-openings-heading')}</span>
                  <Badge variant="muted">{foldedOpenings.length}</Badge>
                </div>
                {folded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.openings] !== undefined && (
                  <ProvenanceBadge
                    entry={folded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.openings]}
                    {...(layerTitles !== undefined ? { layerTitles } : {})}
                  />
                )}
              </div>
              {foldedOpenings.length > 0 && (
                <ul className="space-y-1.5">
                  {foldedOpenings.map((opening) => (
                    <li
                      key={opening.id}
                      className="rounded border border-border-subtle bg-surface-panel px-2.5 py-1.5"
                    >
                      <div className="font-medium text-fg-primary">{opening.title}</div>
                      <p className="line-clamp-2 text-[11px] text-fg-muted">
                        {opening.segments.map((seg) => seg.markdown).join(' ')}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {openingsDiff?.configTreeDiff !== undefined &&
                openingsDiff.configTreeDiff.counts.totalChanges > 0 && (
                  <StateTreeDiffExplorer
                    diff={openingsDiff.configTreeDiff}
                    {...(layerTitles !== undefined ? { layerTitles } : {})}
                    scope="capability:openings"
                  />
                )}
            </div>
          )}

          {/* Custom Structured JSON Capabilities */}
          {customStructuredCapDiffs.map((capDiff) => (
            <div
              key={capDiff.capabilityId}
              data-capability-diff-card={capDiff.capabilityId}
              className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-fg-primary">
                <span className="font-mono">{capDiff.capabilityId}</span>
                {folded.provenance.capabilities[capDiff.capabilityId] !== undefined && (
                  <ProvenanceBadge
                    entry={folded.provenance.capabilities[capDiff.capabilityId]}
                    {...(layerTitles !== undefined ? { layerTitles } : {})}
                  />
                )}
              </div>
              {capDiff.configTreeDiff !== undefined && (
                <StateTreeDiffExplorer
                  diff={capDiff.configTreeDiff}
                  {...(layerTitles !== undefined ? { layerTitles } : {})}
                  scope={`capability:${capDiff.capabilityId}`}
                />
              )}
            </div>
          ))}

          {/* Non-Toggle Capabilities Disabled (`false`) by Higher Layers */}
          {removedNonToggleCapDiffs.length > 0 && (
            <div className="space-y-2">
              <div className="font-semibold text-status-danger">
                {formatFluentMessage(l10n, 'lanes-diff-cap-removed-heading', {
                  count: removedNonToggleCapDiffs.length,
                })}
              </div>
              {removedNonToggleCapDiffs.map((capDiff) => {
                const removerTitle = resolveLayerDisplayTitle(
                  capDiff.removedByLayerId ?? capDiff.winningLayerId,
                  layerTitles,
                  capDiff.removedByLayerTitle ?? capDiff.winningLayerTitle,
                );
                const prevTitle = resolveLayerDisplayTitle(
                  capDiff.previousLayerId ?? capDiff.originLayerId,
                  layerTitles,
                  capDiff.previousLayerTitle ?? capDiff.originLayerTitle,
                );
                return (
                  <div
                    key={capDiff.capabilityId}
                    data-capability-disabled-diff={capDiff.capabilityId}
                    className="space-y-2 rounded-lg border border-status-danger/45 bg-status-danger/10 p-3"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="danger" className="font-mono text-[10px]">
                        {formatFluentMessage(l10n, 'lanes-diff-status-removed')}
                      </Badge>
                      <span className="font-semibold text-status-danger line-through">
                        {resolveCapabilityDisplayName(l10n, capDiff.capabilityId)}
                      </span>
                    </div>
                    <p className="text-[11px] text-status-danger">
                      {formatFluentMessage(l10n, 'lanes-diff-cap-disabled-notice', {
                        remover: removerTitle,
                        origin: prevTitle,
                      })}
                    </p>
                    {capDiff.configTreeDiff !== undefined && (
                      <StateTreeDiffExplorer
                        diff={capDiff.configTreeDiff}
                        {...(layerTitles !== undefined ? { layerTitles } : {})}
                        scope={`capability-removed:${capDiff.capabilityId}`}
                        compact={true}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </section>
  );
}
