import { useLocalization } from '@fluent/react';
import {
  type CapabilityConfigValue,
  compareUtf16,
  type FoldedLayerComposition,
  isPlainObject,
  type JsonObject,
  jsonObjectSchema,
  type LayerId,
  type PromptLayerDef,
} from '@virtualism/shared';
import { Ban, Check, Cpu, Plus, Puzzle, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../../shared/i18n.ts';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  TavernJsonTree,
  Textarea,
  useTavernStudioState,
} from '../../../../shared/ui.ts';
import { resolveLayerKind } from '../../model/folder-tags.ts';
import type { CapabilityDiffEntry } from '../../model/tree-diff.ts';
import { ProvenanceBadge } from '../provenance-badge.tsx';
import { StateTreeDiffExplorer } from '../state-tree-diff-explorer.tsx';

export interface CapabilitiesHostEditorProps {
  readonly draft: PromptLayerDef;
  /** Optional owning root project ID threaded into registered capability panels. */
  readonly projectId?: LayerId;
  readonly inheritedCapabilities: Readonly<Record<string, true | JsonObject>>;
  readonly effectiveFolded: FoldedLayerComposition;
  readonly capabilityDiffs?: readonly CapabilityDiffEntry[];
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly readOnly?: boolean;
  readonly onMountCapability?: (capId: string, initialValue: CapabilityConfigValue) => void;
  readonly onSetCapabilityConfig?: (capId: string, value: CapabilityConfigValue) => void;
  readonly onMaskCapability?: (capId: string) => void;
  readonly onRemoveCapabilityKey?: (capId: string) => void;
  readonly onPromoteToRecipe?: () => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

interface GenericJsonCapabilityEditorProps {
  readonly capabilityId: string;
  readonly config: true | JsonObject;
  readonly readOnly: boolean;
  readonly onChangeConfig: (next: CapabilityConfigValue) => void;
}

function GenericJsonCapabilityEditor({
  capabilityId,
  config,
  readOnly,
  onChangeConfig,
}: GenericJsonCapabilityEditorProps) {
  const { l10n } = useLocalization();
  const serialized = useMemo(
    () => (isPlainObject(config) ? JSON.stringify(config, null, 2) : 'true'),
    [config],
  );
  const [jsonText, setJsonText] = useState(serialized);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [editingJson, setEditingJson] = useState(false);

  useEffect(() => {
    setJsonText(serialized);
    setJsonError(null);
  }, [serialized]);

  const handleApply = (): void => {
    setJsonError(null);
    const trimmed = jsonText.trim();
    if (trimmed === '' || trimmed === 'true') {
      onChangeConfig(true);
      setEditingJson(false);
      return;
    }
    try {
      const parsedRaw: unknown = JSON.parse(trimmed);
      if (parsedRaw === true) {
        onChangeConfig(true);
        setEditingJson(false);
        return;
      }
      const objRes = jsonObjectSchema.safeParse(parsedRaw);
      if (!objRes.success) {
        setJsonError(formatFluentMessage(l10n, 'lanes-cap-generic-json-invalid'));
        return;
      }
      onChangeConfig(objRes.data);
      setEditingJson(false);
    } catch {
      setJsonError(formatFluentMessage(l10n, 'lanes-cap-generic-json-invalid'));
    }
  };

  return (
    <div data-capability-generic-fallback={capabilityId} className="space-y-2 text-xs">
      {isPlainObject(config) ? (
        <div className="max-h-52 overflow-auto rounded border border-border-subtle bg-surface-panel p-2">
          <TavernJsonTree
            data={config}
            label={capabilityId}
            copyable={true}
            expandTopLevel={true}
          />
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <Badge variant="success" className="text-[10px]">
            {formatFluentMessage(l10n, 'lanes-base-readonly-cap-enabled')}
          </Badge>
        </div>
      )}

      {!readOnly && (
        <div className="space-y-1.5">
          {!editingJson ? (
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2 text-[11px]"
              data-edit-generic-capability-json={capabilityId}
              onClick={() => setEditingJson(true)}
            >
              <span>{formatFluentMessage(l10n, 'lanes-cap-generic-edit-json-btn')}</span>
            </Button>
          ) : (
            <div className="space-y-2 rounded-md border border-accent-primary/40 bg-surface-panel p-2.5">
              <Textarea
                value={jsonText}
                data-generic-capability-json-input={capabilityId}
                onChange={(event) => {
                  setJsonText(event.target.value);
                  setJsonError(null);
                }}
                aria-label={formatFluentAttribute(
                  l10n,
                  'lanes-cap-generic-json-input',
                  'aria-label',
                )}
                rows={4}
                className="font-mono text-[11px]"
              />
              {jsonError !== null && <Badge variant="danger">{jsonError}</Badge>}
              <div className="flex justify-end gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setJsonText(serialized);
                    setJsonError(null);
                    setEditingJson(false);
                  }}
                >
                  {formatFluentMessage(l10n, 'common-action-cancel')}
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  data-apply-generic-capability-json={capabilityId}
                  onClick={handleApply}
                >
                  <Check className="h-3 w-3" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'lanes-cap-generic-apply-json-btn')}</span>
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * 100% Domain-Agnostic Dynamic Secondary Capability Host (`扩展能力`).
 * Queries `ctx.tavernStudio` (`TavernStudioService`) reactively to mount, configure, override,
 * mask, or unmount any registered capability plugin OR arbitrary custom capability IDs with a
 * generic `TavernJsonTree` + JSON editor fallback.
 */
export function CapabilitiesHostEditor({
  draft,
  projectId,
  inheritedCapabilities,
  effectiveFolded,
  capabilityDiffs,
  layerTitles,
  readOnly = false,
  onMountCapability,
  onSetCapabilityConfig,
  onMaskCapability,
  onRemoveCapabilityKey,
  onPromoteToRecipe,
  onReferenceInAiChat,
}: CapabilitiesHostEditorProps) {
  const { l10n } = useLocalization();
  const { snapshot: studioSnapshot, service: studioService } = useTavernStudioState();

  const [pickerOpen, setPickerOpen] = useState(false);
  const [customCapId, setCustomCapId] = useState('');
  const [customCapJson, setCustomCapJson] = useState('');
  const [customCapError, setCustomCapError] = useState<string | null>(null);

  const draftKind = resolveLayerKind(draft);
  const ownCaps = draft.capabilities ?? {};

  const capDiffById = useMemo(() => {
    const map = new Map<string, CapabilityDiffEntry>();
    for (const item of capabilityDiffs ?? []) {
      map.set(item.capabilityId, item);
    }
    return map;
  }, [capabilityDiffs]);

  // Deterministic ordering: registered capabilities in registry order first, then unregistered custom IDs
  const visibleCapabilityIds = useMemo(() => {
    const keySet = new Set<string>(Object.keys(ownCaps));
    if (!readOnly) {
      for (const inheritedId of Object.keys(inheritedCapabilities)) {
        keySet.add(inheritedId);
      }
    }
    const ordered: string[] = [];
    for (const reg of studioSnapshot.capabilities) {
      if (keySet.has(reg.capabilityId)) {
        ordered.push(reg.capabilityId);
        keySet.delete(reg.capabilityId);
      }
    }
    const remaining = [...keySet].sort(compareUtf16);
    return [...ordered, ...remaining];
  }, [ownCaps, inheritedCapabilities, readOnly, studioSnapshot.capabilities]);

  const isCapabilityCurrentlyActive = (capId: string): boolean => {
    if (Object.hasOwn(ownCaps, capId)) {
      const ownVal = ownCaps[capId];
      return ownVal !== false && ownVal !== null && ownVal !== undefined;
    }
    return Object.hasOwn(inheritedCapabilities, capId);
  };

  const handleMountRegistered = (capId: string, defaultVal: CapabilityConfigValue): void => {
    onMountCapability?.(capId, defaultVal);
    setPickerOpen(false);
  };

  const handleMountCustom = (): void => {
    setCustomCapError(null);
    const cleanId = customCapId.trim();
    if (cleanId.length === 0) {
      setCustomCapError(formatFluentMessage(l10n, 'lanes-cap-custom-id-required'));
      return;
    }
    let parsedValue: CapabilityConfigValue = true;
    const trimmedJson = customCapJson.trim();
    if (trimmedJson.length > 0 && trimmedJson !== 'true') {
      try {
        const raw: unknown = JSON.parse(trimmedJson);
        if (raw === true) {
          parsedValue = true;
        } else {
          const objRes = jsonObjectSchema.safeParse(raw);
          if (!objRes.success) {
            setCustomCapError(formatFluentMessage(l10n, 'lanes-cap-generic-json-invalid'));
            return;
          }
          parsedValue = objRes.data;
        }
      } catch {
        setCustomCapError(formatFluentMessage(l10n, 'lanes-cap-generic-json-invalid'));
        return;
      }
    }
    onMountCapability?.(cleanId, parsedValue);
    setCustomCapId('');
    setCustomCapJson('');
    setPickerOpen(false);
  };

  const openPicker = (): void => {
    setCustomCapId('');
    setCustomCapJson('');
    setCustomCapError(null);
    setPickerOpen(true);
  };

  return (
    <div data-editor-panel="capabilities" className="space-y-3 text-xs">
      {!readOnly && visibleCapabilityIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
            <Puzzle className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-cap-host-heading')}</span>
            <Badge variant="muted" className="font-mono text-[10px]">
              {visibleCapabilityIds.length}
            </Badge>
          </div>
          <Button
            variant="secondary"
            size="sm"
            data-mount-capability-btn="true"
            onClick={openPicker}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-cap-mount-btn')}</span>
          </Button>
        </div>
      )}

      {visibleCapabilityIds.length === 0 ? (
        <div
          data-capabilities-empty="true"
          className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border-strong bg-surface-canvas/50 px-4 py-7 text-center"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-elevated text-fg-muted">
            <Cpu className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="font-medium text-fg-primary">
              {formatFluentMessage(
                l10n,
                readOnly ? 'lanes-base-readonly-caps-empty' : 'lanes-cap-host-empty-title',
              )}
            </p>
            {!readOnly && (
              <p className="max-w-md text-[11px] leading-relaxed text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-cap-host-empty-desc')}
              </p>
            )}
          </div>
          {!readOnly && (
            <Button
              variant="secondary"
              size="sm"
              data-mount-capability-btn="true"
              onClick={openPicker}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-cap-mount-btn')}</span>
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleCapabilityIds.map((capId) => {
            const registration = studioService.getCapability(capId);
            const displayLabel = registration !== undefined ? registration.label() : capId;
            const hasOwn = Object.hasOwn(ownCaps, capId);
            const ownVal = hasOwn ? ownCaps[capId] : undefined;
            const inheritedVal = Object.hasOwn(inheritedCapabilities, capId)
              ? inheritedCapabilities[capId]
              : undefined;
            const isMasked = ownVal === false || ownVal === null;
            const capDiff = capDiffById.get(capId);
            const provenance = effectiveFolded.provenance.capabilities[capId];

            if (isMasked) {
              return (
                <div
                  key={capId}
                  data-capability-card={capId}
                  data-capability-state="masked"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2.5"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <Badge variant="danger" className="font-mono text-[10px]">
                      ✕
                    </Badge>
                    <span className="truncate font-semibold text-fg-primary line-through">
                      {displayLabel}
                    </span>
                    {displayLabel !== capId && (
                      <Badge variant="muted" className="font-mono text-[10px]">
                        {capId}
                      </Badge>
                    )}
                    <span className="text-[11px] text-status-danger">
                      {formatFluentMessage(l10n, 'lanes-cap-masked-badge')}
                    </span>
                  </div>

                  {!readOnly && onRemoveCapabilityKey !== undefined && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[11px]"
                      data-restore-capability={capId}
                      onClick={() => onRemoveCapabilityKey(capId)}
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>{formatFluentMessage(l10n, 'lanes-cap-restore-inherited-btn')}</span>
                    </Button>
                  )}
                </div>
              );
            }

            const effectiveVal: true | JsonObject =
              (!readOnly ? effectiveFolded.capabilities[capId] : undefined) ??
              ownVal ??
              inheritedVal ??
              true;
            const PanelComponent = registration?.PanelComponent;

            return (
              <div
                key={capId}
                data-capability-card={capId}
                data-capability-state={hasOwn ? 'own' : 'inherited'}
                className="space-y-2.5 rounded-lg border border-border-subtle bg-surface-canvas p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-fg-primary">{displayLabel}</span>
                    {displayLabel !== capId && (
                      <Badge variant="muted" className="font-mono text-[10px]">
                        {capId}
                      </Badge>
                    )}
                    {!readOnly && (
                      <Badge
                        variant={
                          !hasOwn ? 'muted' : inheritedVal !== undefined ? 'warning' : 'accent'
                        }
                        className="text-[10px]"
                      >
                        {formatFluentMessage(
                          l10n,
                          !hasOwn
                            ? 'lanes-cap-source-inherited'
                            : inheritedVal !== undefined
                              ? 'lanes-cap-source-override'
                              : 'lanes-cap-source-own',
                        )}
                      </Badge>
                    )}
                    {provenance !== undefined && provenance.steps.length > 1 && (
                      <ProvenanceBadge
                        entry={provenance}
                        {...(layerTitles !== undefined ? { layerTitles } : {})}
                      />
                    )}
                  </div>

                  {!readOnly && (
                    <div className="flex shrink-0 items-center gap-1">
                      {hasOwn &&
                        inheritedVal !== undefined &&
                        onRemoveCapabilityKey !== undefined && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-[11px] text-fg-secondary"
                            data-revert-capability={capId}
                            onClick={() => onRemoveCapabilityKey(capId)}
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            <span>
                              {formatFluentMessage(l10n, 'lanes-cap-revert-override-btn')}
                            </span>
                          </Button>
                        )}
                      {inheritedVal !== undefined
                        ? onMaskCapability !== undefined && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-[11px] text-fg-muted hover:text-status-danger"
                              data-unmount-capability={capId}
                              onClick={() => onMaskCapability(capId)}
                            >
                              <Ban className="h-3 w-3" aria-hidden="true" />
                              <span>{formatFluentMessage(l10n, 'lanes-cap-mask-btn')}</span>
                            </Button>
                          )
                        : onRemoveCapabilityKey !== undefined && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-[11px] text-fg-muted hover:text-status-danger"
                              data-unmount-capability={capId}
                              onClick={() => onRemoveCapabilityKey(capId)}
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                              <span>{formatFluentMessage(l10n, 'lanes-cap-unmount-btn')}</span>
                            </Button>
                          )}
                    </div>
                  )}
                </div>

                {PanelComponent !== undefined ? (
                  <PanelComponent
                    capabilityId={capId}
                    layerKind={draftKind}
                    layerId={hasOwn ? draft.id : (provenance?.winningLayerId ?? draft.id)}
                    projectId={projectId ?? draft.ownerProjectId ?? draft.id}
                    config={effectiveVal}
                    {...(inheritedVal !== undefined ? { inheritedConfig: inheritedVal } : {})}
                    readOnly={readOnly}
                    onChangeConfig={(next) => onSetCapabilityConfig?.(capId, next)}
                    {...(onPromoteToRecipe !== undefined ? { onPromoteToRecipe } : {})}
                    {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
                  />
                ) : (
                  <GenericJsonCapabilityEditor
                    capabilityId={capId}
                    config={effectiveVal}
                    readOnly={readOnly}
                    onChangeConfig={(next) => onSetCapabilityConfig?.(capId, next)}
                  />
                )}

                {capDiff?.configTreeDiff !== undefined &&
                  capDiff.configTreeDiff.counts.totalChanges > 0 && (
                    <StateTreeDiffExplorer
                      diff={capDiff.configTreeDiff}
                      {...(layerTitles !== undefined ? { layerTitles } : {})}
                      scope={`editor-cap:${capId}`}
                      compact={true}
                    />
                  )}
              </div>
            );
          })}
        </div>
      )}

      {/* Dynamic Capability Picker Dialog */}
      {!readOnly && (
        <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
          <DialogContent
            data-capability-picker="true"
            className="flex max-h-[85vh] max-w-xl flex-col gap-3.5 overflow-hidden"
          >
            <DialogHeader>
              <DialogTitle>{formatFluentMessage(l10n, 'lanes-cap-picker-title')}</DialogTitle>
              <DialogDescription>
                {formatFluentMessage(l10n, 'lanes-cap-picker-desc')}
              </DialogDescription>
            </DialogHeader>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 text-xs">
              {studioSnapshot.capabilities.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 p-4 text-center text-fg-muted">
                  {formatFluentMessage(l10n, 'lanes-cap-picker-no-registered')}
                </p>
              ) : (
                <ul className="space-y-2">
                  {studioSnapshot.capabilities.map((reg) => {
                    const alreadyActive = isCapabilityCurrentlyActive(reg.capabilityId);
                    const descText = reg.description?.();
                    return (
                      <li
                        key={reg.capabilityId}
                        data-capability-picker-row={reg.capabilityId}
                        className="flex items-start justify-between gap-3 rounded-lg border border-border-subtle bg-surface-canvas p-3"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-fg-primary">{reg.label()}</span>
                            <Badge variant="muted" className="font-mono text-[10px]">
                              {reg.capabilityId}
                            </Badge>
                            {reg.recommendedKind === 'vrecipe' && (
                              <Badge variant="warning" className="text-[10px]">
                                {formatFluentMessage(l10n, 'lanes-cap-picker-recipe-recommended')}
                              </Badge>
                            )}
                          </div>
                          {descText !== undefined && descText.trim().length > 0 && (
                            <p className="text-[11px] leading-relaxed text-fg-muted">{descText}</p>
                          )}
                        </div>

                        {alreadyActive ? (
                          <Badge variant="success" className="shrink-0 gap-1 px-2 py-1 text-[11px]">
                            <Check className="h-3 w-3" aria-hidden="true" />
                            <span>{formatFluentMessage(l10n, 'lanes-cap-picker-mounted')}</span>
                          </Badge>
                        ) : (
                          <Button
                            variant="default"
                            size="sm"
                            className="h-7 shrink-0 px-2.5 text-xs"
                            data-mount-capability-option={reg.capabilityId}
                            onClick={() =>
                              handleMountRegistered(reg.capabilityId, reg.defaultValue())
                            }
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {formatFluentMessage(l10n, 'lanes-cap-picker-mount-action')}
                            </span>
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              {/* Custom Unregistered Capability ID Mounting */}
              <div className="space-y-2 border-t border-border-subtle pt-3">
                <div className="font-semibold text-fg-primary">
                  {formatFluentMessage(l10n, 'lanes-cap-custom-heading')}
                </div>
                <p className="text-[11px] text-fg-muted">
                  {formatFluentMessage(l10n, 'lanes-cap-custom-desc')}
                </p>
                <div className="space-y-2">
                  <Input
                    value={customCapId}
                    data-custom-capability-input="true"
                    onChange={(event) => {
                      setCustomCapId(event.target.value);
                      setCustomCapError(null);
                    }}
                    placeholder={formatFluentAttribute(
                      l10n,
                      'lanes-cap-custom-id-input',
                      'placeholder',
                    )}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'lanes-cap-custom-id-input',
                      'aria-label',
                    )}
                    className="h-8 font-mono text-xs"
                  />
                  <Textarea
                    value={customCapJson}
                    data-custom-capability-json-input="true"
                    onChange={(event) => {
                      setCustomCapJson(event.target.value);
                      setCustomCapError(null);
                    }}
                    placeholder={formatFluentAttribute(
                      l10n,
                      'lanes-cap-custom-json-input',
                      'placeholder',
                    )}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'lanes-cap-custom-json-input',
                      'aria-label',
                    )}
                    rows={2}
                    className="font-mono text-[11px]"
                  />
                  {customCapError !== null && <Badge variant="danger">{customCapError}</Badge>}
                  <div className="flex justify-end">
                    <Button
                      variant="secondary"
                      size="sm"
                      data-mount-custom-capability-btn="true"
                      disabled={customCapId.trim().length === 0}
                      onClick={handleMountCustom}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{formatFluentMessage(l10n, 'lanes-cap-custom-mount-btn')}</span>
                    </Button>
                  </div>
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button variant="secondary" size="sm" onClick={() => setPickerOpen(false)}>
                {formatFluentMessage(l10n, 'common-action-close')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
