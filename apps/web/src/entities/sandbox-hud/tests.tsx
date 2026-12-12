// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import {
  type CharacterDef,
  formatCasAssetUri,
  parseCasSha256,
  parseCharacterId,
} from '@virtualism/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTavernI18nService } from '../../shared/i18n.ts';
import {
  clearCasDataUriCache,
  composeSandboxSrcDoc,
  extractCasSha256SetFromSurface,
  fetchCasAsDataUri,
  parseSandboxInboundMessage,
  SANDBOX_HUD_SURFACE_ID,
  type SandboxNarrativeTurnView,
  type SandboxThemeSnapshot,
  SandboxUiFrame,
  substituteCasUrisInActors,
  substituteCasUrisInHtml,
} from '../sandbox-hud.ts';
import sandboxHudEnUs from './i18n/en-US.ftl';
import sandboxHudZhCn from './i18n/zh-CN.ftl';

afterEach(() => {
  cleanup();
  clearCasDataUriCache();
});

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);

function makeTextResponse(body: string, contentType: string, status = 200): Response {
  const bytes = new TextEncoder().encode(body);
  return new Response(bytes, {
    status,
    headers: { 'Content-Type': contentType },
  });
}

describe('entities/sandbox-hud', () => {
  it('composes srcDoc with window.Virtualism bridge, theme CSS vars, and strictly validates inbound postMessage payloads with Zod', () => {
    const snippetDoc = composeSandboxSrcDoc('<div id="hp">10</div>');
    expect(snippetDoc).toContain('<!doctype html>');
    expect(snippetDoc).toContain('window.Virtualism=Object.freeze');
    expect(snippetDoc.indexOf('window.Virtualism')).toBeLessThan(
      snippetDoc.indexOf('<div id="hp">10</div>'),
    );

    const fullHtmlDoc = composeSandboxSrcDoc(
      '<!doctype html><html><head><title>HUD</title></head><body><main>OK</main></body></html>',
    );
    expect(fullHtmlDoc.indexOf('window.Virtualism')).toBeGreaterThan(fullHtmlDoc.indexOf('<head>'));
    expect(fullHtmlDoc.indexOf('window.Virtualism')).toBeLessThan(fullHtmlDoc.indexOf('<title>'));

    const themeSnapshot: SandboxThemeSnapshot = {
      themeId: 'parchment',
      scheme: 'light',
      tokens: {
        '--vt-surface-canvas': 'oklch(0.97 0.01 80)',
        '--vt-fg-primary': 'oklch(0.2 0.02 60)',
        'not-a-css-var': 'ignored',
        '--vt-bad-injection': 'red;}</style><script>alert(1)</script>',
      },
    };
    const themedDoc = composeSandboxSrcDoc('<main>Stage</main>', { theme: themeSnapshot });
    expect(themedDoc).toContain('<style id="vt-host-theme-vars">');
    expect(themedDoc).toContain('color-scheme:light');
    expect(themedDoc).toContain('--vt-surface-canvas:oklch(0.97 0.01 80)');
    expect(themedDoc).toContain('--vt-fg-primary:oklch(0.2 0.02 60)');
    expect(themedDoc).toContain('data-vt-scheme="light"');
    expect(themedDoc).not.toContain('not-a-css-var');
    expect(themedDoc).not.toContain('alert(1)');

    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:local-action',
        actionId: 'drink_potion',
        stateMerge: { hp: { $delta: 10 } },
        summaryForNextTurn: 'Player drank a healing potion (+10 HP).',
      }),
    ).toEqual({
      type: 'virtualism:local-action',
      actionId: 'drink_potion',
      stateMerge: { hp: { $delta: 10 } },
      summaryForNextTurn: 'Player drank a healing potion (+10 HP).',
    });

    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:prompt',
        prompt: 'Inspect the cracked lantern.',
      }),
    ).toEqual({
      type: 'virtualism:prompt',
      prompt: 'Inspect the cracked lantern.',
    });

    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:resolve-cas',
        requestId: 'req-42',
        uri: `cas://sha256/${SHA_A}`,
      }),
    ).toEqual({
      type: 'virtualism:resolve-cas',
      requestId: 'req-42',
      uri: `cas://sha256/${SHA_A}`,
    });

    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:cancel-turn',
      }),
    ).toEqual({
      type: 'virtualism:cancel-turn',
    });

    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:regenerate-turn',
        turn: 2,
      }),
    ).toEqual({
      type: 'virtualism:regenerate-turn',
      turn: 2,
    });

    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:escape',
      }),
    ).toEqual({
      type: 'virtualism:escape',
    });

    // Rejects unknown types, empty prompts, invalid regenerate turns, empty resolve-cas fields, or non-object stateMerge
    expect(parseSandboxInboundMessage({ type: 'unknown', prompt: 'hi' })).toBeUndefined();
    expect(
      parseSandboxInboundMessage({ type: 'virtualism:regenerate-turn', turn: 0 }),
    ).toBeUndefined();
    expect(
      parseSandboxInboundMessage({ type: 'virtualism:regenerate-turn', turn: 1.5 }),
    ).toBeUndefined();
    expect(
      parseSandboxInboundMessage({ type: 'virtualism:regenerate-turn', turn: -2 }),
    ).toBeUndefined();
    expect(
      parseSandboxInboundMessage({ type: 'virtualism:prompt', prompt: '   ' }),
    ).toBeUndefined();
    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:resolve-cas',
        requestId: '  ',
        uri: `cas://sha256/${SHA_A}`,
      }),
    ).toBeUndefined();
    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:local-action',
        actionId: 'bad',
        stateMerge: 'not-an-object',
        summaryForNextTurn: 'bad',
      }),
    ).toBeUndefined();
  });

  it('executes injected window.Virtualism bridge script for turns, live theme syncing, and resolveAsset caching', async () => {
    const doc = composeSandboxSrcDoc('<div id="root"></div>');
    const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(doc);
    expect(scriptMatch?.[1]).toBeDefined();
    const bridgeCode = scriptMatch?.[1] ?? '';

    const postedToParent: unknown[] = [];
    const messageListeners: Array<(event: { data: unknown }) => void> = [];
    const keydownListeners: Array<(event: { key?: string; defaultPrevented?: boolean }) => void> =
      [];
    const styleProps = new Map<string, string>();
    const rootEl = {
      dataset: {} as Record<string, string>,
      style: {
        colorScheme: '',
        setProperty(k: string, v: string) {
          styleProps.set(k, v);
        },
      },
    };
    const fakeWin: {
      Virtualism?: {
        onState: (cb: (s: Record<string, unknown>) => void) => () => void;
        cancelTurn: () => void;
        regenerateTurn: (turnNum: unknown) => void;
        resolveAsset: (uri: unknown) => Promise<unknown>;
      };
      addEventListener: (name: string, fn: (event: Record<string, unknown>) => void) => void;
      parent: { postMessage: (payload: unknown, targetOrigin: string) => void };
    } = {
      addEventListener(name, fn) {
        if (name === 'message') {
          messageListeners.push(fn as (event: { data: unknown }) => void);
        } else if (name === 'keydown') {
          keydownListeners.push(
            fn as (event: { key?: string; defaultPrevented?: boolean }) => void,
          );
        }
      },
      parent: {
        postMessage(payload) {
          postedToParent.push(payload);
        },
      },
    };
    const fakeDoc = { documentElement: rootEl };

    new Function('window', 'document', bridgeCode)(fakeWin, fakeDoc);
    expect(fakeWin.Virtualism).toBeDefined();

    const receivedStates: Array<Record<string, unknown>> = [];
    fakeWin.Virtualism?.onState((state) => {
      receivedStates.push(state);
    });

    const sampleTurns: readonly SandboxNarrativeTurnView[] = [
      {
        turn: 1,
        status: 'completed',
        userText: 'Open the iron gate.',
        segments: [
          { kind: 'narration', id: 'n1', markdown: 'The gate groans open.', closed: true },
        ],
      },
    ];

    // Deliver host state with turns, streaming flag, title, and theme tokens
    for (const listener of messageListeners) {
      listener({
        data: {
          type: 'virtualism:state',
          publicWorldState: { hp: 18 },
          turn: 1,
          actors: {},
          turns: sampleTurns,
          isStreaming: true,
          worldTitle: 'Iron Gate',
          theme: {
            themeId: 'obsidian',
            scheme: 'dark',
            tokens: { '--vt-surface-canvas': 'oklch(0.15 0.01 260)' },
          },
        },
      });
    }

    expect(receivedStates).toHaveLength(1);
    expect(receivedStates[0]).toMatchObject({
      publicWorldState: { hp: 18 },
      turn: 1,
      turns: sampleTurns,
      isStreaming: true,
      worldTitle: 'Iron Gate',
      theme: {
        themeId: 'obsidian',
        scheme: 'dark',
      },
    });
    expect(rootEl.dataset['vtScheme']).toBe('dark');
    expect(rootEl.dataset['vtTheme']).toBe('obsidian');
    expect(styleProps.get('--vt-surface-canvas')).toBe('oklch(0.15 0.01 260)');

    // Non-CAS URIs resolve immediately without posting to parent
    expect(await fakeWin.Virtualism?.resolveAsset('https://example.com/a.png')).toBe(
      'https://example.com/a.png',
    );
    expect(postedToParent).toHaveLength(0);

    // CAS URI posts virtualism:resolve-cas and resolves when virtualism:cas-resolved arrives
    const casUri = `cas://sha256/${SHA_A}`;
    const resolvePromise = fakeWin.Virtualism?.resolveAsset(casUri);
    expect(postedToParent).toHaveLength(1);
    const reqMsg = postedToParent[0] as { type: string; requestId: string; uri: string };
    expect(reqMsg.type).toBe('virtualism:resolve-cas');
    expect(reqMsg.uri).toBe(casUri);

    for (const listener of messageListeners) {
      listener({
        data: {
          type: 'virtualism:cas-resolved',
          requestId: reqMsg.requestId,
          uri: casUri,
          resolvedUrl: 'data:image/png;base64,QUJD',
        },
      });
    }
    expect(await resolvePromise).toBe('data:image/png;base64,QUJD');

    // Second call hits in-iframe cache with zero extra postMessage calls
    expect(await fakeWin.Virtualism?.resolveAsset(casUri)).toBe('data:image/png;base64,QUJD');
    expect(postedToParent).toHaveLength(1);

    // Null resolvedUrl resolves cleanly to empty string and is NOT cached
    const missingUri = `cas://sha256/${SHA_B}`;
    const missingPromise = fakeWin.Virtualism?.resolveAsset(missingUri);
    const req2 = postedToParent[1] as { requestId: string };
    for (const listener of messageListeners) {
      listener({
        data: {
          type: 'virtualism:cas-resolved',
          requestId: req2.requestId,
          uri: missingUri,
          resolvedUrl: null,
        },
      });
    }
    expect(await missingPromise).toBe('');

    // cancelTurn and regenerateTurn bridge helpers post validated messages and ignore invalid turns
    const postedBeforeControls = postedToParent.length;
    fakeWin.Virtualism?.cancelTurn();
    fakeWin.Virtualism?.regenerateTurn(3);
    fakeWin.Virtualism?.regenerateTurn(4.9);
    fakeWin.Virtualism?.regenerateTurn(0);
    fakeWin.Virtualism?.regenerateTurn(-1);
    fakeWin.Virtualism?.regenerateTurn('not-a-number');

    expect(postedToParent.slice(postedBeforeControls)).toEqual([
      { type: 'virtualism:cancel-turn' },
      { type: 'virtualism:regenerate-turn', turn: 3 },
      { type: 'virtualism:regenerate-turn', turn: 4 },
    ]);

    // Escape keydown inside iframe posts `virtualism:escape` unless already defaultPrevented
    const postedBeforeKeys = postedToParent.length;
    expect(keydownListeners.length).toBeGreaterThan(0);
    for (const listener of keydownListeners) {
      listener({ key: 'Enter', defaultPrevented: false });
      listener({ key: 'Escape', defaultPrevented: true });
      listener({ key: 'Escape', defaultPrevented: false });
    }
    expect(postedToParent.slice(postedBeforeKeys)).toEqual([{ type: 'virtualism:escape' }]);
  });

  it('extracts, fetches with same-origin credentials, caches, and substitutes CAS URIs in HTML and actors', async () => {
    const elenaId = parseCharacterId('elena');
    const avatarUri = formatCasAssetUri(parseCasSha256(SHA_A));
    const smileUri = formatCasAssetUri(parseCasSha256(SHA_B));
    const bgUri = `cas://sha256/${SHA_C}`;

    const actors: Readonly<Record<string, CharacterDef>> = {
      [elenaId]: {
        id: elenaId,
        version: '1.0.0',
        name: 'Elena',
        persona: { coreIdentity: 'Keeper' },
        presentation: {
          avatar: avatarUri,
          sprites: { smile: smileUri },
          accentHue: 40,
        },
      },
    };

    const html = `<img src="${bgUri}" /><img src="${avatarUri}" />`;
    const extracted = extractCasSha256SetFromSurface(html, actors);
    expect([...extracted].sort()).toEqual([SHA_A, SHA_B, SHA_C]);

    // Empty substitution map preserves exact object & string references
    expect(substituteCasUrisInHtml(html, new Map())).toBe(html);
    expect(substituteCasUrisInActors(actors, new Map())).toBe(actors);

    const resolvedMap = new Map<string, string>([
      [SHA_A, 'data:image/png;base64,QVZBVEF'],
      [SHA_B, 'data:image/webp;base64,U01JTEU='],
      [SHA_C, 'data:image/svg+xml;base64,Qkc='],
    ]);

    const substitutedHtml = substituteCasUrisInHtml(html, resolvedMap);
    expect(substitutedHtml).toBe(
      '<img src="data:image/svg+xml;base64,Qkc=" /><img src="data:image/png;base64,QVZBVEF" />',
    );

    const substitutedActors = substituteCasUrisInActors(actors, resolvedMap);
    expect(substitutedActors).not.toBe(actors);
    expect(substitutedActors[elenaId]?.presentation.avatar).toBe('data:image/png;base64,QVZBVEF');
    expect(substitutedActors[elenaId]?.presentation.sprites?.['smile']).toBe(
      'data:image/webp;base64,U01JTEU=',
    );

    // fetchCasAsDataUri uses credentials:'same-origin', encodes base64, and caches per fetchImpl
    const mockFetch = vi.fn<typeof fetch>(async () =>
      makeTextResponse('<svg></svg>', 'image/svg+xml; charset=utf-8'),
    );
    const first = await fetchCasAsDataUri(SHA_C, { fetchImpl: mockFetch });
    const second = await fetchCasAsDataUri(SHA_C, { fetchImpl: mockFetch });
    expect(first).toBe(`data:image/svg+xml;base64,${btoa('<svg></svg>')}`);
    expect(second).toBe(first);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining(`sha256=${SHA_C}`),
      expect.objectContaining({ credentials: 'same-origin' }),
    );

    // Invalid SHA or non-200 response returns null cleanly
    expect(await fetchCasAsDataUri('not-a-sha', { fetchImpl: mockFetch })).toBeNull();
    const failingFetch = vi.fn<typeof fetch>(async () => new Response('missing', { status: 404 }));
    expect(await fetchCasAsDataUri(SHA_A, { fetchImpl: failingFetch })).toBeNull();
  });

  it('renders cross-origin-isolated <iframe sandbox="allow-scripts"> without allow-same-origin and bridges verified postMessage calls', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });

    const onLocalAction = vi.fn();
    const onSendPrompt = vi.fn();
    const onCancelTurn = vi.fn();
    const onRegenerateTurn = vi.fn();
    const onEscape = vi.fn();
    const elenaId = parseCharacterId('elena');

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <SandboxUiFrame
            surface={{
              title: 'Tactical Compass',
              heightPx: 240,
              html: '<div id="hud">Compass</div>',
            }}
            publicWorldState={{ hp: 20, maxHp: 24 }}
            turn={3}
            actors={{
              [elenaId]: {
                id: elenaId,
                version: '1.0.0',
                name: 'Elena',
                persona: { coreIdentity: 'Warm tavern host' },
                presentation: { accentHue: 35 },
              },
            }}
            onLocalAction={onLocalAction}
            onSendPrompt={onSendPrompt}
            onCancelTurn={onCancelTurn}
            onRegenerateTurn={onRegenerateTurn}
            onEscape={onEscape}
          />
        </LocalizationProvider>,
      );

      const frame = container.querySelector('[data-sandbox-ui-frame="true"]');
      expect(frame).not.toBeNull();
      expect(frame?.getAttribute('data-sandbox-layout-mode')).toBe('hud');
      expect(
        container.querySelector('[data-sandbox-isolated-badge="true"]')?.textContent,
      ).toContain('Sandboxed UI');

      const iframe = container.querySelector('iframe');
      expect(iframe).not.toBeNull();
      // CRITICAL SECURITY INVARIANT: sandbox MUST be strictly "allow-scripts", NEVER "allow-same-origin"
      expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts');
      expect(iframe?.getAttribute('sandbox')).not.toContain('allow-same-origin');
      expect(iframe?.getAttribute('referrerpolicy')).toBe('no-referrer');
      expect(iframe?.getAttribute('srcdoc')).toContain('window.Virtualism');
      expect(iframe?.style.height).toBe('240px');

      const fakeIframeWindow = { postMessage: vi.fn() } as unknown as Window;
      if (iframe !== null) {
        Object.defineProperty(iframe, 'contentWindow', {
          configurable: true,
          value: fakeIframeWindow,
        });
        fireEvent.load(iframe);
      }

      expect(fakeIframeWindow.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'virtualism:state',
          publicWorldState: { hp: 20, maxHp: 24 },
          turn: 3,
        }),
        '*',
      );

      // Untrusted source is strictly ignored
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window,
          data: { type: 'virtualism:prompt', prompt: 'Should be ignored' },
        }),
      );
      expect(onSendPrompt).not.toHaveBeenCalled();

      // Verified iframe source dispatches local-action and prompt cleanly
      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: {
            type: 'virtualism:local-action',
            actionId: 'toggle_lantern',
            stateMerge: { lanternLit: true },
            summaryForNextTurn: 'Player lit the storm lantern.',
          },
        }),
      );
      expect(onLocalAction).toHaveBeenCalledWith({
        surfaceId: SANDBOX_HUD_SURFACE_ID,
        actionId: 'toggle_lantern',
        stateMerge: { lanternLit: true },
        summaryForNextTurn: 'Player lit the storm lantern.',
      });

      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: {
            type: 'virtualism:prompt',
            prompt: 'Step onto the rain-slicked pier.',
          },
        }),
      );
      expect(onSendPrompt).toHaveBeenCalledWith('Step onto the rain-slicked pier.');

      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: { type: 'virtualism:cancel-turn' },
        }),
      );
      expect(onCancelTurn).toHaveBeenCalledTimes(1);

      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: { type: 'virtualism:regenerate-turn', turn: 3 },
        }),
      );
      expect(onRegenerateTurn).toHaveBeenCalledWith(3);

      // Invalid turn number is rejected before reaching callback
      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: { type: 'virtualism:regenerate-turn', turn: 0 },
        }),
      );
      expect(onRegenerateTurn).toHaveBeenCalledTimes(1);

      // Escape forwarded from verified iframe triggers onEscape; untrusted source is ignored
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window,
          data: { type: 'virtualism:escape' },
        }),
      );
      expect(onEscape).not.toHaveBeenCalled();

      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: { type: 'virtualism:escape' },
        }),
      );
      expect(onEscape).toHaveBeenCalledTimes(1);

      // Collapsing unmounts the iframe cleanly
      const toggleBtn = container.querySelector('[data-sandbox-ui-toggle="true"]');
      expect(toggleBtn).not.toBeNull();
      if (toggleBtn instanceof HTMLElement) {
        fireEvent.click(toggleBtn);
      }
      expect(container.querySelector('iframe')).toBeNull();
    } finally {
      disposeSlices();
      i18nCtrl.dispose();
    }
  });

  it('hydrates CAS assets into srcDoc and actors, answers virtualism:resolve-cas round-trips, syncs theme live without srcDoc reload, and supports stage layout mode', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });

    const elenaId = parseCharacterId('elena');
    const avatarUri = formatCasAssetUri(parseCasSha256(SHA_A));
    const onDemandUri = `cas://sha256/${SHA_B}`;
    const bgUri = `cas://sha256/${SHA_C}`;

    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes(SHA_A)) {
        return makeTextResponse('AVATAR', 'image/png');
      }
      if (url.includes(SHA_B)) {
        return makeTextResponse('ON_DEMAND', 'image/webp');
      }
      if (url.includes(SHA_C)) {
        return makeTextResponse('<svg/>', 'image/svg+xml');
      }
      return new Response('not found', { status: 404 });
    });

    const lightTheme: SandboxThemeSnapshot = {
      themeId: 'parchment',
      scheme: 'light',
      tokens: { '--vt-surface-canvas': 'oklch(0.96 0.01 80)' },
    };
    const darkTheme: SandboxThemeSnapshot = {
      themeId: 'obsidian',
      scheme: 'dark',
      tokens: { '--vt-surface-canvas': 'oklch(0.15 0.01 260)' },
    };
    const turns: readonly SandboxNarrativeTurnView[] = [
      {
        turn: 0,
        status: 'completed',
        openingTitle: 'Prologue',
        segments: [
          { kind: 'narration', id: 'op-1', markdown: 'Rain taps the glass.', closed: true },
        ],
      },
    ];

    try {
      const { container, rerender } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <SandboxUiFrame
            surface={{
              title: 'Visual Novel Stage',
              mode: 'stage',
              heightPx: 200,
              html: `<img id="bg" src="${bgUri}" />`,
            }}
            publicWorldState={{ scene: 'harbor' }}
            turn={0}
            actors={{
              [elenaId]: {
                id: elenaId,
                version: '1.0.0',
                name: 'Elena',
                persona: { coreIdentity: 'Host' },
                presentation: { avatar: avatarUri },
              },
            }}
            turns={turns}
            isStreaming={false}
            worldTitle="Harbor Chronicles"
            theme={lightTheme}
            fetchImpl={mockFetch}
            headerActions={
              <button type="button" data-custom-header-action="true">
                Exit
              </button>
            }
            onLocalAction={vi.fn()}
            onSendPrompt={vi.fn()}
          />
        </LocalizationProvider>,
      );

      // Stage layout mode invariants: full-viewport data attr, no collapse toggle, no fixed height, headerActions rendered
      const frame = container.querySelector('[data-sandbox-ui-frame="true"]');
      expect(frame?.getAttribute('data-sandbox-layout-mode')).toBe('stage');
      expect(container.querySelector('[data-sandbox-ui-toggle="true"]')).toBeNull();
      expect(container.querySelector('[data-sandbox-stage-badge="true"]')).not.toBeNull();
      expect(container.querySelector('[data-custom-header-action="true"]')).not.toBeNull();

      const iframe = container.querySelector('iframe');
      expect(iframe).not.toBeNull();
      expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts');
      expect(iframe?.style.height).toBe('');

      const expectedBgDataUri = `data:image/svg+xml;base64,${btoa('<svg/>')}`;
      const expectedAvatarDataUri = `data:image/png;base64,${btoa('AVATAR')}`;

      // Wait for parent-side CAS hydration into srcDoc
      await waitFor(() => {
        const srcDoc = iframe?.getAttribute('srcdoc') ?? '';
        expect(srcDoc).toContain(expectedBgDataUri);
        expect(srcDoc).toContain('<style id="vt-host-theme-vars">');
        expect(srcDoc).toContain('color-scheme:light');
      });

      const srcDocBeforeThemeSwitch = iframe?.getAttribute('srcdoc') ?? '';
      const fakeIframeWindow = { postMessage: vi.fn() } as unknown as Window;
      if (iframe !== null) {
        Object.defineProperty(iframe, 'contentWindow', {
          configurable: true,
          value: fakeIframeWindow,
        });
        fireEvent.load(iframe);
      }

      expect(fakeIframeWindow.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'virtualism:state',
          turns,
          isStreaming: false,
          worldTitle: 'Harbor Chronicles',
          theme: lightTheme,
          actors: expect.objectContaining({
            [elenaId]: expect.objectContaining({
              presentation: expect.objectContaining({ avatar: expectedAvatarDataUri }),
            }),
          }),
        }),
        '*',
      );

      // Switching theme updates live iframe via postMessage WITHOUT reloading srcDoc
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <SandboxUiFrame
            surface={{
              title: 'Visual Novel Stage',
              mode: 'stage',
              heightPx: 200,
              html: `<img id="bg" src="${bgUri}" />`,
            }}
            publicWorldState={{ scene: 'harbor' }}
            turn={0}
            actors={{
              [elenaId]: {
                id: elenaId,
                version: '1.0.0',
                name: 'Elena',
                persona: { coreIdentity: 'Host' },
                presentation: { avatar: avatarUri },
              },
            }}
            turns={turns}
            isStreaming={false}
            worldTitle="Harbor Chronicles"
            theme={darkTheme}
            fetchImpl={mockFetch}
            headerActions={
              <button type="button" data-custom-header-action="true">
                Exit
              </button>
            }
            onLocalAction={vi.fn()}
            onSendPrompt={vi.fn()}
          />
        </LocalizationProvider>,
      );

      expect(iframe?.getAttribute('srcdoc')).toBe(srcDocBeforeThemeSwitch);
      expect(fakeIframeWindow.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'virtualism:state',
          theme: darkTheme,
        }),
        '*',
      );

      // On-demand `virtualism:resolve-cas` postMessage round-trip resolves through parent fetchImpl
      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: {
            type: 'virtualism:resolve-cas',
            requestId: 'req-ondemand-1',
            uri: onDemandUri,
          },
        }),
      );

      await waitFor(() => {
        expect(fakeIframeWindow.postMessage).toHaveBeenCalledWith(
          {
            type: 'virtualism:cas-resolved',
            requestId: 'req-ondemand-1',
            uri: onDemandUri,
            resolvedUrl: `data:image/webp;base64,${btoa('ON_DEMAND')}`,
          },
          '*',
        );
      });

      // Invalid CAS URI replies with resolvedUrl: null
      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: {
            type: 'virtualism:resolve-cas',
            requestId: 'req-bad-2',
            uri: 'cas://sha256/invalid',
          },
        }),
      );
      expect(fakeIframeWindow.postMessage).toHaveBeenCalledWith(
        {
          type: 'virtualism:cas-resolved',
          requestId: 'req-bad-2',
          uri: 'cas://sha256/invalid',
          resolvedUrl: null,
        },
        '*',
      );
    } finally {
      disposeSlices();
      i18nCtrl.dispose();
    }
  });

  it('auto-observes host document theme attributes and CSS tokens when theme prop is omitted', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });

    const root = document.documentElement;
    const prevTheme = root.getAttribute('data-vt-theme');
    const prevScheme = root.getAttribute('data-vt-scheme');
    const prevCanvasVar = root.style.getPropertyValue('--vt-surface-canvas');

    root.setAttribute('data-vt-theme', 'obsidian');
    root.setAttribute('data-vt-scheme', 'dark');
    root.style.setProperty('--vt-surface-canvas', 'oklch(0.16 0.01 260)');

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <SandboxUiFrame
            surface={{ title: 'Auto Theme HUD', html: '<div>Theme</div>' }}
            publicWorldState={{}}
            turn={0}
            actors={{}}
            onLocalAction={vi.fn()}
            onSendPrompt={vi.fn()}
          />
        </LocalizationProvider>,
      );

      const iframe = container.querySelector('iframe');
      expect(iframe).not.toBeNull();
      const initialSrcDoc = iframe?.getAttribute('srcdoc') ?? '';
      expect(initialSrcDoc).toContain('--vt-surface-canvas:oklch(0.16 0.01 260)');
      expect(initialSrcDoc).toContain('color-scheme:dark');

      const fakeIframeWindow = { postMessage: vi.fn() } as unknown as Window;
      if (iframe !== null) {
        Object.defineProperty(iframe, 'contentWindow', {
          configurable: true,
          value: fakeIframeWindow,
        });
        fireEvent.load(iframe);
      }

      // Mutate host theme attributes & CSS tokens -> MutationObserver pushes live update without reloading srcDoc
      root.setAttribute('data-vt-theme', 'parchment');
      root.setAttribute('data-vt-scheme', 'light');
      root.style.setProperty('--vt-surface-canvas', 'oklch(0.96 0.01 80)');

      await waitFor(() => {
        expect(fakeIframeWindow.postMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'virtualism:state',
            theme: expect.objectContaining({
              themeId: 'parchment',
              scheme: 'light',
              tokens: expect.objectContaining({
                '--vt-surface-canvas': 'oklch(0.96 0.01 80)',
              }),
            }),
          }),
          '*',
        );
      });
      expect(iframe?.getAttribute('srcdoc')).toBe(initialSrcDoc);
    } finally {
      if (prevTheme === null) {
        root.removeAttribute('data-vt-theme');
      } else {
        root.setAttribute('data-vt-theme', prevTheme);
      }
      if (prevScheme === null) {
        root.removeAttribute('data-vt-scheme');
      } else {
        root.setAttribute('data-vt-scheme', prevScheme);
      }
      if (prevCanvasVar.length === 0) {
        root.style.removeProperty('--vt-surface-canvas');
      } else {
        root.style.setProperty('--vt-surface-canvas', prevCanvasVar);
      }
      disposeSlices();
      i18nCtrl.dispose();
    }
  });

  it('supports full-height sidebar layout mode and hideChrome edge-to-edge full-bleed mounting', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });

    try {
      const sidebarView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <SandboxUiFrame
            surface={{
              title: 'Companion Phone',
              mode: 'sidebar',
              heightPx: 220,
              html: '<aside>Phone</aside>',
            }}
            publicWorldState={{ battery: 95 }}
            turn={1}
            actors={{}}
            onLocalAction={vi.fn()}
            onSendPrompt={vi.fn()}
          />
        </LocalizationProvider>,
      );

      const sidebarFrame = sidebarView.container.querySelector('[data-sandbox-ui-frame="true"]');
      expect(sidebarFrame?.getAttribute('data-sandbox-layout-mode')).toBe('sidebar');
      expect(sidebarFrame?.getAttribute('data-sandbox-chrome-hidden')).toBe('false');
      expect(
        sidebarView.container.querySelector('[data-sandbox-sidebar-badge="true"]')?.textContent,
      ).toContain('Sidebar Split');
      expect(sidebarView.container.querySelector('[data-sandbox-ui-toggle="true"]')).toBeNull();
      const sidebarIframe = sidebarView.container.querySelector('iframe');
      expect(sidebarIframe).not.toBeNull();
      expect(sidebarIframe?.style.height).toBe('');
      sidebarView.unmount();

      const fullBleedView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <SandboxUiFrame
            surface={{
              title: 'Full Bleed Stage',
              mode: 'stage',
              html: '<main>Edge-to-Edge</main>',
            }}
            layoutMode="stage"
            hideChrome={true}
            publicWorldState={{}}
            turn={2}
            actors={{}}
            onLocalAction={vi.fn()}
            onSendPrompt={vi.fn()}
          />
        </LocalizationProvider>,
      );

      const stageFrame = fullBleedView.container.querySelector('[data-sandbox-ui-frame="true"]');
      expect(stageFrame?.getAttribute('data-sandbox-layout-mode')).toBe('stage');
      expect(stageFrame?.getAttribute('data-sandbox-chrome-hidden')).toBe('true');
      expect(fullBleedView.container.querySelector('[data-sandbox-ui-header="true"]')).toBeNull();
      const stageIframe = fullBleedView.container.querySelector('iframe');
      expect(stageIframe).not.toBeNull();
      expect(stageIframe?.getAttribute('sandbox')).toBe('allow-scripts');
      expect(stageIframe?.style.height).toBe('');
    } finally {
      disposeSlices();
      i18nCtrl.dispose();
    }
  });
});
