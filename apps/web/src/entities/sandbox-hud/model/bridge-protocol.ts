import { type JsonObject, jsonObjectSchema, type NarrativeSegment } from '@virtualism/shared';
import { z } from 'zod';
import type { NarrativeTurnStatus } from '../../../shared/story-ui.ts';
import { OBSIDIAN_THEME_ID, THEME_SEMANTIC_TOKEN_CSS_VARS } from '../../../shared/theme.ts';
import type { SandboxActorView } from './cas-hydration.ts';

export const SANDBOX_HUD_SURFACE_ID = 'sandbox-ui' as const;
export const DEFAULT_SANDBOX_UI_HEIGHT_PX = 280;
export const MIN_SANDBOX_UI_HEIGHT_PX = 120;
export const MAX_SANDBOX_UI_HEIGHT_PX = 720;

const CSS_CUSTOM_PROP_NAME_PATTERN = /^--[a-zA-Z0-9_-]+$/;
const SAFE_CSS_VALUE_PATTERN = /^[^;{}<>\r\n]+$/;

export interface SandboxNarrativeTurnView {
  readonly turn: number;
  readonly status: NarrativeTurnStatus;
  readonly openingTitle?: string;
  readonly userText?: string;
  readonly segments: readonly NarrativeSegment[];
  readonly errorMessage?: string;
}

export interface SandboxThemeSnapshot {
  readonly themeId: string;
  readonly scheme: 'light' | 'dark';
  readonly tokens: Readonly<Record<string, string>>;
}

export interface SandboxStateHostMessage {
  readonly type: 'virtualism:state';
  readonly publicWorldState: JsonObject;
  readonly turn: number;
  readonly actors: Readonly<Record<string, SandboxActorView>>;
  readonly turns?: readonly SandboxNarrativeTurnView[];
  readonly isStreaming?: boolean;
  readonly worldTitle?: string;
  readonly theme?: SandboxThemeSnapshot;
}

export interface SandboxResolvedCasHostMessage {
  readonly type: 'virtualism:cas-resolved';
  readonly requestId: string;
  readonly uri: string;
  readonly resolvedUrl: string | null;
}

export type SandboxHostMessage = SandboxStateHostMessage | SandboxResolvedCasHostMessage;

export type SandboxInboundMessage =
  | {
      readonly type: 'virtualism:local-action';
      readonly actionId: string;
      readonly stateMerge?: JsonObject;
      readonly summaryForNextTurn: string;
    }
  | {
      readonly type: 'virtualism:prompt';
      readonly prompt: string;
    }
  | {
      readonly type: 'virtualism:cancel-turn';
    }
  | {
      readonly type: 'virtualism:regenerate-turn';
      readonly turn: number;
    }
  | {
      readonly type: 'virtualism:resolve-cas';
      readonly requestId: string;
      readonly uri: string;
    }
  | {
      readonly type: 'virtualism:escape';
    };

const localActionInboundSchema = z
  .object({
    type: z.literal('virtualism:local-action'),
    actionId: z.string().trim().min(1).max(128),
    stateMerge: jsonObjectSchema.optional(),
    summaryForNextTurn: z.string().trim().min(1).max(2000),
  })
  .transform(
    (raw): Extract<SandboxInboundMessage, { readonly type: 'virtualism:local-action' }> => ({
      type: raw.type,
      actionId: raw.actionId,
      ...(raw.stateMerge !== undefined ? { stateMerge: raw.stateMerge } : {}),
      summaryForNextTurn: raw.summaryForNextTurn,
    }),
  );

const promptInboundSchema = z
  .object({
    type: z.literal('virtualism:prompt'),
    prompt: z.string().trim().min(1).max(8000),
  })
  .transform(
    (raw): Extract<SandboxInboundMessage, { readonly type: 'virtualism:prompt' }> => ({
      type: raw.type,
      prompt: raw.prompt,
    }),
  );

const cancelTurnInboundSchema = z
  .object({
    type: z.literal('virtualism:cancel-turn'),
  })
  .transform(
    (raw): Extract<SandboxInboundMessage, { readonly type: 'virtualism:cancel-turn' }> => ({
      type: raw.type,
    }),
  );

const regenerateTurnInboundSchema = z
  .object({
    type: z.literal('virtualism:regenerate-turn'),
    turn: z.number().int().min(1),
  })
  .transform(
    (raw): Extract<SandboxInboundMessage, { readonly type: 'virtualism:regenerate-turn' }> => ({
      type: raw.type,
      turn: raw.turn,
    }),
  );

const resolveCasInboundSchema = z
  .object({
    type: z.literal('virtualism:resolve-cas'),
    requestId: z.string().trim().min(1).max(128),
    uri: z.string().trim().min(1).max(256),
  })
  .transform(
    (raw): Extract<SandboxInboundMessage, { readonly type: 'virtualism:resolve-cas' }> => ({
      type: raw.type,
      requestId: raw.requestId,
      uri: raw.uri,
    }),
  );

const escapeInboundSchema = z
  .object({
    type: z.literal('virtualism:escape'),
  })
  .transform(
    (raw): Extract<SandboxInboundMessage, { readonly type: 'virtualism:escape' }> => ({
      type: raw.type,
    }),
  );

export const sandboxInboundMessageSchema: z.ZodType<SandboxInboundMessage> = z.discriminatedUnion(
  'type',
  [
    localActionInboundSchema,
    promptInboundSchema,
    cancelTurnInboundSchema,
    regenerateTurnInboundSchema,
    resolveCasInboundSchema,
    escapeInboundSchema,
  ],
);

/**
 * Validates an untrusted `postMessage` payload received from an isolated Story UI iframe.
 * Returns `undefined` when the payload does not match the strict Tier-1 bridge contract.
 */
export function parseSandboxInboundMessage(raw: unknown): SandboxInboundMessage | undefined {
  const parsed = sandboxInboundMessageSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

export function clampSandboxHeightPx(heightPx?: number): number {
  if (heightPx === undefined || !Number.isFinite(heightPx)) {
    return DEFAULT_SANDBOX_UI_HEIGHT_PX;
  }
  return Math.max(
    MIN_SANDBOX_UI_HEIGHT_PX,
    Math.min(MAX_SANDBOX_UI_HEIGHT_PX, Math.trunc(heightPx)),
  );
}

const HOST_THEME_CSS_VARS: readonly string[] = [
  '--vt-radius-base',
  ...Object.values(THEME_SEMANTIC_TOKEN_CSS_VARS),
];

/**
 * Reads the active host theme preset, resolved light/dark scheme, and computed `--vt-*` CSS
 * custom properties from `document.documentElement` so they can be mirrored into isolated iframes.
 */
export function readHostThemeSnapshot(doc?: Document): SandboxThemeSnapshot | undefined {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  const root = targetDoc?.documentElement;
  if (root === undefined || root === null) {
    return undefined;
  }

  const themeId = root.getAttribute('data-vt-theme')?.trim() || OBSIDIAN_THEME_ID;
  const scheme: 'light' | 'dark' =
    root.getAttribute('data-vt-scheme') === 'light' ? 'light' : 'dark';
  const computed =
    typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
      ? window.getComputedStyle(root)
      : undefined;

  const tokens: Record<string, string> = {};
  for (const cssVar of HOST_THEME_CSS_VARS) {
    const computedValue = computed?.getPropertyValue(cssVar).trim() ?? '';
    const inlineValue = root.style.getPropertyValue(cssVar).trim();
    const resolvedValue = computedValue.length > 0 ? computedValue : inlineValue;
    if (resolvedValue.length > 0) {
      tokens[cssVar] = resolvedValue;
    }
  }

  return {
    themeId,
    scheme,
    tokens,
  };
}

export function areSandboxThemeSnapshotsEqual(
  left: SandboxThemeSnapshot | undefined,
  right: SandboxThemeSnapshot | undefined,
): boolean {
  if (left === right) {
    return true;
  }
  if (left === undefined || right === undefined) {
    return false;
  }
  if (left.themeId !== right.themeId || left.scheme !== right.scheme) {
    return false;
  }
  const leftKeys = Object.keys(left.tokens);
  const rightKeys = Object.keys(right.tokens);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (const key of leftKeys) {
    if (left.tokens[key] !== right.tokens[key]) {
      return false;
    }
  }
  return true;
}

export interface ComposeSandboxSrcDocOptions {
  readonly theme?: SandboxThemeSnapshot;
}

function escapeInlineJson(value: string): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
}

function buildHostThemePreamble(theme: Readonly<SandboxThemeSnapshot>): string {
  const scheme: 'light' | 'dark' = theme.scheme === 'light' ? 'light' : 'dark';
  const declarations: string[] = [`color-scheme:${scheme}`];

  for (const [propName, rawValue] of Object.entries(theme.tokens)) {
    const trimmedValue = rawValue.trim();
    if (
      CSS_CUSTOM_PROP_NAME_PATTERN.test(propName) &&
      trimmedValue.length > 0 &&
      SAFE_CSS_VALUE_PATTERN.test(trimmedValue)
    ) {
      declarations.push(`${propName}:${trimmedValue}`);
    }
  }

  const safeThemeId = escapeInlineJson(theme.themeId);
  const safeScheme = escapeInlineJson(scheme);
  return `<style id="vt-host-theme-vars">:root{${declarations.join(';')};}</style><script>(function(){var r=document.documentElement;if(!r){return;}r.dataset.vtScheme=${safeScheme};var tid=${safeThemeId};if(tid){r.dataset.vtTheme=tid;}})();</script>`;
}

const VIRTUALISM_BRIDGE_INLINE_SCRIPT = `<script>(function(){if(window.Virtualism){return;}var listeners=[];var latestState=null;var casCache=new Map();var pendingCas=new Map();var casSeq=0;function notify(payload){for(var i=0;i<listeners.length;i+=1){try{listeners[i](payload);}catch(_err){}}}function applyTheme(theme){if(!theme||typeof theme!=='object'){return;}var root=document.documentElement;if(!root){return;}if(theme.scheme==='light'||theme.scheme==='dark'){root.dataset.vtScheme=theme.scheme;root.style.colorScheme=theme.scheme;}if(typeof theme.themeId==='string'&&theme.themeId.length>0){root.dataset.vtTheme=theme.themeId;}if(theme.tokens&&typeof theme.tokens==='object'){var keys=Object.keys(theme.tokens);for(var i=0;i<keys.length;i+=1){var k=keys[i];var v=theme.tokens[k];if(k&&k.indexOf('--')===0&&typeof v==='string'){root.style.setProperty(k,v);}}}}window.addEventListener('keydown',function(ev){if(ev&&ev.key==='Escape'&&!ev.defaultPrevented){window.parent.postMessage({type:'virtualism:escape'},'*');}});window.addEventListener('message',function(event){var data=event&&event.data;if(!data||typeof data!=='object'){return;}if(data.type==='virtualism:state'){if(data.theme&&typeof data.theme==='object'){applyTheme(data.theme);}latestState={publicWorldState:data.publicWorldState||{},turn:typeof data.turn==='number'?data.turn:0,actors:data.actors||{},turns:Array.isArray(data.turns)?data.turns:[],isStreaming:Boolean(data.isStreaming),worldTitle:typeof data.worldTitle==='string'?data.worldTitle:'',theme:data.theme&&typeof data.theme==='object'?data.theme:null};notify(latestState);return;}if(data.type==='virtualism:cas-resolved'){var reqId=typeof data.requestId==='string'?data.requestId:'';var pending=pendingCas.get(reqId);if(!pending){return;}pendingCas.delete(reqId);clearTimeout(pending.timer);var resolvedUrl=typeof data.resolvedUrl==='string'?data.resolvedUrl:'';if(resolvedUrl.length>0){casCache.set(pending.uri,resolvedUrl);}pending.resolve(resolvedUrl);}});window.Virtualism=Object.freeze({onState:function(cb){if(typeof cb!=='function'){return function(){};}listeners.push(cb);if(latestState!==null){try{cb(latestState);}catch(_err){}}return function(){var idx=listeners.indexOf(cb);if(idx!==-1){listeners.splice(idx,1);}};},commitLocalAction:function(input){if(!input||typeof input!=='object'){return;}var payload={type:'virtualism:local-action',actionId:String(input.actionId||''),summaryForNextTurn:String(input.summaryForNextTurn||'')};if(input.stateMerge&&typeof input.stateMerge==='object'&&!Array.isArray(input.stateMerge)){payload.stateMerge=input.stateMerge;}window.parent.postMessage(payload,'*');},sendPrompt:function(promptText){if(typeof promptText!=='string'||promptText.trim().length===0){return;}window.parent.postMessage({type:'virtualism:prompt',prompt:promptText},'*');},cancelTurn:function(){window.parent.postMessage({type:'virtualism:cancel-turn'},'*');},regenerateTurn:function(turnNum){var n=Math.trunc(Number(turnNum));if(!Number.isFinite(n)||n<1){return;}window.parent.postMessage({type:'virtualism:regenerate-turn',turn:n},'*');},resolveAsset:function(uri){if(typeof uri!=='string'||uri.indexOf('cas://sha256/')!==0){return Promise.resolve(uri);}if(casCache.has(uri)){return Promise.resolve(casCache.get(uri));}casSeq+=1;var requestId='cas-'+casSeq+'-'+Date.now();return new Promise(function(resolve){var timer=setTimeout(function(){if(pendingCas.has(requestId)){pendingCas.delete(requestId);resolve('');}},10000);pendingCas.set(requestId,{uri:uri,resolve:resolve,timer:timer});window.parent.postMessage({type:'virtualism:resolve-cas',requestId:requestId,uri:uri},'*');});}});})();</script>`;

/**
 * Composes an isolated `srcDoc` HTML document by prepending host `--vt-*` theme CSS variables
 * (when provided) and the lightweight `window.Virtualism` postMessage bridge before any
 * author-supplied HTML/JS executes.
 */
export function composeSandboxSrcDoc(
  html: string,
  options?: Readonly<ComposeSandboxSrcDocOptions>,
): string {
  const trimmed = html.trim();
  const themePreamble = options?.theme !== undefined ? buildHostThemePreamble(options.theme) : '';
  const injectedHeadContent = `${themePreamble}${VIRTUALISM_BRIDGE_INLINE_SCRIPT}`;

  const headOpenMatch = /<head(?:\s[^>]*)?>/i.exec(trimmed);
  if (headOpenMatch !== null) {
    const insertPos = headOpenMatch.index + headOpenMatch[0].length;
    return `${trimmed.slice(0, insertPos)}${injectedHeadContent}${trimmed.slice(insertPos)}`;
  }

  const htmlOpenMatch = /<html(?:\s[^>]*)?>/i.exec(trimmed);
  if (htmlOpenMatch !== null) {
    const insertPos = htmlOpenMatch.index + htmlOpenMatch[0].length;
    return `${trimmed.slice(0, insertPos)}<head>${injectedHeadContent}</head>${trimmed.slice(insertPos)}`;
  }

  const htmlAttr =
    options?.theme !== undefined
      ? ` data-vt-scheme="${options.theme.scheme === 'light' ? 'light' : 'dark'}"`
      : '';

  return `<!doctype html><html${htmlAttr}><head><meta charset="utf-8" />${injectedHeadContent}</head><body>${trimmed}</body></html>`;
}
