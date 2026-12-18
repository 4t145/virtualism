// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import {
  type CharacterDef,
  formatCasAssetUri,
  parseAssetUri,
  parseCasSha256,
  parseCharacterId,
} from '@virtualism/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTavernI18nService } from '../../shared/i18n.ts';
import {
  clearCasDataUriCache,
  composeSandboxSrcDoc,
  extractCasSha256SetFromSurface,
  fetchAssetAsDataUri,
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

function extractHostThemeStyleBlock(srcDoc: string): string {
  const match = /<style id="vt-host-theme-vars">([\s\S]*?)<\/style>/.exec(srcDoc);
  return match?.[1] ?? '';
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
        '--vt-surface-panel': 'oklch(0.94 0.018 80)',
        '--vt-fg-primary': 'oklch(0.2 0.02 60)',
        '--vt-host-existing': '1px',
        '--custom-gap': '8px',
        'not-a-css-var': 'ignored',
        '--vt-bad-injection': 'red;}</style><script>alert(1)</script>',
      },
    };
    // Strict style isolation by default: exposes only non-colliding --vt-host-* vars & data-vt-host-* attrs
    const themedDoc = composeSandboxSrcDoc('<main>Stage</main>', { theme: themeSnapshot });
    const themedStyleCss = extractHostThemeStyleBlock(themedDoc);
    expect(themedDoc).toContain('<style id="vt-host-theme-vars">');
    expect(themedStyleCss).toContain('--vt-host-surface-canvas:oklch(0.97 0.01 80)');
    expect(themedStyleCss).toContain('--vt-host-surface-panel:oklch(0.94 0.018 80)');
    expect(themedStyleCss).toContain('--vt-host-fg-primary:oklch(0.2 0.02 60)');
    expect(themedStyleCss).toContain('--vt-host-existing:1px');
    expect(themedStyleCss).toContain('--vt-host-custom-gap:8px');
    expect(themedStyleCss).not.toContain('color-scheme:');
    expect(themedStyleCss).not.toContain('--vt-surface-canvas:');
    expect(themedStyleCss).not.toContain('--vt-surface-panel:');
    expect(themedStyleCss).not.toContain('--vt-fg-primary:');
    expect(themedDoc).toContain('data-vt-host-scheme="light"');
    expect(themedDoc).toContain('r.dataset.vtHostScheme="light"');
    expect(themedDoc).toContain('r.dataset.vtHostTheme=tid');
    expect(themedDoc).not.toContain('color-scheme:light');
    expect(themedDoc).not.toContain('color-scheme:dark');
    expect(themedDoc).not.toContain('--vt-surface-canvas:');
    expect(themedDoc).not.toContain('--vt-surface-panel:');
    expect(themedDoc).not.toContain('--vt-fg-primary:');
    expect(themedDoc).not.toContain('data-vt-scheme=');
    expect(themedDoc).not.toContain('r.dataset.vtScheme');
    expect(themedDoc).not.toContain('r.dataset.vtTheme=');
    expect(themedDoc).not.toContain('style.colorScheme');
    expect(themedDoc).not.toContain('style.setProperty');
    expect(themedDoc).not.toContain('not-a-css-var');
    expect(themedDoc).not.toContain('alert(1)');

    // Non-<html> elements declaring data-vt-theme-sync="host" do not opt the document in
    const nestedAttrDoc = composeSandboxSrcDoc(
      '<div data-vt-theme-sync="host">Isolated card</div>',
      { theme: themeSnapshot },
    );
    const nestedAttrStyleCss = extractHostThemeStyleBlock(nestedAttrDoc);
    expect(nestedAttrStyleCss).not.toContain('color-scheme:');
    expect(nestedAttrStyleCss).not.toContain('--vt-surface-canvas:');

    // Explicit opt-in via composeSandboxSrcDoc option on body fragment
    const optedInFragmentDoc = composeSandboxSrcDoc('<main>Utility</main>', {
      theme: themeSnapshot,
      inheritHostTheme: true,
    });
    expect(optedInFragmentDoc).toContain('data-vt-theme-sync="host"');
    expect(optedInFragmentDoc).toContain('data-vt-host-scheme="light"');
    expect(optedInFragmentDoc).toContain('data-vt-scheme="light"');
    expect(optedInFragmentDoc).toContain('color-scheme:light');
    expect(optedInFragmentDoc).toContain('--vt-host-surface-canvas:oklch(0.97 0.01 80)');
    expect(optedInFragmentDoc).toContain('--vt-surface-canvas:oklch(0.97 0.01 80)');
    expect(optedInFragmentDoc).toContain('r.dataset.vtScheme="light"');
    expect(optedInFragmentDoc).toContain('r.dataset.vtTheme=tid');

    // Explicit opt-in via <html data-vt-theme-sync="host"> (case-insensitive, single or double quotes)
    const optedInHtmlDoc = composeSandboxSrcDoc(
      "<!doctype html><HTML lang='en' DATA-VT-THEME-SYNC='HOST'><head><title>Tool</title></head><body>OK</body></html>",
      { theme: themeSnapshot },
    );
    expect(optedInHtmlDoc).toContain('color-scheme:light');
    expect(optedInHtmlDoc).toContain('--vt-host-surface-canvas:oklch(0.97 0.01 80)');
    expect(optedInHtmlDoc).toContain('--vt-surface-canvas:oklch(0.97 0.01 80)');
    expect(optedInHtmlDoc).toContain('r.dataset.vtScheme="light"');
    expect(optedInHtmlDoc).toContain('r.dataset.vtTheme=tid');

    // Explicit opt-in via option on existing <html> without attribute marks r.dataset.vtThemeSync="host"
    const optedInExistingShell = composeSandboxSrcDoc(
      '<!doctype html><html><head><title>Tool</title></head><body>OK</body></html>',
      { theme: themeSnapshot, inheritHostTheme: true },
    );
    expect(optedInExistingShell).toContain('r.dataset.vtThemeSync="host"');
    expect(optedInExistingShell).toContain('color-scheme:light');
    expect(optedInExistingShell).toContain('--vt-surface-canvas:oklch(0.97 0.01 80)');

    // Opt-in without an initial theme still marks vtThemeSync for future live virtualism:state updates
    const optedInDeferredTheme = composeSandboxSrcDoc(
      '<!doctype html><html><body>OK</body></html>',
      { inheritHostTheme: true },
    );
    expect(optedInDeferredTheme).toContain('r.dataset.vtThemeSync="host"');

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

  it('executes injected window.Virtualism bridge script with default style isolation, opt-in stylesheet theme syncing (never inline root.style), and resolveAsset caching', async () => {
    const doc = composeSandboxSrcDoc('<div id="root"></div>');
    const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(doc);
    expect(scriptMatch?.[1]).toBeDefined();
    const bridgeCode = scriptMatch?.[1] ?? '';

    const createBridgeHarness = (opts?: { readonly syncHost?: boolean }) => {
      const postedToParent: unknown[] = [];
      const messageListeners: Array<(event: { data: unknown }) => void> = [];
      const keydownListeners: Array<(event: { key?: string; defaultPrevented?: boolean }) => void> =
        [];
      const sandboxDoc = document.implementation.createHTMLDocument('sandbox');
      const authorStyle = sandboxDoc.createElement('style');
      authorStyle.id = 'author-styles';
      authorStyle.textContent =
        '.card{background:var(--vt-surface-panel, rgba(24, 18, 40, 0.96));}';
      sandboxDoc.head.appendChild(authorStyle);

      if (opts?.syncHost === true) {
        sandboxDoc.documentElement.setAttribute('data-vt-theme-sync', 'host');
      }

      const inlineStyleSetPropertySpy = vi.spyOn(sandboxDoc.documentElement.style, 'setProperty');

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

      new Function('window', 'document', bridgeCode)(fakeWin, sandboxDoc);
      expect(fakeWin.Virtualism).toBeDefined();

      return {
        sandboxDoc,
        authorStyle,
        inlineStyleSetPropertySpy,
        fakeWin,
        postedToParent,
        messageListeners,
        keydownListeners,
      };
    };

    // 1. Default isolated custom UI: light host theme NEVER leaks color-scheme or --vt-* onto :root or root.style
    const isolated = createBridgeHarness();
    const receivedStates: Array<Record<string, unknown>> = [];
    isolated.fakeWin.Virtualism?.onState((state) => {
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

    for (const listener of isolated.messageListeners) {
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
            themeId: 'parchment',
            scheme: 'light',
            tokens: {
              '--vt-surface-canvas': 'oklch(0.97 0.01 80)',
              '--vt-surface-panel': 'oklch(0.94 0.018 80)',
              '--vt-bad-injection': 'red;}</style><script>alert(1)</script>',
            },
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
        themeId: 'parchment',
        scheme: 'light',
      },
    });
    expect(isolated.sandboxDoc.documentElement.dataset['vtHostScheme']).toBe('light');
    expect(isolated.sandboxDoc.documentElement.dataset['vtHostTheme']).toBe('parchment');
    expect(isolated.sandboxDoc.documentElement.dataset['vtScheme']).toBeUndefined();
    expect(isolated.sandboxDoc.documentElement.dataset['vtTheme']).toBeUndefined();
    expect(isolated.sandboxDoc.documentElement.style.colorScheme).toBe('');
    expect(isolated.inlineStyleSetPropertySpy).not.toHaveBeenCalled();

    const isolatedStyleEl = isolated.sandboxDoc.getElementById('vt-host-theme-vars');
    expect(isolatedStyleEl).not.toBeNull();
    // Injected stylesheet sits BEFORE author styles so author :root rules always retain cascade priority
    expect(isolated.sandboxDoc.head.firstChild).toBe(isolatedStyleEl);
    expect(isolatedStyleEl?.textContent).toContain('--vt-host-surface-canvas:oklch(0.97 0.01 80)');
    expect(isolatedStyleEl?.textContent).toContain('--vt-host-surface-panel:oklch(0.94 0.018 80)');
    expect(isolatedStyleEl?.textContent).not.toContain('color-scheme:');
    expect(isolatedStyleEl?.textContent).not.toContain('--vt-surface-canvas:');
    expect(isolatedStyleEl?.textContent).not.toContain('--vt-surface-panel:');
    expect(isolatedStyleEl?.textContent).not.toContain('alert(1)');

    // 2. Opt-in host theme sync (`data-vt-theme-sync="host"`): live theme switches update #vt-host-theme-vars, never inline root.style
    const synced = createBridgeHarness({ syncHost: true });
    for (const listener of synced.messageListeners) {
      listener({
        data: {
          type: 'virtualism:state',
          publicWorldState: {},
          turn: 1,
          actors: {},
          theme: {
            themeId: 'parchment',
            scheme: 'light',
            tokens: { '--vt-surface-canvas': 'oklch(0.97 0.01 80)' },
          },
        },
      });
    }
    const syncedStyleEl = synced.sandboxDoc.getElementById('vt-host-theme-vars');
    expect(syncedStyleEl).not.toBeNull();
    expect(synced.sandboxDoc.head.firstChild).toBe(syncedStyleEl);
    expect(synced.sandboxDoc.documentElement.dataset['vtHostScheme']).toBe('light');
    expect(synced.sandboxDoc.documentElement.dataset['vtHostTheme']).toBe('parchment');
    expect(synced.sandboxDoc.documentElement.dataset['vtScheme']).toBe('light');
    expect(synced.sandboxDoc.documentElement.dataset['vtTheme']).toBe('parchment');
    expect(syncedStyleEl?.textContent).toContain('color-scheme:light');
    expect(syncedStyleEl?.textContent).toContain('--vt-host-surface-canvas:oklch(0.97 0.01 80)');
    expect(syncedStyleEl?.textContent).toContain('--vt-surface-canvas:oklch(0.97 0.01 80)');
    expect(synced.sandboxDoc.documentElement.style.colorScheme).toBe('');
    expect(synced.inlineStyleSetPropertySpy).not.toHaveBeenCalled();

    // Live switch to dark theme updates #vt-host-theme-vars in-place with zero inline style mutations
    for (const listener of synced.messageListeners) {
      listener({
        data: {
          type: 'virtualism:state',
          publicWorldState: {},
          turn: 2,
          actors: {},
          theme: {
            themeId: 'obsidian',
            scheme: 'dark',
            tokens: { '--vt-surface-canvas': 'oklch(0.15 0.01 260)' },
          },
        },
      });
    }
    expect(synced.sandboxDoc.documentElement.dataset['vtHostScheme']).toBe('dark');
    expect(synced.sandboxDoc.documentElement.dataset['vtHostTheme']).toBe('obsidian');
    expect(synced.sandboxDoc.documentElement.dataset['vtScheme']).toBe('dark');
    expect(synced.sandboxDoc.documentElement.dataset['vtTheme']).toBe('obsidian');
    expect(syncedStyleEl?.textContent).toContain('color-scheme:dark');
    expect(syncedStyleEl?.textContent).toContain('--vt-host-surface-canvas:oklch(0.15 0.01 260)');
    expect(syncedStyleEl?.textContent).toContain('--vt-surface-canvas:oklch(0.15 0.01 260)');
    expect(synced.sandboxDoc.documentElement.style.colorScheme).toBe('');
    expect(synced.inlineStyleSetPropertySpy).not.toHaveBeenCalled();

    // Non-CAS URIs resolve immediately without posting to parent
    expect(await isolated.fakeWin.Virtualism?.resolveAsset('https://example.com/a.png')).toBe(
      'https://example.com/a.png',
    );
    expect(isolated.postedToParent).toHaveLength(0);

    // CAS URI posts virtualism:resolve-cas and resolves when virtualism:cas-resolved arrives
    const casUri = `cas://sha256/${SHA_A}`;
    const resolvePromise = isolated.fakeWin.Virtualism?.resolveAsset(casUri);
    expect(isolated.postedToParent).toHaveLength(1);
    const reqMsg = isolated.postedToParent[0] as { type: string; requestId: string; uri: string };
    expect(reqMsg.type).toBe('virtualism:resolve-cas');
    expect(reqMsg.uri).toBe(casUri);

    for (const listener of isolated.messageListeners) {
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
    expect(await isolated.fakeWin.Virtualism?.resolveAsset(casUri)).toBe(
      'data:image/png;base64,QUJD',
    );
    expect(isolated.postedToParent).toHaveLength(1);

    // Null resolvedUrl resolves cleanly to empty string and is NOT cached
    const missingUri = `cas://sha256/${SHA_B}`;
    const missingPromise = isolated.fakeWin.Virtualism?.resolveAsset(missingUri);
    const req2 = isolated.postedToParent[1] as { requestId: string };
    for (const listener of isolated.messageListeners) {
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
    const postedBeforeControls = isolated.postedToParent.length;
    isolated.fakeWin.Virtualism?.cancelTurn();
    isolated.fakeWin.Virtualism?.regenerateTurn(3);
    isolated.fakeWin.Virtualism?.regenerateTurn(4.9);
    isolated.fakeWin.Virtualism?.regenerateTurn(0);
    isolated.fakeWin.Virtualism?.regenerateTurn(-1);
    isolated.fakeWin.Virtualism?.regenerateTurn('not-a-number');

    expect(isolated.postedToParent.slice(postedBeforeControls)).toEqual([
      { type: 'virtualism:cancel-turn' },
      { type: 'virtualism:regenerate-turn', turn: 3 },
      { type: 'virtualism:regenerate-turn', turn: 4 },
    ]);

    // Escape keydown inside iframe posts `virtualism:escape` unless already defaultPrevented
    const postedBeforeKeys = isolated.postedToParent.length;
    expect(isolated.keydownListeners.length).toBeGreaterThan(0);
    for (const listener of isolated.keydownListeners) {
      listener({ key: 'Enter', defaultPrevented: false });
      listener({ key: 'Escape', defaultPrevented: true });
      listener({ key: 'Escape', defaultPrevented: false });
    }
    expect(isolated.postedToParent.slice(postedBeforeKeys)).toEqual([
      { type: 'virtualism:escape' },
    ]);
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
      ).toContain('Sandboxed');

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

      // Wait for parent-side CAS hydration into srcDoc (style-isolated by default: --vt-host-* only, no color-scheme or --vt-* bleed)
      await waitFor(() => {
        const srcDoc = iframe?.getAttribute('srcdoc') ?? '';
        const hostStyleCss = extractHostThemeStyleBlock(srcDoc);
        expect(srcDoc).toContain(expectedBgDataUri);
        expect(srcDoc).toContain('<style id="vt-host-theme-vars">');
        expect(hostStyleCss).toContain('--vt-host-surface-canvas:oklch(0.96 0.01 80)');
        expect(hostStyleCss).not.toContain('color-scheme:');
        expect(hostStyleCss).not.toContain('--vt-surface-canvas:');
        expect(srcDoc).toContain('data-vt-host-scheme="light"');
        expect(srcDoc).not.toContain('color-scheme:light');
        expect(srcDoc).not.toContain('--vt-surface-canvas:');
        expect(srcDoc).not.toContain('data-vt-scheme=');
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
      const initialHostStyleCss = extractHostThemeStyleBlock(initialSrcDoc);
      expect(initialHostStyleCss).toContain('--vt-host-surface-canvas:oklch(0.16 0.01 260)');
      expect(initialHostStyleCss).not.toContain('--vt-surface-canvas:');
      expect(initialHostStyleCss).not.toContain('color-scheme:');
      expect(initialSrcDoc).toContain('data-vt-host-scheme="dark"');
      expect(initialSrcDoc).not.toContain('--vt-surface-canvas:');
      expect(initialSrcDoc).not.toContain('color-scheme:dark');

      // An explicit <html data-vt-theme-sync="host"> surface inside SandboxUiFrame opts into live --vt-* + color-scheme mirroring
      const optInView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <SandboxUiFrame
            surface={{
              title: 'Host-Synced Utility HUD',
              html: '<!doctype html><html data-vt-theme-sync="host"><head><title>Sync</title></head><body>Utility</body></html>',
            }}
            publicWorldState={{}}
            turn={0}
            actors={{}}
            onLocalAction={vi.fn()}
            onSendPrompt={vi.fn()}
          />
        </LocalizationProvider>,
      );
      const optInSrcDoc = optInView.container.querySelector('iframe')?.getAttribute('srcdoc') ?? '';
      const optInHostStyleCss = extractHostThemeStyleBlock(optInSrcDoc);
      expect(optInHostStyleCss).toContain('color-scheme:dark');
      expect(optInHostStyleCss).toContain('--vt-host-surface-canvas:oklch(0.16 0.01 260)');
      expect(optInHostStyleCss).toContain('--vt-surface-canvas:oklch(0.16 0.01 260)');
      optInView.unmount();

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

  it('parses virtualism:generate-image inbound messages, embeds window.Virtualism.generateImage bridge, and hydrates returned CAS assets to data URIs', async () => {
    const srcDoc = composeSandboxSrcDoc('<main>Stage</main>');
    expect(srcDoc).toContain('generateImage:function(input)');
    expect(srcDoc).toContain("data.type==='virtualism:image-generated'");

    const refUri = formatCasAssetUri(parseCasSha256(SHA_A));
    const parsedValid = parseSandboxInboundMessage({
      type: 'virtualism:generate-image',
      requestId: 'img-1',
      prompt: 'Lantern lit harbor at dusk',
      negativePrompt: 'blurry',
      aspectRatio: '16:9',
      referenceAssets: [refUri],
      label: 'Harbor Scene',
    });
    expect(parsedValid).toEqual({
      type: 'virtualism:generate-image',
      requestId: 'img-1',
      prompt: 'Lantern lit harbor at dusk',
      negativePrompt: 'blurry',
      aspectRatio: '16:9',
      referenceAssets: [refUri],
      label: 'Harbor Scene',
    });
    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:generate-image',
        requestId: 'img-2',
        prompt: '   ',
      }),
    ).toBeUndefined();

    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });

    try {
      // 1. When onGenerateImage is omitted -> replies with IMAGE_GEN_NOT_ENABLED
      const disabledView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <SandboxUiFrame
            surface={{ title: 'Stage', mode: 'stage', html: '<main>Stage</main>' }}
            publicWorldState={{}}
            turn={1}
            actors={{}}
            onLocalAction={vi.fn()}
            onSendPrompt={vi.fn()}
          />
        </LocalizationProvider>,
      );

      const disabledIframe = disabledView.container.querySelector('iframe');
      expect(disabledIframe).not.toBeNull();
      const disabledPosted: unknown[] = [];
      const disabledFakeWin = {
        postMessage: (msg: unknown) => disabledPosted.push(msg),
      };
      if (disabledIframe !== null) {
        Object.defineProperty(disabledIframe, 'contentWindow', {
          configurable: true,
          value: disabledFakeWin,
        });
      }

      window.dispatchEvent(
        new MessageEvent('message', {
          source: disabledFakeWin as unknown as MessageEventSource,
          data: {
            type: 'virtualism:generate-image',
            requestId: 'req-disabled',
            prompt: 'A quiet lighthouse',
          },
        }),
      );

      expect(disabledPosted).toContainEqual({
        type: 'virtualism:image-generated',
        requestId: 'req-disabled',
        ok: false,
        error: 'IMAGE_GEN_NOT_ENABLED',
      });
      disabledView.unmount();

      // 2. When onGenerateImage succeeds -> hydrates CAS URI into data: URL and replies ok: true
      const generatedUri = formatCasAssetUri(parseCasSha256(SHA_B));
      const fetchStub = vi.fn(async () => makeTextResponse('PNGDATA', 'image/png', 200));
      const onGenerateImage = vi.fn(async () => ({ uri: generatedUri }));

      const enabledView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <SandboxUiFrame
            surface={{ title: 'Stage', mode: 'stage', html: '<main>Stage</main>' }}
            publicWorldState={{}}
            turn={1}
            actors={{}}
            fetchImpl={fetchStub as unknown as typeof fetch}
            onLocalAction={vi.fn()}
            onSendPrompt={vi.fn()}
            onGenerateImage={onGenerateImage}
          />
        </LocalizationProvider>,
      );

      const enabledIframe = enabledView.container.querySelector('iframe');
      const enabledPosted: unknown[] = [];
      const enabledFakeWin = {
        postMessage: (msg: unknown) => enabledPosted.push(msg),
      };
      if (enabledIframe !== null) {
        Object.defineProperty(enabledIframe, 'contentWindow', {
          configurable: true,
          value: enabledFakeWin,
        });
      }

      window.dispatchEvent(
        new MessageEvent('message', {
          source: enabledFakeWin as unknown as MessageEventSource,
          data: {
            type: 'virtualism:generate-image',
            requestId: 'req-ok',
            prompt: 'Moonlit tower',
            aspectRatio: '16:9',
          },
        }),
      );

      await waitFor(() => {
        expect(enabledPosted).toContainEqual({
          type: 'virtualism:image-generated',
          requestId: 'req-ok',
          ok: true,
          uri: generatedUri,
          resolvedUrl: 'data:image/png;base64,UE5HREFUQQ==',
        });
      });

      expect(onGenerateImage).toHaveBeenCalledWith({
        prompt: 'Moonlit tower',
        aspectRatio: '16:9',
      });
      enabledView.unmount();

      // 3. When onGenerateImage rejects -> replies ok: false with error message
      const failingView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <SandboxUiFrame
            surface={{ title: 'Stage', mode: 'stage', html: '<main>Stage</main>' }}
            publicWorldState={{}}
            turn={1}
            actors={{}}
            onLocalAction={vi.fn()}
            onSendPrompt={vi.fn()}
            onGenerateImage={async () => {
              throw new Error('NO_IMAGE_ROUTE_READY');
            }}
          />
        </LocalizationProvider>,
      );

      const failingIframe = failingView.container.querySelector('iframe');
      const failingPosted: unknown[] = [];
      const failingFakeWin = {
        postMessage: (msg: unknown) => failingPosted.push(msg),
      };
      if (failingIframe !== null) {
        Object.defineProperty(failingIframe, 'contentWindow', {
          configurable: true,
          value: failingFakeWin,
        });
      }

      window.dispatchEvent(
        new MessageEvent('message', {
          source: failingFakeWin as unknown as MessageEventSource,
          data: {
            type: 'virtualism:generate-image',
            requestId: 'req-fail',
            prompt: 'Stormy sea',
          },
        }),
      );

      await waitFor(() => {
        expect(failingPosted).toContainEqual({
          type: 'virtualism:image-generated',
          requestId: 'req-fail',
          ok: false,
          error: 'NO_IMAGE_ROUTE_READY',
        });
      });
    } finally {
      disposeSlices();
      i18nCtrl.dispose();
    }
  });

  it('embeds window.Virtualism.regenerateImage (without IMAGE_GEN_TIMEOUT timers), propagates snap.generatedImages, and bridges virtualism:regenerate-image with hydrated data URIs', async () => {
    const srcDoc = composeSandboxSrcDoc('<main>Stage</main>');
    expect(srcDoc).toContain('generateImage:function(input)');
    expect(srcDoc).toContain('regenerateImage:function(input)');
    expect(srcDoc).toContain("data.type==='virtualism:image-generated'");
    expect(srcDoc).toContain("data.type==='virtualism:image-regenerated'");
    expect(srcDoc).not.toContain('IMAGE_GEN_TIMEOUT');
    expect(srcDoc).not.toContain(',120000);');
    expect(srcDoc).not.toContain(',300000);');
    // Only passive resolveAsset retains a 10s fallback timer; generateImage & regenerateImage wait on deterministic parent replies
    expect(srcDoc.match(/setTimeout\(/g)?.length).toBe(1);
    expect(srcDoc).toContain(',10000);');

    const rootUri = formatCasAssetUri(parseCasSha256(SHA_A));
    const nextUri = formatCasAssetUri(parseCasSha256(SHA_B));

    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:regenerate-image',
        requestId: 'regen-1',
        targetUri: rootUri,
        turn: 2,
        prompt: 'Stormy lantern pier',
        negativePrompt: 'blurry',
        aspectRatio: '16:9',
        label: 'Harbor CG',
        actors: ['  elena  ', 'marcus'],
        referenceAssets: [parseAssetUri('vt-asset://project/harbor/assets/ref.png')],
      }),
    ).toEqual({
      type: 'virtualism:regenerate-image',
      requestId: 'regen-1',
      targetUri: rootUri,
      turn: 2,
      prompt: 'Stormy lantern pier',
      negativePrompt: 'blurry',
      aspectRatio: '16:9',
      label: 'Harbor CG',
      actors: ['elena', 'marcus'],
      referenceAssets: [parseAssetUri('vt-asset://project/harbor/assets/ref.png')],
    });
    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:regenerate-image',
        requestId: 'regen-clear-refs',
        targetUri: rootUri,
        prompt: 'Empty pier',
        actors: [],
        referenceAssets: [],
      }),
    ).toEqual({
      type: 'virtualism:regenerate-image',
      requestId: 'regen-clear-refs',
      targetUri: rootUri,
      prompt: 'Empty pier',
      actors: [],
      referenceAssets: [],
    });
    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:regenerate-image',
        requestId: 'regen-bad-uri',
        targetUri: 'https://example.com/nope.png',
        prompt: 'Stormy pier',
      }),
    ).toBeUndefined();
    expect(
      parseSandboxInboundMessage({
        type: 'virtualism:regenerate-image',
        requestId: 'regen-empty',
        targetUri: rootUri,
        prompt: '   ',
      }),
    ).toBeUndefined();

    // Execute inline bridge script to verify snap.generatedImages & window.Virtualism.regenerateImage promise round-trip
    const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(srcDoc);
    const bridgeCode = scriptMatch?.[1] ?? '';
    const postedToParent: unknown[] = [];
    const messageListeners: Array<(event: { data: unknown }) => void> = [];
    const sandboxDoc = document.implementation.createHTMLDocument('regen-sandbox');
    const fakeWin: {
      Virtualism?: {
        onState: (cb: (s: Record<string, unknown>) => void) => () => void;
        assetUrl: (uri: string) => string;
        generateImage: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
        regenerateImage: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
      };
      addEventListener: (name: string, fn: (event: Record<string, unknown>) => void) => void;
      parent: { postMessage: (payload: unknown, targetOrigin: string) => void };
    } = {
      addEventListener(name, fn) {
        if (name === 'message') {
          messageListeners.push(fn as (event: { data: unknown }) => void);
        }
      },
      parent: {
        postMessage(payload) {
          postedToParent.push(payload);
        },
      },
    };
    new Function('window', 'document', bridgeCode)(fakeWin, sandboxDoc);

    const receivedStates: Array<Record<string, unknown>> = [];
    fakeWin.Virtualism?.onState((state) => receivedStates.push(state));
    const sampleGeneratedImages = {
      [rootUri]: {
        rootUri,
        uri: rootUri,
        turn: 1,
        prompt: 'Calm harbor pier',
        aspectRatio: '16:9' as const,
        label: 'Harbor CG',
        regenCount: 0,
      },
    };
    for (const listener of messageListeners) {
      listener({
        data: {
          type: 'virtualism:state',
          publicWorldState: {},
          turn: 1,
          actors: {},
          turns: [],
          generatedImages: sampleGeneratedImages,
        },
      });
    }
    expect(receivedStates[0]?.['generatedImages']).toEqual(sampleGeneratedImages);

    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    try {
      const genPromise = fakeWin.Virtualism?.generateImage({
        prompt: 'Calm harbor pier',
        aspectRatio: '16:9',
      });
      expect(setTimeoutSpy).not.toHaveBeenCalled();
      expect(postedToParent).toHaveLength(1);
      const genReqMsg = postedToParent[0] as {
        type: string;
        requestId: string;
        prompt: string;
      };
      expect(genReqMsg.type).toBe('virtualism:generate-image');
      expect(genReqMsg.prompt).toBe('Calm harbor pier');
      for (const listener of messageListeners) {
        listener({
          data: {
            type: 'virtualism:image-generated',
            requestId: genReqMsg.requestId,
            ok: true,
            uri: rootUri,
            resolvedUrl: 'data:image/png;base64,R0VO',
          },
        });
      }
      expect(await genPromise).toEqual({
        uri: rootUri,
        resolvedUrl: 'data:image/png;base64,R0VO',
      });
      expect(fakeWin.Virtualism?.assetUrl(rootUri)).toBe('data:image/png;base64,R0VO');

      const refUri = parseAssetUri('vt-asset://project/harbor/assets/ref.png');
      const regenPromise = fakeWin.Virtualism?.regenerateImage({
        targetUri: rootUri,
        turn: 1,
        prompt: 'Stormy harbor pier',
        negativePrompt: 'blurry',
        aspectRatio: '4:3',
        actors: [' elena ', 'marcus'],
        referenceAssets: [refUri],
      });
      expect(setTimeoutSpy).not.toHaveBeenCalled();
      expect(postedToParent).toHaveLength(2);
      const reqMsg = postedToParent[1] as {
        type: string;
        requestId: string;
        targetUri: string;
        prompt: string;
        actors?: string[];
        referenceAssets?: string[];
      };
      expect(reqMsg.type).toBe('virtualism:regenerate-image');
      expect(reqMsg.targetUri).toBe(rootUri);
      expect(reqMsg.prompt).toBe('Stormy harbor pier');
      expect(reqMsg.actors).toEqual(['elena', 'marcus']);
      expect(reqMsg.referenceAssets).toEqual([refUri]);

      for (const listener of messageListeners) {
        listener({
          data: {
            type: 'virtualism:image-regenerated',
            requestId: reqMsg.requestId,
            ok: true,
            rootUri,
            previousUri: rootUri,
            uri: nextUri,
            resolvedUrl: 'data:image/png;base64,UkVHRU4=',
            prompt: 'Stormy harbor pier',
            negativePrompt: 'blurry',
            aspectRatio: '4:3',
            actors: ['elena', 'marcus'],
            referenceAssets: [refUri],
          },
        });
      }
      expect(await regenPromise).toEqual({
        rootUri,
        previousUri: rootUri,
        uri: nextUri,
        resolvedUrl: 'data:image/png;base64,UkVHRU4=',
        prompt: 'Stormy harbor pier',
        negativePrompt: 'blurry',
        aspectRatio: '4:3',
        actors: ['elena', 'marcus'],
        referenceAssets: [refUri],
      });
      expect(fakeWin.Virtualism?.assetUrl(nextUri)).toBe('data:image/png;base64,UkVHRU4=');

      // Explicit empty actors/referenceAssets arrays are preserved on postMessage so callers can clear inherited refs
      const clearPromise = fakeWin.Virtualism?.regenerateImage({
        targetUri: nextUri,
        prompt: 'Empty pier',
        actors: [],
        referenceAssets: [],
      });
      const clearMsg = postedToParent[2] as {
        requestId: string;
        actors?: string[];
        referenceAssets?: string[];
      };
      expect(clearMsg.actors).toEqual([]);
      expect(clearMsg.referenceAssets).toEqual([]);
      for (const listener of messageListeners) {
        listener({
          data: {
            type: 'virtualism:image-regenerated',
            requestId: clearMsg.requestId,
            ok: true,
            rootUri,
            previousUri: nextUri,
            uri: nextUri,
            resolvedUrl: 'data:image/png;base64,UkVHRU4=',
            prompt: 'Empty pier',
          },
        });
      }
      await clearPromise;
    } finally {
      setTimeoutSpy.mockRestore();
    }

    // Host SandboxUiFrame round-trip: generatedImages forwarded + virtualism:regenerate-image hydrated & replied
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeSlices = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });
    try {
      const hostRefUri = parseAssetUri('vt-asset://project/harbor/assets/ref.png');
      const fetchStub = vi.fn(async () => makeTextResponse('REGENBYTES', 'image/png', 200));
      const onRegenerateImage = vi.fn(async () => ({
        rootUri,
        uri: nextUri,
        turn: 1,
        prompt: 'Stormy harbor pier',
        negativePrompt: 'blurry',
        aspectRatio: '4:3' as const,
        label: 'Harbor CG',
        actors: ['elena'],
        referenceAssets: [hostRefUri],
        regenCount: 1,
      }));

      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <SandboxUiFrame
            surface={{ title: 'Stage', mode: 'stage', html: '<main>Stage</main>' }}
            publicWorldState={{}}
            turn={1}
            actors={{}}
            generatedImages={sampleGeneratedImages}
            fetchImpl={fetchStub as unknown as typeof fetch}
            onLocalAction={vi.fn()}
            onSendPrompt={vi.fn()}
            onRegenerateImage={onRegenerateImage}
          />
        </LocalizationProvider>,
      );

      const iframe = view.container.querySelector('iframe');
      const posted: unknown[] = [];
      const fakeIframeWin = { postMessage: (msg: unknown) => posted.push(msg) };
      if (iframe !== null) {
        Object.defineProperty(iframe, 'contentWindow', {
          configurable: true,
          value: fakeIframeWin,
        });
        fireEvent.load(iframe);
      }
      expect(posted).toContainEqual(
        expect.objectContaining({
          type: 'virtualism:state',
          generatedImages: sampleGeneratedImages,
        }),
      );

      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWin as unknown as MessageEventSource,
          data: {
            type: 'virtualism:regenerate-image',
            requestId: 'host-regen-1',
            targetUri: rootUri,
            turn: 1,
            prompt: 'Stormy harbor pier',
            negativePrompt: 'blurry',
            aspectRatio: '4:3',
            actors: ['elena'],
            referenceAssets: [hostRefUri],
          },
        }),
      );

      await waitFor(() => {
        expect(onRegenerateImage).toHaveBeenCalledWith({
          targetUri: rootUri,
          turn: 1,
          prompt: 'Stormy harbor pier',
          negativePrompt: 'blurry',
          aspectRatio: '4:3',
          actors: ['elena'],
          referenceAssets: [hostRefUri],
        });
        expect(posted).toContainEqual({
          type: 'virtualism:image-regenerated',
          requestId: 'host-regen-1',
          ok: true,
          rootUri,
          previousUri: rootUri,
          uri: nextUri,
          resolvedUrl: `data:image/png;base64,${btoa('REGENBYTES')}`,
          prompt: 'Stormy harbor pier',
          negativePrompt: 'blurry',
          aspectRatio: '4:3',
          label: 'Harbor CG',
          actors: ['elena'],
          referenceAssets: [hostRefUri],
        });
      });
      view.unmount();

      // When onRegenerateImage rejects -> replies ok: false with error message
      const errView = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <SandboxUiFrame
            surface={{ title: 'Stage', mode: 'stage', html: '<main>Stage</main>' }}
            publicWorldState={{}}
            turn={1}
            actors={{}}
            onLocalAction={vi.fn()}
            onSendPrompt={vi.fn()}
            onRegenerateImage={async () => {
              throw new Error('IMAGE_GEN_UNAVAILABLE');
            }}
          />
        </LocalizationProvider>,
      );
      const errIframe = errView.container.querySelector('iframe');
      const errPosted: unknown[] = [];
      const errFakeWin = { postMessage: (msg: unknown) => errPosted.push(msg) };
      if (errIframe !== null) {
        Object.defineProperty(errIframe, 'contentWindow', {
          configurable: true,
          value: errFakeWin,
        });
      }
      window.dispatchEvent(
        new MessageEvent('message', {
          source: errFakeWin as unknown as MessageEventSource,
          data: {
            type: 'virtualism:regenerate-image',
            requestId: 'host-regen-fail',
            targetUri: rootUri,
            prompt: 'Stormy harbor pier',
          },
        }),
      );
      await waitFor(() => {
        expect(errPosted).toContainEqual({
          type: 'virtualism:image-regenerated',
          requestId: 'host-regen-fail',
          ok: false,
          error: 'IMAGE_GEN_UNAVAILABLE',
        });
      });
      errView.unmount();
    } finally {
      disposeSlices();
      i18nCtrl.dispose();
    }
  });

  it('encodes fetched binary assets asynchronously into exact data:<mime>;base64 URIs', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
    const mockFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'IMAGE/PNG; q=1' } }),
    );
    const pending = fetchAssetAsDataUri(`cas://sha256/${SHA_B}`, { fetchImpl: mockFetch });
    expect(pending).toBeInstanceOf(Promise);
    const expectedBase64 = btoa(String.fromCharCode(...pngBytes));
    expect(await pending).toBe(`data:image/png;base64,${expectedBase64}`);

    const emptyFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(new Uint8Array(0), { status: 200, headers: { 'Content-Type': 'image/gif' } }),
    );
    expect(await fetchAssetAsDataUri(SHA_A, { fetchImpl: emptyFetch })).toBe(
      'data:image/gif;base64,',
    );
  });

  it('shows a non-blocking loading overlay over the mounted iframe until the srcDoc document loads', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeSlices = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });

    const renderFrame = (html: string) => (
      <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
        <SandboxUiFrame
          surface={{ mode: 'stage', html }}
          publicWorldState={{}}
          turn={0}
          actors={{}}
          onLocalAction={vi.fn()}
          onSendPrompt={vi.fn()}
        />
      </LocalizationProvider>
    );

    try {
      const { container, rerender } = render(renderFrame('<main>Heavy Stage</main>'));
      const iframe = container.querySelector('iframe');
      expect(iframe).not.toBeNull();
      const overlay = container.querySelector('[data-sandbox-loading-overlay="true"]');
      expect(overlay).not.toBeNull();
      expect(overlay?.className).toContain('pointer-events-none');
      expect(overlay?.getAttribute('aria-live')).toBe('polite');
      expect(overlay?.textContent).toContain('正在加载交互界面');

      if (iframe !== null) {
        fireEvent.load(iframe);
      }
      expect(container.querySelector('[data-sandbox-loading-overlay="true"]')).toBeNull();

      // A new srcDoc revision reloads the document, so the overlay returns until it loads again.
      rerender(renderFrame('<main>Heavy Stage v2</main>'));
      expect(container.querySelector('iframe')).toBe(iframe);
      expect(container.querySelector('[data-sandbox-loading-overlay="true"]')).not.toBeNull();
      if (iframe !== null) {
        fireEvent.load(iframe);
      }
      expect(container.querySelector('[data-sandbox-loading-overlay="true"]')).toBeNull();
    } finally {
      disposeSlices();
      i18nCtrl.dispose();
    }
  });
});
