import { useLocalization } from '@fluent/react';
import {
  type FoldedLayerComposition,
  formatFileMention,
  formatWorkspaceAssetUri,
  isPlainObject,
  type JsonObject,
  type JsonValue,
  type LayerId,
  type MediaAssetSummary,
  type SandboxMechanicScriptDef,
  type SandboxUiSurfaceDef,
  type WorkspaceAssetUri,
  type WorkspaceRelPath,
} from '@virtualism/shared';
import {
  CheckCircle2,
  Dices,
  Eye,
  FileAudio,
  FileText,
  ImagePlus,
  LayoutPanelTop,
  Loader2,
  Pencil,
  Play,
  Plus,
  Puzzle,
  Sparkles,
  Table2,
  Trash2,
} from 'lucide-react';
import {
  type ChangeEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { ImageGenDialog } from '../../../../entities/image-gen.ts';
import { formatFluentAttribute, formatFluentMessage } from '../../../../shared/i18n.ts';
import { resolveCasAssetUrl, type TavernRpcClient } from '../../../../shared/rpc-client.ts';
import {
  Badge,
  Button,
  Input,
  SafeMarkdown,
  Textarea,
  useOptionalTavernShell,
} from '../../../../shared/ui.ts';
import type { LayerAlgebraWorkbenchStore } from '../../model/layer-algebra-store.ts';
import { humanizeSlugTitle } from '../../model/semantic-file-lens.ts';
import {
  analyzeStructuredObject,
  coerceEditedCellInput,
  formatScalarForDisplay,
  type ScalarCellValue,
  tryParseStructuredFileText,
} from '../../model/structured-data-view.ts';
import type { WorkspaceFilesStore } from '../../model/workspace-files-store.ts';
import { SandboxPreviewWorkbench } from '../sandbox-preview-workbench.tsx';
import { AgenticAiPromptBar } from './canonical-story-editors.tsx';

async function encodeFileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function isReadonlyScalarArray(
  val: ScalarCellValue | readonly ScalarCellValue[],
): val is readonly ScalarCellValue[] {
  return Array.isArray(val);
}

function summarizeReadableValue(value: JsonValue | undefined): string {
  if (value === undefined || value === null) {
    return '—';
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map((v) => summarizeReadableValue(v)).join(', ');
  }
  return Object.entries(value)
    .map(([k, v]) => `${k}: ${summarizeReadableValue(v)}`)
    .join(' · ');
}

// ── Shared Zero-Code Structured Data Table / Form Card ───────────────────────

interface StructuredDataGridProps {
  readonly data: JsonObject;
  readonly editable: boolean;
  readonly onChangeData?: (next: JsonObject) => void;
}

function StructuredDataGrid({ data, editable, onChangeData }: StructuredDataGridProps) {
  const { l10n } = useLocalization();
  const shape = useMemo(() => analyzeStructuredObject(data), [data]);
  const [newRowKey, setNewRowKey] = useState('');

  if (shape.kind === 'record-map') {
    const handleUpdateMapCell = (rowKey: string, col: string, rawVal: string): void => {
      if (!editable || onChangeData === undefined) return;
      const existingRow = data[rowKey];
      const baseRow = isPlainObject(existingRow) ? existingRow : {};
      const prevCell = baseRow[col];
      const coerced = coerceEditedCellInput(
        rawVal,
        typeof prevCell === 'string' ||
          typeof prevCell === 'number' ||
          typeof prevCell === 'boolean' ||
          prevCell === null
          ? prevCell
          : undefined,
      );
      onChangeData({
        ...data,
        [rowKey]: {
          ...baseRow,
          [col]: coerced,
        },
      });
    };

    const handleAddMapRow = (): void => {
      if (!editable || onChangeData === undefined) return;
      const cleanKey = newRowKey.trim() || `item_${shape.rows.length + 1}`;
      if (Object.hasOwn(data, cleanKey)) return;
      const blankRow: Record<string, JsonValue> = {};
      for (const col of shape.columns) {
        blankRow[col] = '';
      }
      onChangeData({
        ...data,
        [cleanKey]: blankRow,
      });
      setNewRowKey('');
    };

    const handleDeleteMapRow = (rowKey: string): void => {
      if (!editable || onChangeData === undefined) return;
      const next: Record<string, JsonValue> = {};
      for (const [k, v] of Object.entries(data)) {
        if (k !== rowKey && v !== undefined) {
          next[k] = v;
        }
      }
      onChangeData(next);
    };

    return (
      <div className="space-y-3">
        <div className="overflow-x-auto rounded-xl border border-border-subtle bg-surface-canvas">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border-subtle bg-surface-elevated/70 text-fg-secondary">
                <th className="px-3 py-2 font-semibold">
                  {formatFluentMessage(l10n, 'lanes-visual-table-id-col')}
                </th>
                {shape.columns.map((col) => (
                  <th key={col} className="px-3 py-2 font-semibold">
                    {col}
                  </th>
                ))}
                {editable && <th className="w-10 px-2 py-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {shape.rows.map((row) => (
                <tr key={row.rowKey} className="hover:bg-surface-panel/60">
                  <td className="px-3 py-2 font-medium text-fg-primary">{row.rowKey}</td>
                  {shape.columns.map((col) => (
                    <td key={col} className="px-2 py-1.5">
                      {editable ? (
                        <Input
                          value={formatScalarForDisplay(row.cells[col])}
                          onChange={(e) => handleUpdateMapCell(row.rowKey, col, e.target.value)}
                          aria-label={`${row.rowKey} ${col}`}
                          className="h-7 min-w-[96px] border-transparent bg-transparent px-1.5 text-xs hover:border-border-subtle focus-visible:border-accent-primary focus-visible:bg-surface-panel"
                        />
                      ) : (
                        <span className="px-1 text-fg-primary">
                          {formatScalarForDisplay(row.cells[col])}
                        </span>
                      )}
                    </td>
                  ))}
                  {editable && (
                    <td className="px-2 py-1.5 text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={formatFluentMessage(l10n, 'common-action-close')}
                        onClick={() => handleDeleteMapRow(row.rowKey)}
                        className="h-6 w-6 text-fg-muted hover:text-status-danger"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {editable && shape.columns.length > 0 && (
          <div className="flex items-center gap-2">
            <Input
              value={newRowKey}
              onChange={(e) => setNewRowKey(e.target.value)}
              placeholder={formatFluentAttribute(
                l10n,
                'lanes-visual-table-new-row-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'lanes-visual-table-new-row-input',
                'aria-label',
              )}
              className="h-8 w-44 text-xs"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleAddMapRow}
              className="h-8 gap-1 text-xs"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-visual-table-add-row-btn')}</span>
            </Button>
          </div>
        )}
      </div>
    );
  }

  if (shape.kind === 'wrapped-rows') {
    const rawList = Array.isArray(data[shape.arrayKey]) ? data[shape.arrayKey] : [];

    const handleUpdateArrayCell = (rowIndex: number, col: string, rawVal: string): void => {
      if (!editable || onChangeData === undefined || !Array.isArray(rawList)) return;
      const nextList = rawList.map((entry, idx) => {
        if (idx !== rowIndex || !isPlainObject(entry)) return entry;
        const prevCell = entry[col];
        return {
          ...entry,
          [col]: coerceEditedCellInput(
            rawVal,
            typeof prevCell === 'string' ||
              typeof prevCell === 'number' ||
              typeof prevCell === 'boolean' ||
              prevCell === null
              ? prevCell
              : undefined,
          ),
        };
      });
      onChangeData({ ...data, [shape.arrayKey]: nextList });
    };

    const handleAddArrayRow = (): void => {
      if (!editable || onChangeData === undefined || !Array.isArray(rawList)) return;
      const blank: Record<string, JsonValue> = {};
      for (const col of shape.columns) {
        blank[col] = '';
      }
      onChangeData({ ...data, [shape.arrayKey]: [...rawList, blank] });
    };

    return (
      <div className="space-y-3">
        <div className="overflow-x-auto rounded-xl border border-border-subtle bg-surface-canvas">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border-subtle bg-surface-elevated/70 text-fg-secondary">
                {shape.columns.map((col) => (
                  <th key={col} className="px-3 py-2 font-semibold">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {shape.rows.map((row) => (
                <tr key={row.rowIndex} className="hover:bg-surface-panel/60">
                  {shape.columns.map((col) => (
                    <td key={col} className="px-2 py-1.5">
                      {editable ? (
                        <Input
                          value={formatScalarForDisplay(row.cells[col])}
                          onChange={(e) => handleUpdateArrayCell(row.rowIndex, col, e.target.value)}
                          aria-label={`${row.rowIndex} ${col}`}
                          className="h-7 min-w-[96px] border-transparent bg-transparent px-1.5 text-xs hover:border-border-subtle focus-visible:border-accent-primary focus-visible:bg-surface-panel"
                        />
                      ) : (
                        <span className="px-1 text-fg-primary">
                          {formatScalarForDisplay(row.cells[col])}
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {editable && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleAddArrayRow}
            className="h-8 gap-1 text-xs"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-visual-table-add-row-btn')}</span>
          </Button>
        )}
      </div>
    );
  }

  if (shape.kind === 'flat-kv') {
    if (shape.entries.length === 0) {
      return (
        <p className="py-4 text-center text-xs text-fg-muted">
          {formatFluentMessage(l10n, 'lanes-visual-table-empty')}
        </p>
      );
    }

    return (
      <div className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-surface-canvas">
        {shape.entries.map((entry) => {
          const entryVal = entry.value;
          return (
            <div
              key={entry.key}
              className="flex flex-col gap-1.5 p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="text-xs font-semibold text-fg-primary">{entry.key}</span>
              {isReadonlyScalarArray(entryVal) ? (
                <div className="flex flex-wrap gap-1">
                  {entryVal.map((item, idx) => (
                    <Badge key={`${entry.key}-${idx}`} variant="muted" className="text-[11px]">
                      {String(item)}
                    </Badge>
                  ))}
                </div>
              ) : editable && onChangeData !== undefined ? (
                <Input
                  value={formatScalarForDisplay(entryVal)}
                  onChange={(e) => {
                    onChangeData({
                      ...data,
                      [entry.key]: coerceEditedCellInput(e.target.value, entryVal),
                    });
                  }}
                  aria-label={entry.key}
                  className="h-8 text-xs sm:w-72"
                />
              ) : (
                <span className="text-xs text-fg-secondary">
                  {formatScalarForDisplay(entryVal)}
                </span>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  // `nested-tree`: Clean visual section cards without raw braces
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {Object.entries(shape.root).map(([sectionKey, sectionVal]) => (
        <div
          key={sectionKey}
          className="space-y-1.5 rounded-xl border border-border-subtle bg-surface-canvas p-3.5"
        >
          <div className="text-xs font-semibold text-fg-primary">{sectionKey}</div>
          <p className="text-xs leading-relaxed text-fg-secondary">
            {summarizeReadableValue(sectionVal)}
          </p>
        </div>
      ))}
    </div>
  );
}

// ── 7. Canonical Data Table Visual Card (`tables/*.yaml`) ────────────────────

export interface VisualDataTableEditorProps {
  readonly relPath: WorkspaceRelPath;
  readonly tableKey: string;
  readonly tableData: JsonObject;
  readonly algebraStore: LayerAlgebraWorkbenchStore;
  readonly onSendAiInstruction: (instruction: string) => void;
}

export function VisualDataTableEditor({
  relPath,
  tableKey,
  tableData,
  algebraStore,
  onSendAiInstruction,
}: VisualDataTableEditorProps) {
  const { l10n } = useLocalization();

  return (
    <div
      data-visual-editor="data-table"
      className="mx-auto flex w-full max-w-4xl flex-col gap-4 py-2"
    >
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-primary/15 text-accent-primary">
          <Table2 className="h-4 w-4" aria-hidden="true" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-fg-primary">{humanizeSlugTitle(tableKey)}</h2>
          <p className="text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-visual-table-subtitle')}
          </p>
        </div>
      </div>

      <section className="rounded-2xl border border-border-subtle bg-surface-panel p-5 shadow-2xs">
        <StructuredDataGrid
          data={tableData}
          editable={true}
          onChangeData={(next) => algebraStore.upsertDraftTable(tableKey, next)}
        />
      </section>

      <AgenticAiPromptBar
        relPath={relPath}
        placeholderKey="lanes-visual-ai-table-input"
        onSendAiInstruction={onSendAiInstruction}
      />
    </div>
  );
}

// ── 8. Zero-Code Mechanic Rule Card & Sandbox Tester (`scripts/*.js`) ────────

export interface VisualMechanicRuleCardProps {
  readonly relPath: WorkspaceRelPath;
  readonly scriptId: string;
  readonly script: SandboxMechanicScriptDef;
  readonly summaryTitle: string;
  readonly summaryDetail: string;
  readonly folded: FoldedLayerComposition;
  readonly rpc?: Pick<TavernRpcClient, 'call'>;
  readonly onSendAiInstruction: (instruction: string) => void;
}

interface ParamRow {
  readonly id: number;
  readonly key: string;
  readonly value: string;
}

export function VisualMechanicRuleCard({
  relPath,
  scriptId,
  script,
  summaryTitle,
  summaryDetail,
  folded,
  rpc: rpcProp,
  onSendAiInstruction,
}: VisualMechanicRuleCardProps) {
  const { l10n } = useLocalization();
  const shell = useOptionalTavernShell();
  const rpc = rpcProp ?? shell?.rpc;

  const [params, setParams] = useState<readonly ParamRow[]>([]);
  const [nextParamId, setNextParamId] = useState(1);
  const [testing, setTesting] = useState(false);
  const [testOutcome, setTestOutcome] = useState<
    | { readonly kind: 'idle' }
    | { readonly kind: 'ok'; readonly data: JsonObject; readonly nextWorldState: JsonObject }
    | { readonly kind: 'error'; readonly message: string }
  >({ kind: 'idle' });

  const handleAddParam = (): void => {
    setParams((prev) => [...prev, { id: nextParamId, key: '', value: '' }]);
    setNextParamId((n) => n + 1);
  };

  const handleRunTest = async (): Promise<void> => {
    if (rpc === undefined) {
      return;
    }
    setTesting(true);
    try {
      const argsObj: Record<string, JsonValue> = {};
      for (const row of params) {
        const k = row.key.trim();
        if (k.length > 0) {
          argsObj[k] = coerceEditedCellInput(row.value, undefined);
        }
      }
      const res = await rpc.call('sandbox/testScript', {
        code: script.code,
        args: argsObj,
        worldState: folded.stateContract?.initialState ?? {},
        ...(folded.stateContract !== undefined ? { stateContract: folded.stateContract } : {}),
        tables: folded.tables,
      });
      if (!res.ok) {
        setTestOutcome({ kind: 'error', message: res.error.message });
        return;
      }
      if (!res.value.ok) {
        setTestOutcome({ kind: 'error', message: res.value.message });
        return;
      }
      setTestOutcome({
        kind: 'ok',
        data: res.value.data,
        nextWorldState: res.value.nextWorldState,
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div
      data-visual-editor="mechanic-script"
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 py-2"
    >
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-primary/15 text-accent-primary">
          <Dices className="h-4 w-4" aria-hidden="true" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-fg-primary">{summaryTitle}</h2>
          <p className="text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-visual-script-subtitle')}
          </p>
        </div>
      </div>

      <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface-panel p-5 shadow-2xs">
        <div className="space-y-1.5 rounded-xl border border-border-subtle bg-surface-canvas p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'lanes-visual-script-purpose-heading')}
            </span>
            <Badge variant="muted" className="text-[10px]">
              {scriptId}
            </Badge>
          </div>
          <p className="text-xs leading-relaxed text-fg-secondary">
            {summaryDetail.length > 0
              ? summaryDetail
              : (script.description ?? formatFluentMessage(l10n, 'lanes-visual-script-no-desc'))}
          </p>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'lanes-visual-script-params-heading')}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleAddParam}
              className="h-7 gap-1 px-2.5 text-xs"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-visual-script-add-param-btn')}</span>
            </Button>
          </div>

          {params.length > 0 && (
            <div className="space-y-2">
              {params.map((row) => (
                <div key={row.id} className="flex items-center gap-2">
                  <Input
                    value={row.key}
                    onChange={(e) =>
                      setParams((prev) =>
                        prev.map((p) => (p.id === row.id ? { ...p, key: e.target.value } : p)),
                      )
                    }
                    placeholder={formatFluentAttribute(
                      l10n,
                      'lanes-visual-script-param-key-input',
                      'placeholder',
                    )}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'lanes-visual-script-param-key-input',
                      'aria-label',
                    )}
                    className="h-8 w-40 text-xs"
                  />
                  <Input
                    value={row.value}
                    onChange={(e) =>
                      setParams((prev) =>
                        prev.map((p) => (p.id === row.id ? { ...p, value: e.target.value } : p)),
                      )
                    }
                    placeholder={formatFluentAttribute(
                      l10n,
                      'lanes-visual-script-param-val-input',
                      'placeholder',
                    )}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'lanes-visual-script-param-val-input',
                      'aria-label',
                    )}
                    className="h-8 flex-1 text-xs"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={formatFluentMessage(l10n, 'common-action-close')}
                    onClick={() => setParams((prev) => prev.filter((p) => p.id !== row.id))}
                    className="h-7 w-7 text-fg-muted hover:text-status-danger"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          <Button
            type="button"
            disabled={testing || rpc === undefined}
            data-visual-script-run-btn="true"
            onClick={() => {
              void handleRunTest();
            }}
            className="h-8 gap-1.5 text-xs"
          >
            {testing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{formatFluentMessage(l10n, 'lanes-visual-script-run-btn')}</span>
          </Button>
        </div>

        {testOutcome.kind === 'error' && (
          <div className="rounded-xl border border-status-danger/40 bg-status-danger/10 p-3 text-xs text-status-danger">
            {testOutcome.message}
          </div>
        )}

        {testOutcome.kind === 'ok' && (
          <div
            data-visual-script-outcome="ok"
            className="space-y-2.5 rounded-xl border border-status-success/40 bg-status-success/5 p-3.5"
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-status-success">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-visual-script-outcome-heading')}</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {Object.entries(testOutcome.data).map(([k, v]) => (
                <div
                  key={k}
                  className="rounded-lg border border-border-subtle bg-surface-panel px-3 py-2 text-xs"
                >
                  <div className="text-[11px] font-medium text-fg-muted">{k}</div>
                  <div className="mt-0.5 font-semibold text-fg-primary">
                    {summarizeReadableValue(v)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <AgenticAiPromptBar
        relPath={relPath}
        placeholderKey="lanes-visual-ai-script-input"
        onSendAiInstruction={onSendAiInstruction}
      />
    </div>
  );
}

// ── 9. Zero-Code Live Interactive UI Stage Canvas (`ui/*`) ───────────────────

export interface VisualUiStageCanvasProps {
  readonly relPath: WorkspaceRelPath;
  readonly projectId: LayerId;
  readonly projectTitle: string;
  readonly folded: FoldedLayerComposition;
  readonly onOpenFullFrontendPreview: (surface: SandboxUiSurfaceDef) => void;
  readonly onSendAiInstruction: (instruction: string) => void;
}

export function VisualUiStageCanvas({
  relPath,
  projectId,
  projectTitle,
  folded,
  onOpenFullFrontendPreview,
  onSendAiInstruction,
}: VisualUiStageCanvasProps) {
  const { l10n } = useLocalization();

  if (folded.sandboxUi === undefined) {
    return (
      <div
        data-visual-editor="ui-stage-empty"
        className="mx-auto flex h-full max-w-xl flex-col items-center justify-center gap-4 text-center"
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-primary/15 text-accent-primary">
          <LayoutPanelTop className="h-6 w-6" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-fg-primary">{projectTitle}</h3>
          <p className="text-xs leading-relaxed text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-agentic-no-ui-desc')}
          </p>
        </div>
        <Button
          type="button"
          data-agentic-design-stage-cta="true"
          onClick={() =>
            onSendAiInstruction(formatFluentMessage(l10n, 'lanes-agentic-design-stage-prompt'))
          }
          className="gap-1.5"
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-agentic-design-stage-btn')}</span>
        </Button>
      </div>
    );
  }

  return (
    <div data-visual-editor="ui-stage" className="flex h-full min-h-0 flex-1 flex-col gap-2.5">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <SandboxPreviewWorkbench
          surface={folded.sandboxUi}
          folded={folded}
          projectId={projectId}
          worldTitle={projectTitle}
          fullModal={true}
          onExpandFullPreview={onOpenFullFrontendPreview}
        />
      </div>

      <AgenticAiPromptBar
        relPath={relPath}
        placeholderKey="lanes-visual-ai-ui-input"
        onSendAiInstruction={onSendAiInstruction}
      />
    </div>
  );
}

// ── 10. Media Asset Visual Gallery Card (`assets/**` & images/audio) ─────────

export interface VisualMediaAssetCardProps {
  readonly relPath: WorkspaceRelPath;
  readonly mimeType: string;
  readonly assetUri?: WorkspaceAssetUri;
  readonly projectId: LayerId;
  readonly projectMediaAssets: readonly MediaAssetSummary[];
  readonly filesStore: WorkspaceFilesStore;
  readonly onOpenSettings: () => void;
  readonly onMediaChanged: () => void;
  readonly onSendAiInstruction: (instruction: string) => void;
}

export function VisualMediaAssetCard({
  relPath,
  mimeType,
  assetUri,
  projectId,
  projectMediaAssets,
  filesStore,
  onOpenSettings,
  onMediaChanged,
  onSendAiInstruction,
}: VisualMediaAssetCardProps) {
  const { l10n } = useLocalization();
  const [imageGenOpen, setImageGenOpen] = useState(false);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveUri =
    assetUri ??
    formatWorkspaceAssetUri(
      filesStore.getSnapshot().scope ?? 'project',
      filesStore.getSnapshot().ownerId ?? projectId,
      relPath,
    );
  const resolvedUrl = resolveCasAssetUrl(effectiveUri);
  const isAudio = mimeType.startsWith('audio/');

  const handleReplaceFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) {
      return;
    }
    const base64 = await encodeFileToBase64(file);
    const ok = await filesStore.uploadBinaryFile(relPath, base64, file.type);
    if (ok) {
      onMediaChanged();
    }
  };

  return (
    <div
      data-visual-editor="media-asset"
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 py-2"
    >
      <section className="flex flex-col items-center gap-4 rounded-2xl border border-border-subtle bg-surface-panel p-6 shadow-2xs">
        {isAudio ? (
          <div className="flex w-full max-w-md flex-col items-center gap-3 rounded-xl border border-border-subtle bg-surface-canvas p-6">
            <FileAudio className="h-10 w-10 text-accent-primary" aria-hidden="true" />
            {/* biome-ignore lint/a11y/useMediaCaption: user-authored raw audio asset preview */}
            <audio controls src={resolvedUrl} className="w-full" />
          </div>
        ) : (
          <div className="flex max-h-[56vh] w-full items-center justify-center overflow-hidden rounded-xl border border-border-subtle bg-surface-canvas p-4">
            <img
              src={resolvedUrl}
              alt={relPath}
              className="max-h-[50vh] max-w-full rounded-lg object-contain"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => replaceInputRef.current?.click()}
            className="h-8 gap-1.5 text-xs"
          >
            <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-visual-media-replace-btn')}</span>
          </Button>
          {!isAudio && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setImageGenOpen(true)}
              className="h-8 gap-1.5 text-xs"
            >
              <Sparkles className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-visual-media-regenerate-btn')}</span>
            </Button>
          )}
          <input
            ref={replaceInputRef}
            type="file"
            accept={
              isAudio
                ? 'audio/mpeg,audio/ogg,audio/wav,audio/webm'
                : 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml'
            }
            className="hidden"
            onChange={(e) => {
              void handleReplaceFile(e);
            }}
          />
        </div>
      </section>

      <AgenticAiPromptBar
        relPath={relPath}
        placeholderKey="lanes-visual-ai-media-input"
        onSendAiInstruction={onSendAiInstruction}
      />

      <ImageGenDialog
        open={imageGenOpen}
        onOpenChange={setImageGenOpen}
        projectId={projectId}
        availableMediaAssets={projectMediaAssets}
        onOpenSettings={onOpenSettings}
        onMediaSaved={() => {
          onMediaChanged();
        }}
      />
    </div>
  );
}

// ── Out-of-Boundary Engineer Fallbacks (Zero Raw Code / Zero Scare) ──────────

export interface VisualFallbackDocumentCardProps {
  readonly relPath: WorkspaceRelPath;
  readonly displayTitle: string;
  readonly isMarkdown: boolean;
  readonly filesStore: WorkspaceFilesStore;
  readonly onSendAiInstruction: (instruction: string) => void;
}

export function VisualFallbackDocumentCard({
  relPath,
  displayTitle,
  isMarkdown,
  filesStore,
  onSendAiInstruction,
}: VisualFallbackDocumentCardProps) {
  const { l10n } = useLocalization();
  const snap = useSyncExternalStore(
    filesStore.subscribe,
    filesStore.getSnapshot,
    filesStore.getSnapshot,
  );
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (snap.selectedFilePath !== relPath) {
      void filesStore.openFile(relPath);
    }
  }, [filesStore, relPath, snap.selectedFilePath]);

  const textContent =
    snap.openFile.kind === 'text' && snap.openFile.relPath === relPath
      ? snap.openFile.draftContent
      : '';

  return (
    <div
      data-visual-editor="fallback-document"
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 py-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-primary/15 text-accent-primary">
            <FileText className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-fg-primary">{displayTitle}</h2>
            <p className="text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-visual-fallback-doc-subtitle')}
            </p>
          </div>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setEditing((prev) => !prev)}
          className="h-8 gap-1.5 text-xs"
        >
          {editing ? (
            <>
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-edit-dialog-tab-preview')}</span>
            </>
          ) : (
            <>
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-edit-dialog-tab-write')}</span>
            </>
          )}
        </Button>
      </div>

      <section className="rounded-2xl border border-border-subtle bg-surface-panel p-5 shadow-2xs">
        {snap.openFile.kind === 'loading' ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-fg-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-ws-loading')}</span>
          </div>
        ) : editing ? (
          <Textarea
            value={textContent}
            onChange={(e) => filesStore.updateDraftContent(e.target.value)}
            aria-label={displayTitle}
            rows={14}
            className="text-xs leading-relaxed"
          />
        ) : (
          <div className="min-h-[200px] text-xs leading-relaxed text-fg-primary">
            {textContent.trim().length === 0 ? (
              <p className="text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-edit-dialog-preview-empty')}
              </p>
            ) : isMarkdown ? (
              <SafeMarkdown content={textContent} />
            ) : (
              <p className="whitespace-pre-wrap">{textContent}</p>
            )}
          </div>
        )}
      </section>

      <AgenticAiPromptBar
        relPath={relPath}
        placeholderKey="lanes-visual-ai-prompt-input"
        onSendAiInstruction={onSendAiInstruction}
      />
    </div>
  );
}

export interface VisualFallbackStructuredDataCardProps {
  readonly relPath: WorkspaceRelPath;
  readonly displayTitle: string;
  readonly format: 'json' | 'yaml';
  readonly filesStore: WorkspaceFilesStore;
  readonly onSendAiInstruction: (instruction: string) => void;
}

export function VisualFallbackStructuredDataCard({
  relPath,
  displayTitle,
  format,
  filesStore,
  onSendAiInstruction,
}: VisualFallbackStructuredDataCardProps) {
  const { l10n } = useLocalization();
  const snap = useSyncExternalStore(
    filesStore.subscribe,
    filesStore.getSnapshot,
    filesStore.getSnapshot,
  );

  useEffect(() => {
    if (snap.selectedFilePath !== relPath) {
      void filesStore.openFile(relPath);
    }
  }, [filesStore, relPath, snap.selectedFilePath]);

  const rawText =
    snap.openFile.kind === 'text' && snap.openFile.relPath === relPath
      ? snap.openFile.draftContent
      : '';
  const parsed = useMemo(() => tryParseStructuredFileText(rawText, format), [rawText, format]);

  return (
    <div
      data-visual-editor="fallback-structured-data"
      className="mx-auto flex w-full max-w-4xl flex-col gap-4 py-2"
    >
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-primary/15 text-accent-primary">
          <Table2 className="h-4 w-4" aria-hidden="true" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-fg-primary">{displayTitle}</h2>
          <p className="text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-visual-fallback-data-subtitle')}
          </p>
        </div>
      </div>

      <section className="rounded-2xl border border-border-subtle bg-surface-panel p-5 shadow-2xs">
        {snap.openFile.kind === 'loading' ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-fg-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-ws-loading')}</span>
          </div>
        ) : parsed !== undefined ? (
          <StructuredDataGrid
            data={parsed.data}
            editable={parsed.writable}
            onChangeData={(next) => {
              if (parsed.writable) {
                filesStore.updateDraftContent(`${JSON.stringify(next, null, 2)}\n`);
              }
            }}
          />
        ) : (
          <p className="py-4 text-xs leading-relaxed text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-visual-fallback-data-ai-managed')}
          </p>
        )}
      </section>

      <AgenticAiPromptBar
        relPath={relPath}
        placeholderKey="lanes-visual-ai-table-input"
        onSendAiInstruction={onSendAiInstruction}
      />
    </div>
  );
}

function extractLeadingModuleDocComment(source: string): string | undefined {
  const trimmed = source.trimStart();
  const blockMatch = /^\/\*\*([\s\S]*?)\*\//.exec(trimmed);
  if (blockMatch?.[1] !== undefined) {
    const cleaned = blockMatch[1]
      .split('\n')
      .map((line) => line.replace(/^\s*\*\s?/, '').trim())
      .filter((line) => line.length > 0 && !line.startsWith('@'))
      .join(' ')
      .trim();
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  const lineMatch = /^(?:\/\/\s*(.+)\r?\n?)+/.exec(trimmed);
  if (lineMatch?.[0] !== undefined) {
    const cleaned = lineMatch[0]
      .split('\n')
      .map((line) => line.replace(/^\s*\/\/\s?/, '').trim())
      .filter((line) => line.length > 0)
      .join(' ')
      .trim();
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  return undefined;
}

export interface VisualFallbackAiModuleCardProps {
  readonly relPath: WorkspaceRelPath;
  readonly displayTitle: string;
  readonly filesStore?: WorkspaceFilesStore;
  readonly onSendAiInstruction: (instruction: string) => void;
}

export function VisualFallbackAiModuleCard({
  relPath,
  displayTitle,
  filesStore,
  onSendAiInstruction,
}: VisualFallbackAiModuleCardProps) {
  const { l10n } = useLocalization();
  const [docSummary, setDocSummary] = useState<string | undefined>(undefined);

  useEffect(() => {
    setDocSummary(undefined);
    if (filesStore === undefined) {
      return undefined;
    }
    const syncSummary = (): void => {
      const open = filesStore.getSnapshot().openFile;
      if (open.kind === 'text' && open.relPath === relPath) {
        setDocSummary(extractLeadingModuleDocComment(open.draftContent));
      }
    };
    syncSummary();
    const unsub = filesStore.subscribe(syncSummary);
    if (filesStore.getSnapshot().selectedFilePath !== relPath) {
      void filesStore.openFile(relPath);
    }
    return unsub;
  }, [filesStore, relPath]);

  return (
    <div
      data-visual-editor="fallback-ai-module"
      className="mx-auto flex w-full max-w-2xl flex-col gap-4 py-8"
    >
      <section className="flex flex-col items-center gap-4 rounded-2xl border border-border-subtle bg-surface-panel p-8 text-center shadow-2xs">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-primary/15 text-accent-primary">
          <Puzzle className="h-6 w-6" aria-hidden="true" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-sm font-semibold text-fg-primary">{displayTitle}</h2>
          {docSummary !== undefined && (
            <p className="max-w-md text-xs font-medium leading-relaxed text-fg-primary">
              {docSummary}
            </p>
          )}
          <p className="max-w-md text-xs leading-relaxed text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-visual-fallback-module-desc')}
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() =>
            onSendAiInstruction(
              `${formatFileMention(relPath)} ${formatFluentMessage(l10n, 'lanes-visual-fallback-module-explain-prompt')}`,
            )
          }
          className="gap-1.5 text-xs"
        >
          <Sparkles className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-visual-fallback-module-explain-btn')}</span>
        </Button>
      </section>

      <AgenticAiPromptBar
        relPath={relPath}
        placeholderKey="lanes-visual-ai-module-input"
        onSendAiInstruction={onSendAiInstruction}
      />
    </div>
  );
}
