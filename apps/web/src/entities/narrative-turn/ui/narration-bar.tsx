import { useLocalization } from '@fluent/react';
import type { NarrativeSegment } from '@virtualism/shared';
import { BookOpen } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { AIMessageBubble, SafeMarkdown } from '../../../shared/ui.ts';

export type NarrationNarrativeSegment = Extract<NarrativeSegment, { readonly kind: 'narration' }>;

export interface NarrationBarProps {
  readonly segment: NarrationNarrativeSegment;
  readonly trailing?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
}

export function NarrationBar({ segment, trailing, children, className }: NarrationBarProps) {
  const { l10n } = useLocalization();

  return (
    <AIMessageBubble
      variant="narration"
      {...(trailing !== undefined ? { trailing } : {})}
      {...(className !== undefined ? { className } : {})}
      header={
        <span className="inline-flex items-center gap-1.5 text-xs font-medium tracking-wide text-fg-muted">
          <BookOpen className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'narrative-role-narrator')}</span>
          {!segment.closed && (
            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent-primary" />
          )}
        </span>
      }
    >
      {children ?? <SafeMarkdown content={segment.markdown} className="italic" />}
    </AIMessageBubble>
  );
}
