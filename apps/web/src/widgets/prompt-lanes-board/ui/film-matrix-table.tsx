import { useLocalization } from '@fluent/react';
import type { LayerId } from '@virtualism/shared';
import { Grid3X3 } from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, cn } from '../../../shared/ui.ts';
import type {
  FilmMatrixRow,
  MatrixCellSummary,
  StudioPrimitiveKey,
} from '../model/geometric-matrix.ts';

export interface FilmMatrixTableProps {
  readonly rows: readonly FilmMatrixRow[];
  readonly onSelectCell: (
    layerId: LayerId,
    primitive: StudioPrimitiveKey,
    isDraftOverlay: boolean,
  ) => void;
}

const PRIMITIVE_COLUMNS: readonly {
  readonly key: StudioPrimitiveKey;
  readonly labelId: string;
}[] = [
  { key: 'sections', labelId: 'lanes-matrix-col-sections' },
  { key: 'triggers', labelId: 'lanes-matrix-col-triggers' },
  { key: 'state', labelId: 'lanes-matrix-col-state' },
  { key: 'capabilities', labelId: 'lanes-matrix-col-capabilities' },
];

function formatCellTokens(cell: Readonly<MatrixCellSummary>): string {
  if (cell.totalTouches === 0) {
    return '·';
  }
  const parts: string[] = [];
  if (cell.opaqueCount > 0) {
    parts.push(`● +${cell.opaqueCount}`);
  }
  if (cell.blendCount > 0) {
    parts.push(`◐ +${cell.blendCount}`);
  }
  if (cell.cutoutCount > 0) {
    parts.push(`✕ -${cell.cutoutCount}`);
  }
  return parts.join(' ');
}

function cellButtonToneClass(cell: Readonly<MatrixCellSummary>): string {
  switch (cell.primaryOperator) {
    case 'opaque':
      return 'border-accent-primary/40 bg-accent-primary/10 text-fg-primary hover:bg-accent-primary/20';
    case 'blend':
      return 'border-lane-ledger/40 bg-lane-ledger/10 text-fg-primary hover:bg-lane-ledger/20';
    case 'cutout':
      return 'border-status-danger/40 bg-status-danger/10 text-status-danger hover:bg-status-danger/20';
    case 'transparent':
      return 'border-transparent bg-transparent text-fg-muted/60 hover:border-border-subtle hover:bg-surface-elevated/60';
  }
}

export function FilmMatrixTable({ rows, onSelectCell }: FilmMatrixTableProps) {
  const { l10n } = useLocalization();

  if (rows.length === 0) {
    return null;
  }

  return (
    <section
      data-film-matrix="true"
      className="flex flex-col gap-2.5 rounded-xl border border-border-subtle bg-surface-panel p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
          <Grid3X3 className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-matrix-heading')}</span>
        </div>
        <span className="text-[11px] text-fg-muted">
          {formatFluentMessage(l10n, 'lanes-matrix-legend')}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-border-subtle text-left text-[11px] text-fg-muted">
              <th className="py-1.5 pr-3 font-medium">
                {formatFluentMessage(l10n, 'lanes-matrix-col-layer')}
              </th>
              {PRIMITIVE_COLUMNS.map((col) => (
                <th key={col.key} className="px-2 py-1.5 text-center font-medium">
                  {formatFluentMessage(l10n, col.labelId)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle/60">
            {rows.map((row) => (
              <tr
                key={`${row.layerId}-${row.loadOrder}`}
                data-matrix-row={row.layerId}
                className="transition-colors hover:bg-surface-canvas/50"
              >
                <td className="py-1.5 pr-3">
                  <div className="flex items-center gap-1.5">
                    <Badge variant="muted" className="shrink-0 px-1 py-0 font-mono text-[10px]">
                      #{row.loadOrder}
                    </Badge>
                    <span className="max-w-[160px] truncate font-medium text-fg-primary">
                      {row.isDraftOverlay
                        ? formatFluentMessage(l10n, 'lanes-stack-draft-label')
                        : row.title}
                    </span>
                  </div>
                </td>
                {PRIMITIVE_COLUMNS.map((col) => {
                  const cell = row.cells[col.key];
                  return (
                    <td key={col.key} className="px-1.5 py-1 text-center">
                      <button
                        type="button"
                        data-matrix-cell={`${row.layerId}:${col.key}`}
                        data-matrix-op={cell.primaryOperator}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-matrix-cell-aria',
                          'aria-label',
                          {
                            layer: row.title,
                            primitive: formatFluentMessage(l10n, col.labelId),
                          },
                        )}
                        onClick={() => onSelectCell(row.layerId, col.key, row.isDraftOverlay)}
                        className={cn(
                          'inline-flex min-w-[64px] items-center justify-center rounded-md border px-2 py-1 font-mono text-[11px] transition-colors cursor-pointer',
                          cellButtonToneClass(cell),
                        )}
                      >
                        {formatCellTokens(cell)}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
