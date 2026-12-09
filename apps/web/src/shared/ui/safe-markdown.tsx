import { type MarkdownLabels, MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client';
import { useLocalization } from '@fluent/react';
import { useMemo } from 'react';
import { formatFluentMessage } from '../i18n.ts';
import { cn } from './cn.ts';

export interface SafeMarkdownProps {
  readonly content: string;
  readonly className?: string;
  readonly streaming?: boolean;
  readonly variant?: 'body' | 'compact';
}

/**
 * Localized Virtualism adapter over DSH's `MarkdownText` primitive (GFM, KaTeX,
 * incremental streaming, syntax-highlighted fences, and safe URL sanitization).
 */
export function SafeMarkdown({
  content,
  className,
  streaming = false,
  variant = 'body',
}: SafeMarkdownProps) {
  const { l10n } = useLocalization();
  const labels = useMemo<MarkdownLabels>(
    () => ({
      code: {
        copyLabel: formatFluentMessage(l10n, 'dsh-code-copy'),
        copiedLabel: formatFluentMessage(l10n, 'dsh-code-copied'),
        toolbarLabels: {
          codeLabel: formatFluentMessage(l10n, 'dsh-code-label'),
          wrapLabel: formatFluentMessage(l10n, 'dsh-code-wrap'),
          unwrapLabel: formatFluentMessage(l10n, 'dsh-code-unwrap'),
        },
      },
      footnotes: formatFluentMessage(l10n, 'dsh-markdown-footnotes'),
    }),
    [l10n],
  );

  if (content.trim().length === 0) {
    return null;
  }

  return (
    <div className={cn('min-w-0 break-words', className)}>
      <MarkdownText text={content} streaming={streaming} variant={variant} labels={labels} />
    </div>
  );
}
