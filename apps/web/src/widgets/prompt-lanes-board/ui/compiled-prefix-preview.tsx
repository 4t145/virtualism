import { useLocalization } from '@fluent/react';
import type { ResolvedLayerSection } from '@virtualism/shared';
import { Check, Copy, FileCode2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '../../../shared/ui.ts';

export interface CompiledPrefixPreviewProps {
  readonly hostCompiledTier0?: string;
  readonly fallbackSections: readonly ResolvedLayerSection[];
  readonly estimatedPrefixTokens: number;
}

function buildLocalFallbackPreview(sections: readonly ResolvedLayerSection[]): string {
  return sections
    .map((section) => {
      const heading =
        section.title !== undefined && section.title.length > 0
          ? `## ${section.title} (${section.id})`
          : `## ${section.id}`;
      return `${heading}\n${section.content}`;
    })
    .join('\n\n');
}

export function CompiledPrefixPreview({
  hostCompiledTier0,
  fallbackSections,
  estimatedPrefixTokens,
}: CompiledPrefixPreviewProps) {
  const { l10n } = useLocalization();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const isHostCompiled = hostCompiledTier0 !== undefined;
  const previewText = useMemo(() => {
    if (hostCompiledTier0 !== undefined) {
      return hostCompiledTier0;
    }
    return buildLocalFallbackPreview(fallbackSections);
  }, [hostCompiledTier0, fallbackSections]);

  const handleCopy = async (): Promise<void> => {
    if (previewText.length === 0 || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(previewText);
      setCopied(true);
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        setCopied(false);
      }, 1500);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  return (
    <Card data-compiled-prefix-preview="true">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <FileCode2 className="h-4 w-4 text-lane-pinned" aria-hidden="true" />
          <CardTitle>{formatFluentMessage(l10n, 'lanes-compiled-heading')}</CardTitle>
          <Badge variant={isHostCompiled ? 'success' : 'muted'}>
            {formatFluentMessage(
              l10n,
              isHostCompiled ? 'lanes-compiled-host-badge' : 'lanes-compiled-local-badge',
            )}
          </Badge>
        </div>

        <div className="flex items-center gap-2">
          <Badge variant="accent" className="font-mono">
            {formatFluentMessage(l10n, 'lanes-prefix-tokens-badge', {
              tokens: estimatedPrefixTokens,
            })}
          </Badge>
          <Button
            variant="secondary"
            size="sm"
            disabled={previewText.length === 0}
            onClick={() => {
              void handleCopy();
            }}
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {formatFluentMessage(l10n, copied ? 'lanes-compiled-copied' : 'common-action-copy')}
            </span>
          </Button>
        </div>
      </CardHeader>

      <CardContent>
        {previewText.trim().length === 0 ? (
          <div className="space-y-1.5 rounded-lg border border-dashed border-border-strong bg-surface-canvas/70 p-6 text-center text-xs">
            <div className="font-medium text-fg-primary">
              {formatFluentMessage(l10n, 'lanes-compiled-empty-title')}
            </div>
            <p className="mx-auto max-w-md text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-compiled-empty-desc')}
            </p>
          </div>
        ) : (
          <pre
            data-compiled-tier0-text="true"
            className="max-h-[65vh] overflow-auto rounded-lg border border-border-subtle bg-surface-canvas p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-fg-primary"
          >
            {previewText}
          </pre>
        )}
      </CardContent>
    </Card>
  );
}
