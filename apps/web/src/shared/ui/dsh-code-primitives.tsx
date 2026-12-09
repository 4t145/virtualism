import {
  CodeBlock,
  type CodeToolbarLabels,
  DiffBlock,
  type DiffBlockLabels,
  type DiffHunk,
  JsonTree,
  type JsonTreeLabels,
} from '@deepseek-ai/dsh-client-ui-primitives/client';
import { useLocalization } from '@fluent/react';
import { useMemo } from 'react';
import { formatFluentMessage } from '../i18n.ts';
import { cn } from './cn.ts';

export type { DiffHunk };

export interface TavernDiffBlockProps {
  readonly diffs: readonly DiffHunk[];
  readonly maxLines?: number;
  readonly className?: string;
}

/**
 * Localized adapter over DSH's industrial `DiffBlock` primitive.
 */
export function TavernDiffBlock({ diffs, maxLines, className }: TavernDiffBlockProps) {
  const { l10n } = useLocalization();
  const labels = useMemo<DiffBlockLabels>(
    () => ({
      codeLabel: formatFluentMessage(l10n, 'dsh-code-label'),
      wrapLabel: formatFluentMessage(l10n, 'dsh-code-wrap'),
      unwrapLabel: formatFluentMessage(l10n, 'dsh-code-unwrap'),
      copy: formatFluentMessage(l10n, 'dsh-code-copy'),
      copied: formatFluentMessage(l10n, 'dsh-code-copied'),
      collapse: formatFluentMessage(l10n, 'dsh-diff-collapse'),
      collapseAria: formatFluentMessage(l10n, 'dsh-diff-collapse-aria'),
      expand: (hidden: number) => formatFluentMessage(l10n, 'dsh-diff-expand', { hidden }),
      expandAria: (hidden: number) => formatFluentMessage(l10n, 'dsh-diff-expand-aria', { hidden }),
    }),
    [l10n],
  );

  const mutableDiffs = useMemo(() => [...diffs], [diffs]);
  if (mutableDiffs.length === 0) {
    return null;
  }

  return (
    <DiffBlock
      diffs={mutableDiffs}
      labels={labels}
      {...(maxLines !== undefined ? { maxLines } : {})}
      className={cn('!my-0 border border-border-subtle', className)}
    />
  );
}

export interface TavernJsonTreeProps {
  readonly data: object | readonly unknown[];
  readonly label?: string;
  readonly className?: string;
  readonly collapsedStringLines?: number;
  readonly copyable?: boolean;
  readonly expandTopLevel?: boolean;
}

/**
 * Localized adapter over DSH's interactive `JsonTree` inspector primitive.
 */
export function TavernJsonTree({
  data,
  label,
  className,
  collapsedStringLines,
  copyable = true,
  expandTopLevel = true,
}: TavernJsonTreeProps) {
  const { l10n } = useLocalization();
  const labels = useMemo<JsonTreeLabels>(
    () => ({
      copyValue: formatFluentMessage(l10n, 'dsh-json-copy-value'),
      copyJson: formatFluentMessage(l10n, 'dsh-json-copy-json'),
      copyPath: formatFluentMessage(l10n, 'dsh-json-copy-path'),
      copyPrettyJson: formatFluentMessage(l10n, 'dsh-json-copy-pretty-json'),
      copyCompactJson: formatFluentMessage(l10n, 'dsh-json-copy-compact-json'),
      copied: formatFluentMessage(l10n, 'dsh-json-copied'),
      copyFailed: formatFluentMessage(l10n, 'dsh-json-copy-failed'),
      collapseNode: formatFluentMessage(l10n, 'dsh-json-collapse-node'),
      expandNode: formatFluentMessage(l10n, 'dsh-json-expand-node'),
      copyButtonTitle: (action: string) =>
        formatFluentMessage(l10n, 'dsh-json-copy-button-title', { action }),
    }),
    [l10n],
  );

  const accessibleLabel = label ?? formatFluentMessage(l10n, 'dsh-json-tree-label');
  const resolvedData: object | unknown[] = Array.isArray(data) ? [...data] : data;

  return (
    <JsonTree
      data={resolvedData}
      label={accessibleLabel}
      labels={labels}
      copyable={copyable}
      expandTopLevel={expandTopLevel}
      {...(collapsedStringLines !== undefined ? { collapsedStringLines } : {})}
      className={cn('rounded-md border border-border-subtle', className)}
    />
  );
}

export interface TavernCodeBlockProps {
  readonly code: string;
  readonly lang?: string;
  readonly diff?: boolean;
  readonly streaming?: boolean;
  readonly lineNumbers?: boolean;
  readonly showHeader?: boolean;
  readonly wrap?: boolean;
  readonly className?: string;
}

/**
 * Localized adapter over DSH's Shiki-backed `CodeBlock` primitive.
 */
export function TavernCodeBlock({
  code,
  lang,
  diff,
  streaming,
  lineNumbers = false,
  showHeader = true,
  wrap,
  className,
}: TavernCodeBlockProps) {
  const { l10n } = useLocalization();
  const copyLabel = formatFluentMessage(l10n, 'dsh-code-copy');
  const copiedLabel = formatFluentMessage(l10n, 'dsh-code-copied');
  const toolbarLabels = useMemo<CodeToolbarLabels>(
    () => ({
      codeLabel: formatFluentMessage(l10n, 'dsh-code-label'),
      wrapLabel: formatFluentMessage(l10n, 'dsh-code-wrap'),
      unwrapLabel: formatFluentMessage(l10n, 'dsh-code-unwrap'),
    }),
    [l10n],
  );

  return (
    <CodeBlock
      code={code}
      {...(lang !== undefined ? { lang } : {})}
      {...(diff !== undefined ? { diff } : {})}
      {...(streaming !== undefined ? { streaming } : {})}
      lineNumbers={lineNumbers}
      showHeader={showHeader}
      copyLabel={copyLabel}
      copiedLabel={copiedLabel}
      toolbarLabels={toolbarLabels}
      {...(wrap !== undefined ? { wrap } : {})}
      className={cn('!my-0 border border-border-subtle', className)}
    />
  );
}
