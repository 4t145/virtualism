import { useLocalization } from '@fluent/react';
import {
  formatStateFieldMention,
  type JsonObject,
  jsonObjectSchema,
  type LayerId,
  type LayerProvenanceEntry,
  type PromptLayerDef,
  type StateContractDef,
  type StateFieldSchema,
  stateFieldSchema,
} from '@virtualism/shared';
import { Ban, Check, Database, GitCompare, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { formatFluentAttribute, formatFluentMessage } from '../../../../shared/i18n.ts';
import {
  Badge,
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '../../../../shared/ui.ts';
import type { TreeDiffResult } from '../../model/tree-diff.ts';
import { AiReferenceButton } from '../ai-reference-button.tsx';
import { StateTreeDiffExplorer } from '../state-tree-diff-explorer.tsx';
import { StaticTablesEditor } from './static-tables-editor.tsx';

export interface StateEditorProps {
  readonly draft: PromptLayerDef;
  readonly hasEffectiveState: boolean;
  readonly effectiveTables: Readonly<Record<string, JsonObject>>;
  readonly tableProvenance?: Readonly<Record<string, LayerProvenanceEntry>>;
  readonly stateTreeDiff?: TreeDiffResult;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly inheritedStateContract?: StateContractDef;
  readonly onUpsertStateField: (fieldKey: string, schema: StateFieldSchema | null) => void;
  readonly onRemoveStateFieldKey: (fieldKey: string) => void;
  readonly onSetInitialStateMerge: (initialStateMerge: JsonObject | undefined) => void;
  readonly onUpsertTable: (tableKey: string, data: JsonObject) => void;
  readonly onMaskTable: (tableKey: string) => void;
  readonly onRemoveTableKey: (tableKey: string) => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

type FieldKind = StateFieldSchema['kind'];

interface FieldFormState {
  readonly key: string;
  readonly kind: FieldKind;
  readonly visibility: 'public' | 'secret';
  readonly min: string;
  readonly max: string;
  readonly description: string;
  readonly nestedJson: string;
}

const EMPTY_FIELD_FORM: FieldFormState = {
  key: '',
  kind: 'integer',
  visibility: 'public',
  min: '',
  max: '',
  description: '',
  nestedJson: '{\n  "value": { "kind": "integer" }\n}',
};

const nestedFieldsRecordSchema = z.record(z.string().min(1), stateFieldSchema);

export function StateEditor({
  draft,
  hasEffectiveState,
  effectiveTables,
  tableProvenance,
  stateTreeDiff,
  layerTitles,
  inheritedStateContract,
  onUpsertStateField,
  onRemoveStateFieldKey,
  onSetInitialStateMerge,
  onUpsertTable,
  onMaskTable,
  onRemoveTableKey,
  onReferenceInAiChat,
}: StateEditorProps) {
  const { l10n } = useLocalization();
  const [addingField, setAddingField] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [form, setForm] = useState<FieldFormState>(EMPTY_FIELD_FORM);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const initialMergeObj = draft.state?.initialStateMerge;
  const serializedInitial =
    initialMergeObj !== undefined && Object.keys(initialMergeObj).length > 0
      ? JSON.stringify(initialMergeObj, null, 2)
      : '{}';
  const [initialJsonText, setInitialJsonText] = useState(serializedInitial);
  const [initialJsonError, setInitialJsonError] = useState<string | null>(null);
  const [initialSavedNotice, setInitialSavedNotice] = useState(false);

  useEffect(() => {
    setInitialJsonText(serializedInitial);
    setInitialJsonError(null);
  }, [serializedInitial]);

  const fieldEntries = Object.entries(draft.state?.fieldsPatch ?? {});
  const maskableInheritedKeys = Object.keys(inheritedStateContract?.fields ?? {}).filter(
    (key) =>
      !(draft.state?.fieldsPatch !== undefined && Object.hasOwn(draft.state.fieldsPatch, key)),
  );

  const openNewField = (): void => {
    setEditingKey(null);
    setForm(EMPTY_FIELD_FORM);
    setFieldError(null);
    setAddingField(true);
  };

  const openEditField = (key: string, schema: StateFieldSchema): void => {
    setAddingField(false);
    setEditingKey(key);
    setFieldError(null);
    setForm({
      key,
      kind: schema.kind,
      visibility: schema.visibility ?? 'public',
      min:
        (schema.kind === 'integer' || schema.kind === 'number') && schema.min !== undefined
          ? String(schema.min)
          : '',
      max:
        (schema.kind === 'integer' || schema.kind === 'number') && schema.max !== undefined
          ? String(schema.max)
          : '',
      description: schema.kind !== 'object' ? (schema.description ?? '') : '',
      nestedJson:
        schema.kind === 'object'
          ? JSON.stringify(schema.properties, null, 2)
          : schema.kind === 'collection'
            ? JSON.stringify(schema.itemFields, null, 2)
            : EMPTY_FIELD_FORM.nestedJson,
    });
  };

  const handleSaveField = (): void => {
    setFieldError(null);
    const cleanKey = form.key.trim();
    if (cleanKey.length === 0) {
      return;
    }

    const vis = form.visibility;
    const desc = form.description.trim();

    if (form.kind === 'integer' || form.kind === 'number') {
      const minVal = Number(form.min.trim());
      const maxVal = Number(form.max.trim());
      const hasMin = form.min.trim().length > 0 && Number.isFinite(minVal);
      const hasMax = form.max.trim().length > 0 && Number.isFinite(maxVal);
      onUpsertStateField(cleanKey, {
        kind: form.kind,
        visibility: vis,
        ...(hasMin ? { min: minVal } : {}),
        ...(hasMax ? { max: maxVal } : {}),
        ...(desc.length > 0 ? { description: desc } : {}),
      });
    } else if (form.kind === 'string' || form.kind === 'boolean') {
      onUpsertStateField(cleanKey, {
        kind: form.kind,
        visibility: vis,
        ...(desc.length > 0 ? { description: desc } : {}),
      });
    } else {
      let parsedNested: Readonly<Record<string, StateFieldSchema>>;
      try {
        const raw: unknown = JSON.parse(form.nestedJson);
        const res = nestedFieldsRecordSchema.safeParse(raw);
        if (!res.success) {
          setFieldError(formatFluentMessage(l10n, 'lanes-editor-state-nested-invalid'));
          return;
        }
        parsedNested = res.data;
      } catch {
        setFieldError(formatFluentMessage(l10n, 'lanes-editor-state-nested-invalid'));
        return;
      }

      if (form.kind === 'object') {
        onUpsertStateField(cleanKey, {
          kind: 'object',
          visibility: vis,
          properties: parsedNested,
        });
      } else {
        onUpsertStateField(cleanKey, {
          kind: 'collection',
          visibility: vis,
          itemFields: parsedNested,
          ...(desc.length > 0 ? { description: desc } : {}),
        });
      }
    }

    setAddingField(false);
    setEditingKey(null);
    setForm(EMPTY_FIELD_FORM);
  };

  const handleApplyInitialJson = (): void => {
    setInitialJsonError(null);
    setInitialSavedNotice(false);
    const trimmed = initialJsonText.trim();
    if (trimmed.length === 0 || trimmed === '{}') {
      onSetInitialStateMerge(undefined);
      setInitialSavedNotice(true);
      return;
    }
    try {
      const raw: unknown = JSON.parse(trimmed);
      const parsed = jsonObjectSchema.safeParse(raw);
      if (!parsed.success) {
        setInitialJsonError(formatFluentMessage(l10n, 'lanes-editor-state-json-invalid'));
        return;
      }
      onSetInitialStateMerge(Object.keys(parsed.data).length > 0 ? parsed.data : undefined);
      setInitialSavedNotice(true);
    } catch {
      setInitialJsonError(formatFluentMessage(l10n, 'lanes-editor-state-json-invalid'));
    }
  };

  const renderFieldForm = (isNewEntry: boolean) => (
    <div
      data-state-field-form="true"
      className="space-y-2.5 rounded-lg border border-accent-primary/40 bg-surface-canvas p-3"
    >
      <div className="grid gap-2 sm:grid-cols-3">
        <Input
          value={form.key}
          disabled={!isNewEntry}
          onChange={(event) => setForm((prev) => ({ ...prev, key: event.target.value }))}
          placeholder={formatFluentAttribute(l10n, 'lanes-editor-state-key-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-editor-state-key-input', 'aria-label')}
          className="font-mono text-xs"
        />

        <Select
          value={form.kind}
          onValueChange={(next) => {
            if (
              next === 'integer' ||
              next === 'number' ||
              next === 'string' ||
              next === 'boolean' ||
              next === 'object' ||
              next === 'collection'
            ) {
              setForm((prev) => ({ ...prev, kind: next }));
            }
          }}
        >
          <SelectTrigger
            aria-label={formatFluentMessage(l10n, 'lanes-editor-state-kind-label')}
            className="h-9 text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="integer">
              {formatFluentMessage(l10n, 'lanes-state-kind-integer')}
            </SelectItem>
            <SelectItem value="number">
              {formatFluentMessage(l10n, 'lanes-state-kind-number')}
            </SelectItem>
            <SelectItem value="string">
              {formatFluentMessage(l10n, 'lanes-state-kind-string')}
            </SelectItem>
            <SelectItem value="boolean">
              {formatFluentMessage(l10n, 'lanes-state-kind-boolean')}
            </SelectItem>
            <SelectItem value="object">
              {formatFluentMessage(l10n, 'lanes-state-kind-object')}
            </SelectItem>
            <SelectItem value="collection">
              {formatFluentMessage(l10n, 'lanes-state-kind-collection')}
            </SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={form.visibility}
          onValueChange={(next) => {
            if (next === 'public' || next === 'secret') {
              setForm((prev) => ({ ...prev, visibility: next }));
            }
          }}
        >
          <SelectTrigger
            aria-label={formatFluentMessage(l10n, 'lanes-editor-state-visibility-label')}
            className="h-9 text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="public">
              {formatFluentMessage(l10n, 'lanes-state-visibility-public')}
            </SelectItem>
            <SelectItem value="secret">
              {formatFluentMessage(l10n, 'lanes-state-visibility-secret')}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      {(form.kind === 'integer' || form.kind === 'number') && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Input
            type="number"
            value={form.min}
            onChange={(event) => setForm((prev) => ({ ...prev, min: event.target.value }))}
            placeholder={formatFluentAttribute(l10n, 'lanes-editor-state-min-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'lanes-editor-state-min-input', 'aria-label')}
            className="font-mono text-xs"
          />
          <Input
            type="number"
            value={form.max}
            onChange={(event) => setForm((prev) => ({ ...prev, max: event.target.value }))}
            placeholder={formatFluentAttribute(l10n, 'lanes-editor-state-max-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'lanes-editor-state-max-input', 'aria-label')}
            className="font-mono text-xs"
          />
        </div>
      )}

      {form.kind !== 'object' && (
        <Input
          value={form.description}
          onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
          placeholder={formatFluentAttribute(l10n, 'lanes-editor-state-desc-input', 'placeholder')}
          aria-label={formatFluentAttribute(l10n, 'lanes-editor-state-desc-input', 'aria-label')}
          className="text-xs"
        />
      )}

      {(form.kind === 'object' || form.kind === 'collection') && (
        <div className="space-y-1">
          <div className="text-[11px] text-fg-muted">
            {formatFluentMessage(
              l10n,
              form.kind === 'object'
                ? 'lanes-editor-state-object-props-hint'
                : 'lanes-editor-state-collection-items-hint',
            )}
          </div>
          <Textarea
            value={form.nestedJson}
            onChange={(event) => setForm((prev) => ({ ...prev, nestedJson: event.target.value }))}
            aria-label={formatFluentAttribute(
              l10n,
              'lanes-editor-state-nested-input',
              'aria-label',
            )}
            className="font-mono text-[11px]"
            rows={4}
          />
        </div>
      )}

      {fieldError !== null && <Badge variant="danger">{fieldError}</Badge>}

      <div className="flex justify-end gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setAddingField(false);
            setEditingKey(null);
            setFieldError(null);
          }}
        >
          {formatFluentMessage(l10n, 'common-action-cancel')}
        </Button>
        <Button
          variant="default"
          size="sm"
          disabled={form.key.trim().length === 0}
          onClick={handleSaveField}
        >
          {formatFluentMessage(l10n, 'common-action-save')}
        </Button>
      </div>
    </div>
  );

  return (
    <div data-editor-panel="state" className="space-y-3.5 text-xs">
      {/* Emergent Law Status Banner */}
      <div
        data-state-emergent-banner={hasEffectiveState ? 'active' : 'zero'}
        className={
          hasEffectiveState
            ? 'flex items-start gap-2.5 rounded-lg border border-accent-primary/40 bg-accent-primary/10 p-3'
            : 'flex items-start gap-2.5 rounded-lg border border-status-success/40 bg-status-success/10 p-3'
        }
      >
        <Database
          className={
            hasEffectiveState
              ? 'mt-0.5 h-4 w-4 shrink-0 text-accent-primary'
              : 'mt-0.5 h-4 w-4 shrink-0 text-status-success'
          }
          aria-hidden="true"
        />
        <div className="space-y-1">
          <Badge variant={hasEffectiveState ? 'accent' : 'success'}>
            {formatFluentMessage(
              l10n,
              hasEffectiveState ? 'lanes-state-emergent-active-badge' : 'lanes-state-zero-badge',
            )}
          </Badge>
          <p className="text-[11px] leading-relaxed text-fg-secondary">
            {formatFluentMessage(
              l10n,
              hasEffectiveState ? 'lanes-state-emergent-active-desc' : 'lanes-state-zero-desc',
            )}
          </p>
        </div>
      </div>

      {/* Live State Tree Diff Preview vs Lower Base */}
      {stateTreeDiff !== undefined && stateTreeDiff.roots.length > 0 && (
        <section
          data-state-editor-tree-diff="true"
          className="space-y-2 rounded-lg border border-accent-primary/30 bg-surface-canvas p-3"
        >
          <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
            <GitCompare className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-diff-single-layer-state-heading')}</span>
          </div>
          <StateTreeDiffExplorer
            diff={stateTreeDiff}
            {...(layerTitles !== undefined ? { layerTitles } : {})}
            {...(onReferenceInAiChat !== undefined
              ? { onReferenceStateField: onReferenceInAiChat }
              : {})}
            scope="state-editor-preview"
          />
        </section>
      )}

      {/* Visual Field Schema Builder */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-fg-primary">
            {formatFluentMessage(l10n, 'lanes-editor-state-fields-heading')}
          </span>
          <Button variant="secondary" size="sm" onClick={openNewField}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-editor-state-add-field')}</span>
          </Button>
        </div>

        {addingField && renderFieldForm(true)}

        {fieldEntries.length === 0 && !addingField ? (
          <p className="rounded-lg border border-dashed border-border-strong bg-surface-canvas/50 p-3 text-center text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-editor-state-fields-empty')}
          </p>
        ) : (
          <ul className="space-y-1.5">
            {fieldEntries.map(([fieldKey, schema]) => {
              if (schema === null) {
                return (
                  <li
                    key={fieldKey}
                    data-draft-state-field={fieldKey}
                    className="flex items-center justify-between gap-2 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2"
                  >
                    <div className="flex items-center gap-2">
                      <Badge variant="danger" className="font-mono">
                        ✕
                      </Badge>
                      <span className="font-mono text-fg-primary line-through">{fieldKey}</span>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2"
                      onClick={() => onRemoveStateFieldKey(fieldKey)}
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>{formatFluentMessage(l10n, 'lanes-action-restore')}</span>
                    </Button>
                  </li>
                );
              }

              if (editingKey === fieldKey) {
                return <li key={fieldKey}>{renderFieldForm(false)}</li>;
              }

              return (
                <li
                  key={fieldKey}
                  data-draft-state-field={fieldKey}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-semibold text-fg-primary">{fieldKey}</span>
                      <Badge variant="muted" className="font-mono text-[10px]">
                        {schema.kind}
                      </Badge>
                      <Badge
                        variant={schema.visibility === 'secret' ? 'warning' : 'muted'}
                        className="text-[10px]"
                      >
                        {formatFluentMessage(
                          l10n,
                          schema.visibility === 'secret'
                            ? 'lanes-state-visibility-secret'
                            : 'lanes-state-visibility-public',
                        )}
                      </Badge>
                      {(schema.kind === 'integer' || schema.kind === 'number') &&
                        (schema.min !== undefined || schema.max !== undefined) && (
                          <Badge variant="muted" className="font-mono text-[10px]">
                            {`${schema.min ?? '−∞'}..${schema.max ?? '+∞'}`}
                          </Badge>
                        )}
                    </div>
                    {schema.kind !== 'object' && schema.description !== undefined && (
                      <p className="text-[11px] text-fg-muted">{schema.description}</p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    {onReferenceInAiChat !== undefined && (
                      <AiReferenceButton
                        mention={formatStateFieldMention(fieldKey, draft.id)}
                        onReference={onReferenceInAiChat}
                      />
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      aria-label={formatFluentMessage(l10n, 'common-action-edit')}
                      onClick={() => openEditField(fieldKey, schema)}
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      aria-label={formatFluentMessage(l10n, 'common-action-remove')}
                      onClick={() => onRemoveStateFieldKey(fieldKey)}
                    >
                      <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Mask Inherited State Fields */}
      {maskableInheritedKeys.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas/60 p-3">
          <div className="flex items-center gap-1.5 font-medium text-fg-secondary">
            <Ban className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-editor-mask-state-heading')}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {maskableInheritedKeys.map((key) => (
              <Button
                key={key}
                variant="outline"
                size="sm"
                className="h-7 px-2 font-mono text-[11px]"
                onClick={() => onUpsertStateField(key, null)}
              >
                <span>✕</span>
                <span>{key}</span>
              </Button>
            ))}
          </div>
        </div>
      )}

      {/* Validated Initial State JSON Merge Editor */}
      <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-fg-primary">
            {formatFluentMessage(l10n, 'lanes-editor-initial-state-heading')}
          </span>
          <Button variant="secondary" size="sm" onClick={handleApplyInitialJson}>
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-editor-apply-json-btn')}</span>
          </Button>
        </div>

        <Textarea
          value={initialJsonText}
          onChange={(event) => {
            setInitialJsonText(event.target.value);
            setInitialSavedNotice(false);
          }}
          aria-label={formatFluentAttribute(l10n, 'lanes-editor-initial-state-input', 'aria-label')}
          className="font-mono text-[11px]"
          rows={5}
        />

        {initialJsonError !== null && <Badge variant="danger">{initialJsonError}</Badge>}
        {initialSavedNotice && initialJsonError === null && (
          <Badge variant="success">
            {formatFluentMessage(l10n, 'lanes-editor-state-json-applied')}
          </Badge>
        )}
      </div>

      {/* Static Lookup Tables (`tables`, zero prompt tokens) */}
      <StaticTablesEditor
        draft={draft}
        effectiveTables={effectiveTables}
        {...(tableProvenance !== undefined ? { tableProvenance } : {})}
        onUpsertTable={onUpsertTable}
        onMaskTable={onMaskTable}
        onRemoveTableKey={onRemoveTableKey}
        {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
      />
    </div>
  );
}
