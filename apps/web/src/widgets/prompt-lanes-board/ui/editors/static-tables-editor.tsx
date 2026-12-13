import { useLocalization } from '@fluent/react';
import {
  formatTableMention,
  type JsonObject,
  jsonObjectSchema,
  type LayerProvenanceEntry,
  type PromptLayerDef,
} from '@virtualism/shared';
import { Pencil, Plus, Table2, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../../shared/i18n.ts';
import {
  Badge,
  Button,
  CollapsiblePanel,
  Input,
  TavernJsonTree,
  Textarea,
} from '../../../../shared/ui.ts';
import { AiReferenceButton } from '../ai-reference-button.tsx';

export interface StaticTablesEditorProps {
  readonly draft: PromptLayerDef;
  readonly effectiveTables: Readonly<Record<string, JsonObject>>;
  readonly tableProvenance?: Readonly<Record<string, LayerProvenanceEntry>>;
  readonly onUpsertTable: (tableKey: string, data: JsonObject) => void;
  readonly onMaskTable: (tableKey: string) => void;
  readonly onRemoveTableKey: (tableKey: string) => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

/**
 * Progressive-disclosure static lookup tables editor (`ctx.tables`), mounted beneath
 * Dynamic World State in Tab 3 (`状态与数据`). Collapses to a single quiet bar when empty.
 */
export function StaticTablesEditor({
  draft,
  effectiveTables,
  tableProvenance,
  onUpsertTable,
  onMaskTable,
  onRemoveTableKey,
  onReferenceInAiChat,
}: StaticTablesEditorProps) {
  const { l10n } = useLocalization();
  const [addingTable, setAddingTable] = useState(false);
  const [editingTableKey, setEditingTableKey] = useState<string | null>(null);
  const [tableKeyInput, setTableKeyInput] = useState('');
  const [tableJsonInput, setTableJsonInput] = useState('{}');
  const [tableError, setTableError] = useState<string | null>(null);

  const ownTables = Object.entries(draft.tables ?? {});
  const inheritedOnlyKeys = Object.keys(effectiveTables).filter(
    (key) => draft.tables === undefined || !Object.hasOwn(draft.tables, key),
  );
  const isEditing = addingTable || editingTableKey !== null;
  const isEmpty = ownTables.length === 0 && inheritedOnlyKeys.length === 0 && !isEditing;

  const openAddForm = (): void => {
    setEditingTableKey(null);
    setTableKeyInput('');
    setTableJsonInput('{}');
    setTableError(null);
    setAddingTable(true);
  };

  const handleSaveTable = (): void => {
    setTableError(null);
    const cleanKey = tableKeyInput.trim();
    if (cleanKey.length === 0) {
      return;
    }
    try {
      const raw: unknown = JSON.parse(tableJsonInput.trim() || '{}');
      const parsed = jsonObjectSchema.safeParse(raw);
      if (!parsed.success) {
        setTableError(formatFluentMessage(l10n, 'lanes-editor-state-json-invalid'));
        return;
      }
      onUpsertTable(cleanKey, parsed.data);
      setAddingTable(false);
      setEditingTableKey(null);
      setTableKeyInput('');
      setTableJsonInput('{}');
    } catch {
      setTableError(formatFluentMessage(l10n, 'lanes-editor-state-json-invalid'));
    }
  };

  if (isEmpty) {
    return (
      <div
        data-sandbox-tables-section="true"
        className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3 text-xs"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Table2 className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
          <span className="font-medium text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-sandbox-tables-heading')}
          </span>
          <span className="hidden truncate text-[11px] text-fg-muted sm:inline">
            {formatFluentMessage(l10n, 'lanes-sandbox-tables-short-hint')}
          </span>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2 text-xs"
          data-add-sandbox-table="true"
          onClick={openAddForm}
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-sandbox-tables-add')}</span>
        </Button>
      </div>
    );
  }

  return (
    <section
      data-sandbox-tables-section="true"
      className="space-y-2.5 border-t border-border-subtle pt-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
          <Table2 className="h-3.5 w-3.5 text-lane-ledger" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-sandbox-tables-heading')}</span>
          <Badge variant="muted" className="font-mono text-[10px]">
            {Object.keys(effectiveTables).length}
          </Badge>
        </div>
        <Button variant="secondary" size="sm" data-add-sandbox-table="true" onClick={openAddForm}>
          <Plus className="h-3 w-3" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-sandbox-tables-add')}</span>
        </Button>
      </div>

      {isEditing && (
        <div
          data-sandbox-table-editor="true"
          className="space-y-2 rounded-lg border border-accent-primary/40 bg-surface-canvas p-3"
        >
          <Input
            value={tableKeyInput}
            disabled={editingTableKey !== null}
            data-sandbox-table-key="true"
            onChange={(event) => setTableKeyInput(event.target.value)}
            placeholder={formatFluentAttribute(
              l10n,
              'lanes-sandbox-table-key-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(l10n, 'lanes-sandbox-table-key-input', 'aria-label')}
            className="h-8 font-mono text-xs"
          />
          <Textarea
            value={tableJsonInput}
            data-sandbox-table-json="true"
            onChange={(event) => setTableJsonInput(event.target.value)}
            placeholder={formatFluentAttribute(
              l10n,
              'lanes-sandbox-table-json-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(l10n, 'lanes-sandbox-table-json-input', 'aria-label')}
            rows={4}
            className="font-mono text-[11px]"
          />
          {tableError !== null && <Badge variant="danger">{tableError}</Badge>}
          <div className="flex justify-end gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setAddingTable(false);
                setEditingTableKey(null);
                setTableError(null);
              }}
            >
              {formatFluentMessage(l10n, 'common-action-cancel')}
            </Button>
            <Button
              variant="default"
              size="sm"
              data-save-sandbox-table="true"
              disabled={tableKeyInput.trim().length === 0}
              onClick={handleSaveTable}
            >
              {formatFluentMessage(l10n, 'common-action-save')}
            </Button>
          </div>
        </div>
      )}

      {ownTables.length > 0 && (
        <ul className="space-y-2">
          {ownTables.map(([tableKey, tableVal]) => (
            <li
              key={tableKey}
              data-sandbox-table-row={tableKey}
              className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="font-mono font-semibold text-fg-primary">{tableKey}</span>
                  {tableVal === null && (
                    <Badge variant="danger" className="text-[10px]">
                      {formatFluentMessage(l10n, 'lanes-sandbox-masked-badge')}
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-0.5">
                  {tableVal !== null && onReferenceInAiChat !== undefined && (
                    <AiReferenceButton
                      mention={formatTableMention(tableKey, draft.id)}
                      onReference={onReferenceInAiChat}
                    />
                  )}
                  {tableVal !== null && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      aria-label={formatFluentMessage(l10n, 'common-action-edit')}
                      onClick={() => {
                        setAddingTable(false);
                        setEditingTableKey(tableKey);
                        setTableKeyInput(tableKey);
                        setTableJsonInput(JSON.stringify(tableVal, null, 2));
                        setTableError(null);
                      }}
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    aria-label={formatFluentMessage(l10n, 'common-action-remove')}
                    onClick={() => onRemoveTableKey(tableKey)}
                  >
                    <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
                  </Button>
                </div>
              </div>
              {tableVal !== null && (
                <CollapsiblePanel
                  title={formatFluentMessage(l10n, 'lanes-sandbox-table-inspect-toggle')}
                  defaultOpen={false}
                >
                  <div className="max-h-48 overflow-auto">
                    <TavernJsonTree
                      data={tableVal}
                      label={tableKey}
                      copyable={true}
                      expandTopLevel={true}
                    />
                  </div>
                </CollapsiblePanel>
              )}
            </li>
          ))}
        </ul>
      )}

      {inheritedOnlyKeys.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-sandbox-inherited-tables-label')}
          </span>
          {inheritedOnlyKeys.map((key) => (
            <div key={key} className="inline-flex items-center gap-1">
              <Badge variant="muted" className="font-mono text-[10px]">
                {key}
              </Badge>
              {onReferenceInAiChat !== undefined && (
                <AiReferenceButton
                  mention={formatTableMention(key, tableProvenance?.[key]?.winningLayerId)}
                  onReference={onReferenceInAiChat}
                  className="h-5 w-5"
                />
              )}
              <Button
                variant="ghost"
                size="sm"
                className="h-5 px-1.5 text-[10px]"
                onClick={() => onMaskTable(key)}
              >
                {formatFluentMessage(l10n, 'lanes-editor-mask-btn')}
              </Button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
