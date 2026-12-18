import { useLocalization } from '@fluent/react';
import {
  type AssetUri,
  assertNever,
  type CharacterDef,
  isWorkspaceAssetUri,
  type JsonObject,
  type SandboxUiLayoutMode,
  type SandboxUiSurfaceDef,
} from '@virtualism/shared';
import { ChevronDown, ChevronUp, Loader2, Lock } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import type { StoryGeneratedImageEntry, StoryLocalActionInput } from '../../../shared/story-ui.ts';
import { Badge, Button, cn } from '../../../shared/ui.ts';
import {
  areSandboxThemeSnapshotsEqual,
  clampSandboxHeightPx,
  composeSandboxSrcDoc,
  parseSandboxInboundMessage,
  readHostThemeSnapshot,
  SANDBOX_HUD_SURFACE_ID,
  type SandboxGenerateImageInput,
  type SandboxImageGeneratedHostMessage,
  type SandboxImageRegeneratedHostMessage,
  type SandboxNarrativeTurnView,
  type SandboxRegenerateImageInput,
  type SandboxResolvedCasHostMessage,
  type SandboxStateHostMessage,
  type SandboxThemeSnapshot,
} from '../model/bridge-protocol.ts';
import {
  buildHydratedAssetAliasMap,
  extractAssetKeysFromSurface,
  extractCasSha256FromUri,
  fetchAssetAsDataUri,
  readCachedCasDataUris,
  substituteCasUrisInActors,
  substituteCasUrisInHtml,
} from '../model/cas-hydration.ts';

export interface SandboxUiFrameProps {
  readonly surface: SandboxUiSurfaceDef;
  readonly publicWorldState: JsonObject;
  readonly turn: number;
  readonly actors: Readonly<Record<string, CharacterDef>>;
  readonly turns?: readonly SandboxNarrativeTurnView[];
  readonly generatedImages?: Readonly<Record<string, StoryGeneratedImageEntry>>;
  readonly isStreaming?: boolean;
  readonly worldTitle?: string;
  readonly theme?: SandboxThemeSnapshot;
  readonly layoutMode?: SandboxUiLayoutMode;
  /** When true, omits the inner title/badge header bar so the iframe renders edge-to-edge full-bleed. */
  readonly hideChrome?: boolean;
  readonly headerActions?: ReactNode;
  readonly fetchImpl?: typeof fetch;
  readonly onLocalAction: (input: Readonly<StoryLocalActionInput>) => Promise<void> | void;
  readonly onSendPrompt: (prompt: string) => Promise<void> | void;
  readonly onCancelTurn?: () => Promise<void> | void;
  readonly onRegenerateTurn?: (turn: number) => Promise<void> | void;
  readonly onGenerateImage?: (
    input: Readonly<SandboxGenerateImageInput>,
  ) => Promise<{ readonly uri: AssetUri }>;
  readonly onRegenerateImage?: (
    input: Readonly<SandboxRegenerateImageInput>,
  ) => Promise<StoryGeneratedImageEntry | undefined>;
  readonly onEscape?: () => void;
  readonly defaultOpen?: boolean;
  readonly className?: string;
}

/**
 * Cross-origin-isolated Tier-1 Story UI sandbox (`<iframe sandbox="allow-scripts">`).
 * Strictly omits `allow-same-origin` so untrusted HTML/CSS/JS has an opaque `null` origin
 * and communicates exclusively through Zod-validated `postMessage` frames.
 *
 * Supports collapsible top `'hud'` strips, full-height `'sidebar'` split panels, and
 * full-viewport `'stage'` custom frontends, parent-side authenticated CAS asset hydration
 * (`cas://sha256/...` -> `data:` URIs), and non-invasive `--vt-host-*` host theme syncing
 * (with explicit `data-vt-theme-sync="host"` opt-in for `--vt-*` & `color-scheme` mirroring)
 * without reloading `srcDoc`.
 */
export function SandboxUiFrame({
  surface,
  publicWorldState,
  turn,
  actors,
  turns,
  generatedImages,
  isStreaming,
  worldTitle,
  theme,
  layoutMode,
  hideChrome = false,
  headerActions,
  fetchImpl,
  onLocalAction,
  onSendPrompt,
  onCancelTurn,
  onRegenerateTurn,
  onGenerateImage,
  onRegenerateImage,
  onEscape,
  defaultOpen = true,
  className,
}: SandboxUiFrameProps) {
  const { l10n } = useLocalization();
  const [expanded, setExpanded] = useState(defaultOpen);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const effectiveMode: SandboxUiLayoutMode = layoutMode ?? surface.mode ?? 'hud';
  const isFullHeight = effectiveMode === 'stage' || effectiveMode === 'sidebar';
  const isFrameMounted = isFullHeight || expanded;

  // Observe host theme CSS tokens automatically when `theme` prop is not explicitly supplied.
  const [hostTheme, setHostTheme] = useState<SandboxThemeSnapshot | undefined>(() =>
    theme === undefined ? readHostThemeSnapshot() : undefined,
  );

  useEffect(() => {
    if (theme !== undefined || typeof document === 'undefined') {
      return undefined;
    }
    const syncHostTheme = (): void => {
      const next = readHostThemeSnapshot(document);
      setHostTheme((prev) => (areSandboxThemeSnapshotsEqual(prev, next) ? prev : next));
    };
    syncHostTheme();

    const root = document.documentElement;
    if (typeof MutationObserver === 'undefined' || root === null) {
      return undefined;
    }
    const observer = new MutationObserver(syncHostTheme);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-vt-theme', 'data-vt-scheme', 'style', 'class'],
    });
    return () => {
      observer.disconnect();
    };
  }, [theme]);

  const resolvedTheme = theme ?? hostTheme;

  // Parent-frame authenticated asset hydration (`vt-asset://...`, `cas://sha256/...`, and relative `assetAliases`)
  const referencedAssetKeys = useMemo(
    () => extractAssetKeysFromSurface(surface.html, actors, surface.assetAliases),
    [surface.html, actors, surface.assetAliases],
  );

  const [resolvedCasBySha, setResolvedCasBySha] = useState<ReadonlyMap<string, string>>(() =>
    readCachedCasDataUris(referencedAssetKeys, fetchImpl),
  );

  useEffect(() => {
    if (referencedAssetKeys.size === 0) {
      return undefined;
    }

    const cachedSnapshot = readCachedCasDataUris(referencedAssetKeys, fetchImpl);
    const missingKeys: string[] = [];
    for (const key of referencedAssetKeys) {
      if (!cachedSnapshot.has(key)) {
        missingKeys.push(key);
      }
    }

    if (cachedSnapshot.size > 0) {
      setResolvedCasBySha((prev) => {
        let changed = false;
        const merged = new Map(prev);
        for (const [key, dataUri] of cachedSnapshot) {
          if (merged.get(key) !== dataUri) {
            merged.set(key, dataUri);
            changed = true;
          }
        }
        return changed ? merged : prev;
      });
    }

    if (missingKeys.length === 0) {
      return undefined;
    }

    const controller = new AbortController();
    void Promise.all(
      missingKeys.map(async (key) => {
        const dataUri = await fetchAssetAsDataUri(key, {
          ...(fetchImpl !== undefined ? { fetchImpl } : {}),
          signal: controller.signal,
        });
        return [key, dataUri] as const;
      }),
    ).then((entries) => {
      if (controller.signal.aborted) {
        return;
      }
      setResolvedCasBySha((prev) => {
        let changed = false;
        const merged = new Map(prev);
        for (const [key, dataUri] of entries) {
          if (dataUri !== null && merged.get(key) !== dataUri) {
            merged.set(key, dataUri);
            changed = true;
          }
        }
        return changed ? merged : prev;
      });
    });

    return () => {
      controller.abort();
    };
  }, [referencedAssetKeys, fetchImpl]);

  const hydratedHtml = useMemo(
    () => substituteCasUrisInHtml(surface.html, resolvedCasBySha),
    [surface.html, resolvedCasBySha],
  );

  const hydratedActors = useMemo(
    () => substituteCasUrisInActors(actors, resolvedCasBySha),
    [actors, resolvedCasBySha],
  );

  const hydratedAssetAliases = useMemo(
    () => buildHydratedAssetAliasMap(surface.assetAliases, resolvedCasBySha),
    [surface.assetAliases, resolvedCasBySha],
  );

  // Capture latest theme for initial srcDoc paint; theme switches update live via postMessage
  // without regenerating srcDoc so interactive iframe state is never reset.
  const latestThemeRef = useRef<SandboxThemeSnapshot | undefined>(resolvedTheme);
  latestThemeRef.current = resolvedTheme;
  const latestAliasesRef = useRef<Readonly<Record<string, string>>>(hydratedAssetAliases);
  latestAliasesRef.current = hydratedAssetAliases;

  const composedSrcDoc = useMemo(
    () =>
      composeSandboxSrcDoc(hydratedHtml, {
        ...(latestThemeRef.current !== undefined ? { theme: latestThemeRef.current } : {}),
        ...(Object.keys(latestAliasesRef.current).length > 0
          ? { assetAliases: latestAliasesRef.current }
          : {}),
      }),
    [hydratedHtml],
  );

  // `srcDoc` revision whose document has finished loading (via `load` or its first bridge frame);
  // any mismatch with `composedSrcDoc` means the iframe is still parsing/rendering.
  const [loadedSrcDoc, setLoadedSrcDoc] = useState<string | null>(null);
  const composedSrcDocRef = useRef(composedSrcDoc);
  composedSrcDocRef.current = composedSrcDoc;

  useEffect(() => {
    if (!isFrameMounted) {
      setLoadedSrcDoc(null);
    }
  }, [isFrameMounted]);

  const onLocalActionRef = useRef(onLocalAction);
  onLocalActionRef.current = onLocalAction;
  const onSendPromptRef = useRef(onSendPrompt);
  onSendPromptRef.current = onSendPrompt;
  const onCancelTurnRef = useRef(onCancelTurn);
  onCancelTurnRef.current = onCancelTurn;
  const onRegenerateTurnRef = useRef(onRegenerateTurn);
  onRegenerateTurnRef.current = onRegenerateTurn;
  const onGenerateImageRef = useRef(onGenerateImage);
  onGenerateImageRef.current = onGenerateImage;
  const onRegenerateImageRef = useRef(onRegenerateImage);
  onRegenerateImageRef.current = onRegenerateImage;
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;
  const fetchImplRef = useRef(fetchImpl);
  fetchImplRef.current = fetchImpl;
  const resolvedCasByShaRef = useRef(resolvedCasBySha);
  resolvedCasByShaRef.current = resolvedCasBySha;

  const surfaceAliasesRef = useRef(surface.assetAliases);
  surfaceAliasesRef.current = surface.assetAliases;

  const statePayloadRef = useRef<SandboxStateHostMessage>({
    type: 'virtualism:state',
    publicWorldState,
    turn,
    actors: hydratedActors,
    ...(turns !== undefined ? { turns } : {}),
    ...(generatedImages !== undefined ? { generatedImages } : {}),
    ...(isStreaming !== undefined ? { isStreaming } : {}),
    ...(worldTitle !== undefined ? { worldTitle } : {}),
    ...(resolvedTheme !== undefined ? { theme: resolvedTheme } : {}),
    ...(Object.keys(hydratedAssetAliases).length > 0 ? { assetAliases: hydratedAssetAliases } : {}),
  });
  statePayloadRef.current = {
    type: 'virtualism:state',
    publicWorldState,
    turn,
    actors: hydratedActors,
    ...(turns !== undefined ? { turns } : {}),
    ...(generatedImages !== undefined ? { generatedImages } : {}),
    ...(isStreaming !== undefined ? { isStreaming } : {}),
    ...(worldTitle !== undefined ? { worldTitle } : {}),
    ...(resolvedTheme !== undefined ? { theme: resolvedTheme } : {}),
    ...(Object.keys(hydratedAssetAliases).length > 0 ? { assetAliases: hydratedAssetAliases } : {}),
  };

  const heightPx = clampSandboxHeightPx(surface.heightPx);
  const resolvedTitle =
    surface.title !== undefined && surface.title.trim().length > 0
      ? surface.title.trim()
      : formatFluentMessage(l10n, 'sandbox-hud-default-title');

  const postCurrentState = useCallback((): void => {
    const targetWindow = iframeRef.current?.contentWindow;
    if (targetWindow === null || targetWindow === undefined) {
      return;
    }
    targetWindow.postMessage(statePayloadRef.current, '*');
  }, []);

  const handleIframeLoad = useCallback((): void => {
    setLoadedSrcDoc(composedSrcDocRef.current);
    postCurrentState();
  }, [postCurrentState]);

  // Sync updated host state & theme into the sandbox whenever inputs change.
  useEffect(() => {
    if (!isFrameMounted) {
      return;
    }
    postCurrentState();
  }, [
    isFrameMounted,
    publicWorldState,
    turn,
    hydratedActors,
    hydratedAssetAliases,
    turns,
    generatedImages,
    isStreaming,
    worldTitle,
    resolvedTheme,
    postCurrentState,
  ]);

  // Listen to inbound iframe bridge messages with strict source verification and Zod parsing.
  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const resolveController = new AbortController();

    const handleMessage = (event: MessageEvent): void => {
      const iframeWindow = iframeRef.current?.contentWindow;
      if (iframeWindow === null || iframeWindow === undefined || event.source !== iframeWindow) {
        return;
      }
      const parsed = parseSandboxInboundMessage(event.data);
      if (parsed === undefined) {
        return;
      }
      setLoadedSrcDoc(composedSrcDocRef.current);
      switch (parsed.type) {
        case 'virtualism:local-action':
          void onLocalActionRef.current({
            surfaceId: SANDBOX_HUD_SURFACE_ID,
            actionId: parsed.actionId,
            ...(parsed.stateMerge !== undefined ? { stateMerge: parsed.stateMerge } : {}),
            summaryForNextTurn: parsed.summaryForNextTurn,
          });
          return;
        case 'virtualism:prompt':
          void onSendPromptRef.current(parsed.prompt);
          return;
        case 'virtualism:cancel-turn':
          void onCancelTurnRef.current?.();
          return;
        case 'virtualism:regenerate-turn':
          void onRegenerateTurnRef.current?.(parsed.turn);
          return;
        case 'virtualism:resolve-cas': {
          const rawUri = parsed.uri.trim();
          const aliasedTarget = surfaceAliasesRef.current?.[rawUri] ?? rawUri;
          const casSha = extractCasSha256FromUri(aliasedTarget);
          if (casSha === undefined && !isWorkspaceAssetUri(aliasedTarget)) {
            const reply: SandboxResolvedCasHostMessage = {
              type: 'virtualism:cas-resolved',
              requestId: parsed.requestId,
              uri: parsed.uri,
              resolvedUrl: null,
            };
            iframeWindow.postMessage(reply, '*');
            return;
          }
          const lookupKey = casSha ?? aliasedTarget;
          const alreadyResolved =
            latestAliasesRef.current[rawUri] ?? resolvedCasByShaRef.current.get(lookupKey);
          if (alreadyResolved !== undefined) {
            const reply: SandboxResolvedCasHostMessage = {
              type: 'virtualism:cas-resolved',
              requestId: parsed.requestId,
              uri: parsed.uri,
              resolvedUrl: alreadyResolved,
            };
            iframeWindow.postMessage(reply, '*');
            return;
          }
          void fetchAssetAsDataUri(lookupKey, {
            ...(fetchImplRef.current !== undefined ? { fetchImpl: fetchImplRef.current } : {}),
            signal: resolveController.signal,
          }).then((resolvedUrl) => {
            if (resolveController.signal.aborted) {
              return;
            }
            const currentWindow = iframeRef.current?.contentWindow;
            if (
              currentWindow === null ||
              currentWindow === undefined ||
              currentWindow !== iframeWindow
            ) {
              return;
            }
            const reply: SandboxResolvedCasHostMessage = {
              type: 'virtualism:cas-resolved',
              requestId: parsed.requestId,
              uri: parsed.uri,
              resolvedUrl,
            };
            currentWindow.postMessage(reply, '*');
          });
          return;
        }
        case 'virtualism:generate-image': {
          const handler = onGenerateImageRef.current;
          if (handler === undefined) {
            const reply: SandboxImageGeneratedHostMessage = {
              type: 'virtualism:image-generated',
              requestId: parsed.requestId,
              ok: false,
              error: 'IMAGE_GEN_NOT_ENABLED',
            };
            iframeWindow.postMessage(reply, '*');
            return;
          }
          const genInput: SandboxGenerateImageInput = {
            prompt: parsed.prompt,
            ...(parsed.negativePrompt !== undefined
              ? { negativePrompt: parsed.negativePrompt }
              : {}),
            ...(parsed.aspectRatio !== undefined ? { aspectRatio: parsed.aspectRatio } : {}),
            ...(parsed.referenceAssets !== undefined
              ? { referenceAssets: parsed.referenceAssets }
              : {}),
            ...(parsed.label !== undefined ? { label: parsed.label } : {}),
          };
          void Promise.resolve(handler(genInput))
            .then(async ({ uri }) => {
              if (resolveController.signal.aborted) {
                return;
              }
              const lookupKey = extractCasSha256FromUri(uri) ?? uri;
              let resolvedUrl = '';
              const cached = resolvedCasByShaRef.current.get(lookupKey);
              if (cached !== undefined) {
                resolvedUrl = cached;
              } else {
                const hydrated = await fetchAssetAsDataUri(lookupKey, {
                  ...(fetchImplRef.current !== undefined
                    ? { fetchImpl: fetchImplRef.current }
                    : {}),
                  signal: resolveController.signal,
                });
                resolvedUrl = hydrated ?? '';
              }
              if (resolveController.signal.aborted) {
                return;
              }
              const currentWindow = iframeRef.current?.contentWindow;
              if (
                currentWindow === null ||
                currentWindow === undefined ||
                currentWindow !== iframeWindow
              ) {
                return;
              }
              const reply: SandboxImageGeneratedHostMessage = {
                type: 'virtualism:image-generated',
                requestId: parsed.requestId,
                ok: true,
                uri,
                resolvedUrl,
              };
              currentWindow.postMessage(reply, '*');
            })
            .catch((err: unknown) => {
              if (resolveController.signal.aborted) {
                return;
              }
              const currentWindow = iframeRef.current?.contentWindow;
              if (
                currentWindow === null ||
                currentWindow === undefined ||
                currentWindow !== iframeWindow
              ) {
                return;
              }
              const message = err instanceof Error ? err.message : String(err);
              const reply: SandboxImageGeneratedHostMessage = {
                type: 'virtualism:image-generated',
                requestId: parsed.requestId,
                ok: false,
                error: message.trim().length > 0 ? message : 'IMAGE_GEN_FAILED',
              };
              currentWindow.postMessage(reply, '*');
            });
          return;
        }
        case 'virtualism:regenerate-image': {
          const handler = onRegenerateImageRef.current;
          if (handler === undefined) {
            const reply: SandboxImageRegeneratedHostMessage = {
              type: 'virtualism:image-regenerated',
              requestId: parsed.requestId,
              ok: false,
              error: 'IMAGE_GEN_NOT_ENABLED',
            };
            iframeWindow.postMessage(reply, '*');
            return;
          }
          const regenInput: SandboxRegenerateImageInput = {
            targetUri: parsed.targetUri,
            ...(parsed.turn !== undefined ? { turn: parsed.turn } : {}),
            prompt: parsed.prompt,
            ...(parsed.negativePrompt !== undefined
              ? { negativePrompt: parsed.negativePrompt }
              : {}),
            ...(parsed.aspectRatio !== undefined ? { aspectRatio: parsed.aspectRatio } : {}),
            ...(parsed.label !== undefined ? { label: parsed.label } : {}),
            ...(parsed.actors !== undefined ? { actors: parsed.actors } : {}),
            ...(parsed.referenceAssets !== undefined
              ? { referenceAssets: parsed.referenceAssets }
              : {}),
          };
          void Promise.resolve(handler(regenInput))
            .then(async (entry) => {
              if (resolveController.signal.aborted) {
                return;
              }
              if (entry === undefined) {
                const currentWindow = iframeRef.current?.contentWindow;
                if (
                  currentWindow === null ||
                  currentWindow === undefined ||
                  currentWindow !== iframeWindow
                ) {
                  return;
                }
                const reply: SandboxImageRegeneratedHostMessage = {
                  type: 'virtualism:image-regenerated',
                  requestId: parsed.requestId,
                  ok: false,
                  error: 'IMAGE_REGEN_FAILED',
                };
                currentWindow.postMessage(reply, '*');
                return;
              }
              const lookupKey = extractCasSha256FromUri(entry.uri) ?? entry.uri;
              let resolvedUrl = '';
              const cached = resolvedCasByShaRef.current.get(lookupKey);
              if (cached !== undefined) {
                resolvedUrl = cached;
              } else {
                const hydrated = await fetchAssetAsDataUri(lookupKey, {
                  ...(fetchImplRef.current !== undefined
                    ? { fetchImpl: fetchImplRef.current }
                    : {}),
                  signal: resolveController.signal,
                });
                resolvedUrl = hydrated ?? '';
              }
              if (resolveController.signal.aborted) {
                return;
              }
              const currentWindow = iframeRef.current?.contentWindow;
              if (
                currentWindow === null ||
                currentWindow === undefined ||
                currentWindow !== iframeWindow
              ) {
                return;
              }
              const reply: SandboxImageRegeneratedHostMessage = {
                type: 'virtualism:image-regenerated',
                requestId: parsed.requestId,
                ok: true,
                rootUri: entry.rootUri,
                previousUri: parsed.targetUri,
                uri: entry.uri,
                resolvedUrl,
                prompt: entry.prompt,
                ...(entry.negativePrompt !== undefined
                  ? { negativePrompt: entry.negativePrompt }
                  : {}),
                ...(entry.aspectRatio !== undefined ? { aspectRatio: entry.aspectRatio } : {}),
                ...(entry.label !== undefined ? { label: entry.label } : {}),
                ...(entry.actors !== undefined && entry.actors.length > 0
                  ? { actors: entry.actors }
                  : {}),
                ...(entry.referenceAssets !== undefined && entry.referenceAssets.length > 0
                  ? { referenceAssets: entry.referenceAssets }
                  : {}),
              };
              currentWindow.postMessage(reply, '*');
            })
            .catch((err: unknown) => {
              if (resolveController.signal.aborted) {
                return;
              }
              const currentWindow = iframeRef.current?.contentWindow;
              if (
                currentWindow === null ||
                currentWindow === undefined ||
                currentWindow !== iframeWindow
              ) {
                return;
              }
              const message = err instanceof Error ? err.message : String(err);
              const reply: SandboxImageRegeneratedHostMessage = {
                type: 'virtualism:image-regenerated',
                requestId: parsed.requestId,
                ok: false,
                error: message.trim().length > 0 ? message : 'IMAGE_REGEN_FAILED',
              };
              currentWindow.postMessage(reply, '*');
            });
          return;
        }
        case 'virtualism:escape':
          onEscapeRef.current?.();
          return;
        default:
          assertNever(parsed);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      resolveController.abort();
      window.removeEventListener('message', handleMessage);
    };
  }, []);

  return (
    <section
      data-sandbox-ui-frame="true"
      data-sandbox-layout-mode={effectiveMode}
      data-sandbox-chrome-hidden={hideChrome ? 'true' : 'false'}
      className={cn(
        isFullHeight
          ? 'flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-canvas'
          : 'overflow-hidden rounded-xl border border-border-subtle bg-surface-panel shadow-xs',
        className,
      )}
    >
      {!hideChrome && (
        <div
          data-sandbox-ui-header="true"
          className={cn(
            'flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3 py-1.5 text-xs',
            isFullHeight ? 'bg-surface-panel/90' : 'bg-surface-elevated/60',
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-semibold text-fg-primary">{resolvedTitle}</span>
            <Badge variant="muted" data-sandbox-isolated-badge="true" className="gap-1 text-[10px]">
              <Lock className="h-2.5 w-2.5 text-accent-primary" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'sandbox-hud-isolated-badge')}</span>
            </Badge>
            {effectiveMode === 'stage' && (
              <Badge variant="accent" data-sandbox-stage-badge="true" className="text-[10px]">
                {formatFluentMessage(l10n, 'sandbox-hud-stage-badge')}
              </Badge>
            )}
            {effectiveMode === 'sidebar' && (
              <Badge variant="accent" data-sandbox-sidebar-badge="true" className="text-[10px]">
                {formatFluentMessage(l10n, 'sandbox-hud-sidebar-badge')}
              </Badge>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {headerActions}
            {!isFullHeight && (
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0"
                data-sandbox-ui-toggle="true"
                aria-expanded={expanded}
                aria-label={formatFluentAttribute(
                  l10n,
                  expanded ? 'sandbox-hud-collapse' : 'sandbox-hud-expand',
                  'aria-label',
                )}
                title={formatFluentAttribute(
                  l10n,
                  expanded ? 'sandbox-hud-collapse' : 'sandbox-hud-expand',
                  'title',
                )}
                onClick={() => setExpanded((prev) => !prev)}
              >
                {expanded ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </Button>
            )}
          </div>
        </div>
      )}

      {isFrameMounted && (
        <div
          data-sandbox-frame-viewport="true"
          className={cn('relative', isFullHeight && 'flex min-h-0 flex-1 flex-col')}
        >
          <iframe
            ref={iframeRef}
            title={resolvedTitle}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={composedSrcDoc}
            onLoad={handleIframeLoad}
            {...(!isFullHeight ? { style: { height: `${heightPx}px` } } : {})}
            className={cn(
              'block w-full border-0 bg-surface-canvas',
              isFullHeight && 'min-h-0 flex-1',
            )}
          />
          {loadedSrcDoc !== composedSrcDoc && (
            <div
              data-sandbox-loading-overlay="true"
              role="status"
              aria-live="polite"
              className="pointer-events-none absolute inset-0 flex items-center justify-center bg-surface-canvas/80 backdrop-blur-xs"
            >
              <div className="flex items-center gap-2 rounded-full border border-border-subtle bg-surface-panel/90 px-3 py-1.5 text-xs text-fg-secondary shadow-xs">
                <Loader2
                  className="h-3.5 w-3.5 animate-spin text-accent-primary"
                  aria-hidden="true"
                />
                <span>{formatFluentMessage(l10n, 'sandbox-hud-loading')}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
