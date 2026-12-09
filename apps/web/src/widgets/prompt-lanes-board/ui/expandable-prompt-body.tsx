import { useLocalization } from '@fluent/react';
import { Check, ChevronDown, ChevronUp, Copy, Eye, FileText } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { Button, cn, SafeMarkdown } from '../../../shared/ui.ts';

export const PROMPT_COLLAPSED_LINE_LIMIT = 5;
export const PROMPT_COLLAPSED_CHAR_LIMIT = 280;

export interface ExpandablePromptBodyProps {
  readonly content: string;
  readonly tone?: 'default' | 'deleted';
  readonly allowMarkdownToggle?: boolean;
  readonly className?: string;
}

function countContentLines(content: string): number {
  if (content.length === 0) {
    return 0;
  }
  return content.replace(/\r\n/g, '\n').split('\n').length;
}

/**
 * Full-text prompt reader that reveals short prompts immediately and lets users
 * expand long prompts in place without entering Edit mode.
 */
export function ExpandablePromptBody({
  content,
  tone = 'default',
  allowMarkdownToggle = true,
  className,
}: ExpandablePromptBodyProps) {
  const { l10n } = useLocalization();
  const [expanded, setExpanded] = useState(false);
  const [renderMode, setRenderMode] = useState<'plain' | 'markdown'>('plain');
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  if (content.length === 0) {
    return null;
  }

  const lineCount = countContentLines(content);
  const isLong =
    lineCount > PROMPT_COLLAPSED_LINE_LIMIT || content.length > PROMPT_COLLAPSED_CHAR_LIMIT;
  const isDeleted = tone === 'deleted';
  const showMarkdownToggle = allowMarkdownToggle && !isDeleted;

  const handleCopy = async (): Promise<void> => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopied(false);
      }, 1500);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  };

  if (!isLong) {
    return (
      <div
        data-expandable-prompt-body="short"
        className={cn(
          isDeleted
            ? 'rounded border border-status-danger/30 bg-surface-canvas/70 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-status-danger line-through'
            : 'leading-relaxed whitespace-pre-wrap break-words text-fg-secondary',
          className,
        )}
      >
        {content}
      </div>
    );
  }

  return (
    <div
      data-expandable-prompt-body={expanded ? 'expanded' : 'collapsed'}
      className={cn(
        'overflow-hidden rounded-md border',
        isDeleted
          ? 'border-status-danger/30 bg-surface-canvas/70'
          : 'border-border-subtle/80 bg-surface-panel/45',
        className,
      )}
    >
      <div className="px-2.5 py-2">
        {expanded && renderMode === 'markdown' && showMarkdownToggle ? (
          <SafeMarkdown content={content} variant="compact" className="text-xs text-fg-secondary" />
        ) : (
          <p
            data-prompt-body-text="true"
            className={cn(
              'leading-relaxed whitespace-pre-wrap break-words',
              isDeleted
                ? 'font-mono text-[11px] text-status-danger line-through'
                : 'text-fg-secondary',
              !expanded && 'line-clamp-5',
            )}
          >
            {content}
          </p>
        )}
      </div>

      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-1.5 border-t px-2 py-1',
          isDeleted
            ? 'border-status-danger/25 bg-status-danger/5'
            : 'border-border-subtle/70 bg-surface-panel/80',
        )}
      >
        {!expanded ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-expand-prompt-btn="true"
            aria-expanded={false}
            onClick={() => setExpanded(true)}
            className="h-6 px-1.5 text-[11px] font-medium text-accent-primary hover:text-accent-primary"
          >
            <ChevronDown className="h-3 w-3" aria-hidden="true" />
            <span>
              {formatFluentMessage(l10n, 'lanes-prompt-expand-full', { lines: lineCount })}
            </span>
          </Button>
        ) : (
          <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-collapse-prompt-btn="true"
              aria-expanded={true}
              onClick={() => setExpanded(false)}
              className="h-6 px-1.5 text-[11px] font-medium text-fg-secondary hover:text-fg-primary"
            >
              <ChevronUp className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-prompt-collapse-full')}</span>
            </Button>

            <div className="flex items-center gap-1">
              {showMarkdownToggle && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-prompt-markdown-toggle="true"
                  aria-pressed={renderMode === 'markdown'}
                  onClick={() => setRenderMode((prev) => (prev === 'plain' ? 'markdown' : 'plain'))}
                  className="h-6 px-1.5 text-[11px] text-fg-secondary hover:text-fg-primary"
                >
                  {renderMode === 'markdown' ? (
                    <FileText className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <Eye className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>
                    {formatFluentMessage(
                      l10n,
                      renderMode === 'markdown'
                        ? 'lanes-prompt-view-plain'
                        : 'lanes-prompt-view-markdown',
                    )}
                  </span>
                </Button>
              )}

              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-prompt-copy-btn="true"
                onClick={() => {
                  void handleCopy();
                }}
                className="h-6 px-1.5 text-[11px] text-fg-secondary hover:text-fg-primary"
              >
                {copied ? (
                  <Check className="h-3 w-3 text-status-success" aria-hidden="true" />
                ) : (
                  <Copy className="h-3 w-3" aria-hidden="true" />
                )}
                <span>
                  {formatFluentMessage(
                    l10n,
                    copied ? 'lanes-compiled-copied' : 'common-action-copy',
                  )}
                </span>
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
