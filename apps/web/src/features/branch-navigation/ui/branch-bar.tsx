import { useLocalization } from '@fluent/react';
import type { SessionId } from '@virtualism/shared';
import { GitBranchPlus, PencilLine, RefreshCw } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { AIBranchSelector, Button, Textarea } from '../../../shared/ui.ts';
import type { BranchNavigationStore } from '../model/branch-store.ts';

export interface BranchBarProps {
  readonly store: BranchNavigationStore;
  readonly sessionId: SessionId;
  readonly turn: number;
  readonly originalPrompt?: string;
  readonly disabled?: boolean;
}

export function BranchBar({
  store,
  sessionId,
  turn,
  originalPrompt = '',
  disabled = false,
}: BranchBarProps) {
  const { l10n } = useLocalization();
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [editing, setEditing] = useState(false);
  const [draftPrompt, setDraftPrompt] = useState(originalPrompt);

  useEffect(() => {
    setDraftPrompt(originalPrompt);
  }, [originalPrompt]);

  useEffect(() => {
    if (turn <= 0) {
      return;
    }
    const controller = new AbortController();
    void store.loadSiblings(sessionId, turn, controller.signal);
    return () => {
      controller.abort();
    };
  }, [store, sessionId, turn]);

  if (turn <= 0) {
    return null;
  }

  const entry = snapshot.byTurn[turn];
  const total = entry?.siblings.length ?? 0;
  const current = entry !== undefined && entry.activeIndex >= 0 ? entry.activeIndex + 1 : 1;
  const busy = disabled || entry?.busy === true;

  const handleSubmitEdit = async (): Promise<void> => {
    const trimmed = draftPrompt.trim();
    if (trimmed.length === 0) {
      return;
    }
    const childId = await store.editAndForkTurn(sessionId, turn, trimmed);
    if (childId !== undefined) {
      setEditing(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {total > 1 && (
          <AIBranchSelector
            current={current}
            total={total}
            disabled={busy}
            statusAriaLabel={formatFluentAttribute(l10n, 'branch-switcher-status', 'aria-label', {
              current,
              total,
            })}
            onPrevious={() => {
              store.switchSibling(turn, -1);
            }}
            onNext={() => {
              store.switchSibling(turn, 1);
            }}
          />
        )}

        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => {
            void store.swipeTurn(sessionId, turn);
          }}
        >
          <RefreshCw
            className={busy ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'}
            aria-hidden="true"
          />
          <span>{formatFluentMessage(l10n, 'branch-action-swipe')}</span>
        </Button>

        {originalPrompt.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setEditing((prev) => !prev);
            }}
          >
            <PencilLine className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'branch-action-edit-fork')}</span>
          </Button>
        )}

        {entry?.errorMessage !== undefined && (
          <span className="text-xs text-status-danger">{entry.errorMessage}</span>
        )}
      </div>

      {editing && (
        <div className="flex flex-col gap-2 rounded-lg border border-border-strong bg-surface-panel p-2.5">
          <Textarea
            value={draftPrompt}
            onChange={(event) => setDraftPrompt(event.target.value)}
            placeholder={formatFluentAttribute(l10n, 'branch-editor-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'branch-editor-input', 'aria-label')}
            rows={2}
          />
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              {formatFluentMessage(l10n, 'common-action-cancel')}
            </Button>
            <Button
              variant="default"
              size="sm"
              disabled={busy || draftPrompt.trim().length === 0}
              onClick={() => {
                void handleSubmitEdit();
              }}
            >
              <GitBranchPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'branch-editor-submit')}</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
