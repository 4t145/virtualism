import { useLocalization } from '@fluent/react';
import type { CharacterDef, WorldDef } from '@virtualism/shared';
import { Gauge, LayoutGrid, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { formatFluentMessage } from '../shared/i18n.ts';
import { Button, Tabs, TabsContent, TabsList, TabsTrigger, useTavernShell } from '../shared/ui.ts';
import { CacheDiagnosticsWidget } from '../widgets/cache-diagnostics.tsx';
import { PromptLanesBoardWidget } from '../widgets/prompt-lanes-board.tsx';

export function CanvasPage() {
  const { l10n } = useLocalization();
  const { rpc, activeSessionId } = useTavernShell();
  const [worlds, setWorlds] = useState<readonly WorldDef[]>([]);
  const [characters, setCharacters] = useState<readonly CharacterDef[]>([]);
  const [loading, setLoading] = useState(false);

  const loadAssets = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      setLoading(true);
      try {
        const res = await rpc.call('assets/list', {}, signal);
        if (res.ok) {
          setWorlds(res.value.worlds);
          setCharacters(res.value.characters);
        }
      } finally {
        setLoading(false);
      }
    },
    [rpc],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadAssets(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadAssets]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-surface-canvas p-6 text-fg-primary">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border-subtle pb-4">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold tracking-tight text-fg-primary">
              {formatFluentMessage(l10n, 'canvas-title')}
            </h1>
            <p className="text-sm text-fg-secondary">
              {formatFluentMessage(l10n, 'canvas-subtitle')}
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={loading}
            onClick={() => {
              void loadAssets();
            }}
          >
            <RefreshCw
              className={loading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'}
              aria-hidden="true"
            />
            <span>{formatFluentMessage(l10n, 'common-action-refresh')}</span>
          </Button>
        </header>

        <Tabs defaultValue="board">
          <TabsList>
            <TabsTrigger value="board">
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'canvas-tab-board')}</span>
            </TabsTrigger>
            <TabsTrigger value="diagnostics">
              <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'canvas-tab-diagnostics')}</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="board">
            <PromptLanesBoardWidget
              worlds={worlds}
              characters={characters}
              onSavedOverlay={() => {
                void loadAssets();
              }}
            />
          </TabsContent>

          <TabsContent value="diagnostics">
            <CacheDiagnosticsWidget
              {...(activeSessionId !== undefined ? { sessionId: activeSessionId } : {})}
            />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
