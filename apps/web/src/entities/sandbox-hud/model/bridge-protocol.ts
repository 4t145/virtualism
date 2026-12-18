import {
  type AssetUri,
  assetUriSchema,
  type CasAssetUri,
  casAssetUriSchema,
  type ImageAspectRatio,
  imageAspectRatioSchema,
  type JsonObject,
  jsonObjectSchema,
  MAX_IMAGE_GEN_ACTOR_QUERY_LENGTH,
  MAX_IMAGE_GEN_ACTORS,
  MAX_IMAGE_GEN_NEGATIVE_PROMPT_LENGTH,
  MAX_IMAGE_GEN_PROMPT_LENGTH,
  MAX_IMAGE_GEN_REFERENCE_ASSETS,
  type NarrativeSegment,
} from '@virtualism/shared';
import { z } from 'zod';
import type {
  NarrativeTurnStatus,
  NarrativeTurnStopReason,
  NarrativeTurnTruncationNotice,
  RegenerateStoryImageInput,
  StoryGeneratedImageEntry,
} from '../../../shared/story-ui.ts';
import { DEFAULT_THEME_ID, THEME_SEMANTIC_TOKEN_CSS_VARS } from '../../../shared/theme.ts';
import type { SandboxActorView } from './cas-hydration.ts';

export const SANDBOX_HUD_SURFACE_ID = 'sandbox-ui' as const;
export const DEFAULT_SANDBOX_UI_HEIGHT_PX = 280;
export const MIN_SANDBOX_UI_HEIGHT_PX = 120;
export const MAX_SANDBOX_UI_HEIGHT_PX = 720;

const CSS_CUSTOM_PROP_NAME_PATTERN = /^--[a-zA-Z0-9_-]+$/;
const SAFE_CSS_VALUE_PATTERN = /^[^;{}<>\r\n]+$/;
const HTML_OPEN_TAG_PATTERN = /<html(?:\s[^>]*)?>/i;
const HOST_THEME_SYNC_ATTR_PATTERN = /\sdata-vt-theme-sync\s*=\s*(?:"host"|'host')/i;

export interface SandboxNarrativeTurnView {
  readonly turn: number;
  readonly status: NarrativeTurnStatus;
  readonly stopReason?: NarrativeTurnStopReason;
  readonly truncationNotice?: NarrativeTurnTruncationNotice;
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
  readonly generatedImages?: Readonly<Record<string, StoryGeneratedImageEntry>>;
  readonly isStreaming?: boolean;
  readonly worldTitle?: string;
  readonly theme?: SandboxThemeSnapshot;
  readonly assetAliases?: Readonly<Record<string, string>>;
}

export interface SandboxResolvedCasHostMessage {
  readonly type: 'virtualism:cas-resolved';
  readonly requestId: string;
  readonly uri: string;
  readonly resolvedUrl: string | null;
}

export interface SandboxImageGeneratedHostMessage {
  readonly type: 'virtualism:image-generated';
  readonly requestId: string;
  readonly ok: boolean;
  readonly uri?: string;
  readonly resolvedUrl?: string;
  readonly error?: string;
}

export interface SandboxImageRegeneratedHostMessage {
  readonly type: 'virtualism:image-regenerated';
  readonly requestId: string;
  readonly ok: boolean;
  readonly rootUri?: string;
  readonly previousUri?: string;
  readonly uri?: string;
  readonly resolvedUrl?: string;
  readonly prompt?: string;
  readonly negativePrompt?: string;
  readonly aspectRatio?: ImageAspectRatio;
  readonly label?: string;
  readonly actors?: readonly string[];
  readonly referenceAssets?: readonly AssetUri[];
  readonly error?: string;
}

export interface SandboxGenerateImageInput {
  readonly prompt: string;
  readonly negativePrompt?: string;
  readonly aspectRatio?: ImageAspectRatio;
  readonly referenceAssets?: readonly AssetUri[];
  readonly label?: string;
}

export type SandboxRegenerateImageInput = RegenerateStoryImageInput;

export type SandboxHostMessage =
  | SandboxStateHostMessage
  | SandboxResolvedCasHostMessage
  | SandboxImageGeneratedHostMessage
  | SandboxImageRegeneratedHostMessage;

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
      readonly type: 'virtualism:generate-image';
      readonly requestId: string;
      readonly prompt: string;
      readonly negativePrompt?: string;
      readonly aspectRatio?: ImageAspectRatio;
      readonly referenceAssets?: readonly AssetUri[];
      readonly label?: string;
    }
  | {
      readonly type: 'virtualism:regenerate-image';
      readonly requestId: string;
      readonly targetUri: CasAssetUri;
      readonly turn?: number;
      readonly prompt: string;
      readonly negativePrompt?: string;
      readonly aspectRatio?: ImageAspectRatio;
      readonly label?: string;
      readonly actors?: readonly string[];
      readonly referenceAssets?: readonly AssetUri[];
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

const generateImageInboundSchema = z
  .object({
    type: z.literal('virtualism:generate-image'),
    requestId: z.string().trim().min(1).max(128),
    prompt: z.string().trim().min(1).max(MAX_IMAGE_GEN_PROMPT_LENGTH),
    negativePrompt: z.string().trim().max(MAX_IMAGE_GEN_NEGATIVE_PROMPT_LENGTH).optional(),
    aspectRatio: imageAspectRatioSchema.optional(),
    referenceAssets: z.array(assetUriSchema).max(MAX_IMAGE_GEN_REFERENCE_ASSETS).optional(),
    label: z.string().trim().min(1).max(160).optional(),
  })
  .transform(
    (raw): Extract<SandboxInboundMessage, { readonly type: 'virtualism:generate-image' }> => {
      const negativePrompt =
        raw.negativePrompt !== undefined && raw.negativePrompt.length > 0
          ? raw.negativePrompt
          : undefined;
      return {
        type: raw.type,
        requestId: raw.requestId,
        prompt: raw.prompt,
        ...(negativePrompt !== undefined ? { negativePrompt } : {}),
        ...(raw.aspectRatio !== undefined ? { aspectRatio: raw.aspectRatio } : {}),
        ...(raw.referenceAssets !== undefined ? { referenceAssets: raw.referenceAssets } : {}),
        ...(raw.label !== undefined ? { label: raw.label } : {}),
      };
    },
  );

const regenerateImageInboundSchema = z
  .object({
    type: z.literal('virtualism:regenerate-image'),
    requestId: z.string().trim().min(1).max(128),
    targetUri: casAssetUriSchema,
    turn: z.number().int().min(0).optional(),
    prompt: z.string().trim().min(1).max(MAX_IMAGE_GEN_PROMPT_LENGTH),
    negativePrompt: z.string().trim().max(MAX_IMAGE_GEN_NEGATIVE_PROMPT_LENGTH).optional(),
    aspectRatio: imageAspectRatioSchema.optional(),
    label: z.string().trim().min(1).max(240).optional(),
    actors: z
      .array(z.string().trim().min(1).max(MAX_IMAGE_GEN_ACTOR_QUERY_LENGTH))
      .max(MAX_IMAGE_GEN_ACTORS)
      .optional(),
    referenceAssets: z.array(assetUriSchema).max(MAX_IMAGE_GEN_REFERENCE_ASSETS).optional(),
  })
  .transform(
    (raw): Extract<SandboxInboundMessage, { readonly type: 'virtualism:regenerate-image' }> => {
      const negativePrompt =
        raw.negativePrompt !== undefined && raw.negativePrompt.length > 0
          ? raw.negativePrompt
          : undefined;
      return {
        type: raw.type,
        requestId: raw.requestId,
        targetUri: raw.targetUri,
        ...(raw.turn !== undefined ? { turn: raw.turn } : {}),
        prompt: raw.prompt,
        ...(negativePrompt !== undefined ? { negativePrompt } : {}),
        ...(raw.aspectRatio !== undefined ? { aspectRatio: raw.aspectRatio } : {}),
        ...(raw.label !== undefined ? { label: raw.label } : {}),
        ...(raw.actors !== undefined ? { actors: raw.actors } : {}),
        ...(raw.referenceAssets !== undefined ? { referenceAssets: raw.referenceAssets } : {}),
      };
    },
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
    generateImageInboundSchema,
    regenerateImageInboundSchema,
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
 * custom properties from `document.documentElement` so they can be exposed to isolated iframes
 * as non-colliding `--vt-host-*` tokens (and optionally mirrored onto `--vt-*` when opted in).
 */
export function readHostThemeSnapshot(doc?: Document): SandboxThemeSnapshot | undefined {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  const root = targetDoc?.documentElement;
  if (root === undefined || root === null) {
    return undefined;
  }

  const themeId = root.getAttribute('data-vt-theme')?.trim() || DEFAULT_THEME_ID;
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
  /** Pre-hydrated map of relative asset paths (`../assets/...`, `./assets/...`, `vt-asset://...`) -> `data:` URIs. */
  readonly assetAliases?: Readonly<Record<string, string>>;
  /** When true (or when `<html>` declares `data-vt-theme-sync="host"`), also mirrors `--vt-*` and `color-scheme` onto `:root`. Defaults to false so custom UIs stay style-isolated. */
  readonly inheritHostTheme?: boolean;
}

function escapeInlineJson(value: string): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
}

function htmlOptsIntoHostThemeSync(html: string): boolean {
  const htmlOpenMatch = HTML_OPEN_TAG_PATTERN.exec(html);
  return htmlOpenMatch !== null && HOST_THEME_SYNC_ATTR_PATTERN.test(htmlOpenMatch[0]);
}

function toHostPrefixedCssVar(propName: string): string {
  if (propName.startsWith('--vt-host-')) {
    return propName;
  }
  if (propName.startsWith('--vt-')) {
    return `--vt-host-${propName.slice('--vt-'.length)}`;
  }
  if (propName.startsWith('--')) {
    return `--vt-host-${propName.slice(2)}`;
  }
  return `--vt-host-${propName}`;
}

function buildHostThemePreamble(
  theme: Readonly<SandboxThemeSnapshot>,
  options: { readonly inheritHostTheme: boolean; readonly markThemeSyncAttr: boolean },
): string {
  const scheme: 'light' | 'dark' = theme.scheme === 'light' ? 'light' : 'dark';
  const declarations: string[] = options.inheritHostTheme ? [`color-scheme:${scheme}`] : [];

  for (const [propName, rawValue] of Object.entries(theme.tokens)) {
    const trimmedValue = rawValue.trim();
    if (
      CSS_CUSTOM_PROP_NAME_PATTERN.test(propName) &&
      trimmedValue.length > 0 &&
      SAFE_CSS_VALUE_PATTERN.test(trimmedValue)
    ) {
      const hostPropName = toHostPrefixedCssVar(propName);
      declarations.push(`${hostPropName}:${trimmedValue}`);
      if (options.inheritHostTheme && hostPropName !== propName) {
        declarations.push(`${propName}:${trimmedValue}`);
      }
    }
  }

  const safeThemeId = escapeInlineJson(theme.themeId);
  const safeScheme = escapeInlineJson(scheme);
  const styleBody = declarations.length > 0 ? `:root{${declarations.join(';')};}` : '';
  const scriptStatements: string[] = [];
  if (options.markThemeSyncAttr) {
    scriptStatements.push('r.dataset.vtThemeSync="host";');
  }
  scriptStatements.push(`r.dataset.vtHostScheme=${safeScheme};`);
  if (options.inheritHostTheme) {
    scriptStatements.push(`r.dataset.vtScheme=${safeScheme};`);
  }
  scriptStatements.push(`var tid=${safeThemeId};`);
  scriptStatements.push(
    options.inheritHostTheme
      ? 'if(tid){r.dataset.vtHostTheme=tid;r.dataset.vtTheme=tid;}'
      : 'if(tid){r.dataset.vtHostTheme=tid;}',
  );
  return `<style id="vt-host-theme-vars">${styleBody}</style><script>(function(){var r=document.documentElement;if(!r){return;}${scriptStatements.join('')}})();</script>`;
}

// Passive `resolveAsset` keeps a 10s fallback timer, whereas `generateImage` and `regenerateImage`
// omit wall-clock timers because parent `SandboxUiFrame` deterministically replies on every outcome
// and heavy local/Colab workflows can run arbitrarily long until completion or user cancellation.
const VIRTUALISM_BRIDGE_INLINE_SCRIPT = `<script>(function(){if(window.Virtualism){return;}var listeners=[];var latestState=null;var casCache=new Map();var pendingCas=new Map();var casSeq=0;var pendingImageGen=new Map();var imageGenSeq=0;var pendingImageRegen=new Map();var imageRegenSeq=0;if(window.__VT_INITIAL_ASSET_ALIASES__&&typeof window.__VT_INITIAL_ASSET_ALIASES__==='object'){var initKeys=Object.keys(window.__VT_INITIAL_ASSET_ALIASES__);for(var ai=0;ai<initKeys.length;ai+=1){var ak=initKeys[ai];var av=window.__VT_INITIAL_ASSET_ALIASES__[ak];if(typeof av==='string'&&av.length>0){casCache.set(ak,av);}}}function lookupAlias(raw){if(typeof raw!=='string'){return '';}var t=raw.trim();if(casCache.has(t)){return casCache.get(t);}if(t.indexOf('./')===0&&casCache.has(t.slice(2))){return casCache.get(t.slice(2));}if(t.indexOf('../')===0&&casCache.has(t.slice(3))){return casCache.get(t.slice(3));}if(t.indexOf('assets/')===0){if(casCache.has('./'+t)){return casCache.get('./'+t);}if(casCache.has('../'+t)){return casCache.get('../'+t);}}return '';}var propRe=/^--[a-zA-Z0-9_-]+$/;var valRe=/^[^;{}\\x3c\\x3e\\r\\n]+$/;function notify(payload){for(var i=0;i<listeners.length;i+=1){try{listeners[i](payload);}catch(_err){}}}function toHostVar(k){if(k.indexOf('--vt-host-')===0){return k;}if(k.indexOf('--vt-')===0){return '--vt-host-'+k.slice(5);}return '--vt-host-'+k.slice(2);}function applyTheme(theme){if(!theme||typeof theme!=='object'){return;}var root=document.documentElement;if(!root){return;}var syncAttr=(root.dataset&&typeof root.dataset.vtThemeSync==='string'?root.dataset.vtThemeSync:'')||(typeof root.getAttribute==='function'?String(root.getAttribute('data-vt-theme-sync')||''):'');var syncHost=syncAttr.toLowerCase()==='host';var scheme=theme.scheme==='light'||theme.scheme==='dark'?theme.scheme:'';var themeId=typeof theme.themeId==='string'&&theme.themeId.length>0?theme.themeId:'';if(root.dataset){if(scheme){root.dataset.vtHostScheme=scheme;if(syncHost){root.dataset.vtScheme=scheme;}}if(themeId){root.dataset.vtHostTheme=themeId;if(syncHost){root.dataset.vtTheme=themeId;}}}var decls=[];if(syncHost&&scheme){decls.push('color-scheme:'+scheme);}if(theme.tokens&&typeof theme.tokens==='object'){var keys=Object.keys(theme.tokens);for(var i=0;i<keys.length;i+=1){var k=keys[i];var rawV=theme.tokens[k];if(!k||typeof rawV!=='string'){continue;}var v=rawV.trim();if(!propRe.test(k)||v.length===0||!valRe.test(v)){continue;}var hk=toHostVar(k);decls.push(hk+':'+v);if(syncHost&&hk!==k){decls.push(k+':'+v);}}}var styleEl=typeof document.getElementById==='function'?document.getElementById('vt-host-theme-vars'):null;if(!styleEl&&typeof document.createElement==='function'){var container=document.head||root;if(container&&typeof container.appendChild==='function'){styleEl=document.createElement('style');styleEl.id='vt-host-theme-vars';if(typeof container.insertBefore==='function'&&container.firstChild){container.insertBefore(styleEl,container.firstChild);}else{container.appendChild(styleEl);}}}if(styleEl){styleEl.textContent=decls.length>0?':root{'+decls.join(';')+';}':'';}}window.addEventListener('keydown',function(ev){if(ev&&ev.key==='Escape'&&!ev.defaultPrevented){window.parent.postMessage({type:'virtualism:escape'},'*');}});window.addEventListener('message',function(event){var data=event&&event.data;if(!data||typeof data!=='object'){return;}if(data.type==='virtualism:state'){if(data.assetAliases&&typeof data.assetAliases==='object'){var aliasKeys=Object.keys(data.assetAliases);for(var bi=0;bi<aliasKeys.length;bi+=1){var bk=aliasKeys[bi];var bv=data.assetAliases[bk];if(typeof bv==='string'&&bv.length>0){casCache.set(bk,bv);}}}if(data.theme&&typeof data.theme==='object'){applyTheme(data.theme);}latestState={publicWorldState:data.publicWorldState||{},turn:typeof data.turn==='number'?data.turn:0,actors:data.actors||{},turns:Array.isArray(data.turns)?data.turns:[],generatedImages:data.generatedImages&&typeof data.generatedImages==='object'?data.generatedImages:{},isStreaming:Boolean(data.isStreaming),worldTitle:typeof data.worldTitle==='string'?data.worldTitle:'',theme:data.theme&&typeof data.theme==='object'?data.theme:null};notify(latestState);return;}if(data.type==='virtualism:cas-resolved'){var reqId=typeof data.requestId==='string'?data.requestId:'';var pending=pendingCas.get(reqId);if(!pending){return;}pendingCas.delete(reqId);clearTimeout(pending.timer);var resolvedUrl=typeof data.resolvedUrl==='string'?data.resolvedUrl:'';if(resolvedUrl.length>0){casCache.set(pending.uri,resolvedUrl);}pending.resolve(resolvedUrl);return;}if(data.type==='virtualism:image-generated'){var genReqId=typeof data.requestId==='string'?data.requestId:'';var genPending=pendingImageGen.get(genReqId);if(!genPending){return;}pendingImageGen.delete(genReqId);if(data.ok===true&&typeof data.uri==='string'&&data.uri.length>0){var genResolved=typeof data.resolvedUrl==='string'?data.resolvedUrl:'';if(genResolved.length>0){casCache.set(data.uri,genResolved);}genPending.resolve({uri:data.uri,resolvedUrl:genResolved});}else{var genError=typeof data.error==='string'&&data.error.length>0?data.error:'IMAGE_GEN_FAILED';genPending.reject(new Error(genError));}return;}if(data.type==='virtualism:image-regenerated'){var regenReqId=typeof data.requestId==='string'?data.requestId:'';var regenPending=pendingImageRegen.get(regenReqId);if(!regenPending){return;}pendingImageRegen.delete(regenReqId);if(data.ok===true&&typeof data.uri==='string'&&data.uri.length>0){var regenResolved=typeof data.resolvedUrl==='string'?data.resolvedUrl:'';if(regenResolved.length>0){casCache.set(data.uri,regenResolved);}var regenResult={uri:data.uri,resolvedUrl:regenResolved,prompt:typeof data.prompt==='string'?data.prompt:''};if(typeof data.negativePrompt==='string'){regenResult.negativePrompt=data.negativePrompt;}if(typeof data.aspectRatio==='string'){regenResult.aspectRatio=data.aspectRatio;}if(typeof data.rootUri==='string'){regenResult.rootUri=data.rootUri;}if(typeof data.previousUri==='string'){regenResult.previousUri=data.previousUri;}if(typeof data.label==='string'){regenResult.label=data.label;}if(Array.isArray(data.actors)){regenResult.actors=data.actors;}if(Array.isArray(data.referenceAssets)){regenResult.referenceAssets=data.referenceAssets;}regenPending.resolve(regenResult);}else{var regenError=typeof data.error==='string'&&data.error.length>0?data.error:'IMAGE_REGEN_FAILED';regenPending.reject(new Error(regenError));}}});window.Virtualism=Object.freeze({onState:function(cb){if(typeof cb!=='function'){return function(){};}listeners.push(cb);if(latestState!==null){try{cb(latestState);}catch(_err){}}return function(){var idx=listeners.indexOf(cb);if(idx!==-1){listeners.splice(idx,1);}};},commitLocalAction:function(input){if(!input||typeof input!=='object'){return;}var payload={type:'virtualism:local-action',actionId:String(input.actionId||''),summaryForNextTurn:String(input.summaryForNextTurn||'')};if(input.stateMerge&&typeof input.stateMerge==='object'&&!Array.isArray(input.stateMerge)){payload.stateMerge=input.stateMerge;}window.parent.postMessage(payload,'*');},sendPrompt:function(promptText){if(typeof promptText!=='string'||promptText.trim().length===0){return;}window.parent.postMessage({type:'virtualism:prompt',prompt:promptText},'*');},cancelTurn:function(){window.parent.postMessage({type:'virtualism:cancel-turn'},'*');},regenerateTurn:function(turnNum){var n=Math.trunc(Number(turnNum));if(!Number.isFinite(n)||n<1){return;}window.parent.postMessage({type:'virtualism:regenerate-turn',turn:n},'*');},assetUrl:function(uri){if(typeof uri!=='string'){return '';}var hit=lookupAlias(uri);return hit.length>0?hit:uri;},resolveAsset:function(uri){if(typeof uri!=='string'||uri.trim().length===0){return Promise.resolve('');}var hit=lookupAlias(uri);if(hit.length>0){return Promise.resolve(hit);}var t=uri.trim();var isResolvable=t.indexOf('cas://sha256/')===0||t.indexOf('vt-asset://')===0||t.indexOf('./')===0||t.indexOf('../')===0||t.indexOf('assets/')===0;if(!isResolvable){return Promise.resolve(uri);}casSeq+=1;var requestId='cas-'+casSeq+'-'+Date.now();return new Promise(function(resolve){var timer=setTimeout(function(){if(pendingCas.has(requestId)){pendingCas.delete(requestId);resolve('');}},10000);pendingCas.set(requestId,{uri:t,resolve:resolve,timer:timer});window.parent.postMessage({type:'virtualism:resolve-cas',requestId:requestId,uri:t},'*');});},generateImage:function(input){if(!input||typeof input!=='object'||typeof input.prompt!=='string'||input.prompt.trim().length===0){return Promise.reject(new Error('INVALID_IMAGE_PROMPT'));}imageGenSeq+=1;var requestId='img-'+imageGenSeq+'-'+Date.now();var payload={type:'virtualism:generate-image',requestId:requestId,prompt:input.prompt.trim()};if(typeof input.negativePrompt==='string'&&input.negativePrompt.trim().length>0){payload.negativePrompt=input.negativePrompt.trim();}if(typeof input.aspectRatio==='string'&&input.aspectRatio.trim().length>0){payload.aspectRatio=input.aspectRatio.trim();}if(Array.isArray(input.referenceAssets)&&input.referenceAssets.length>0){payload.referenceAssets=input.referenceAssets;}if(typeof input.label==='string'&&input.label.trim().length>0){payload.label=input.label.trim();}return new Promise(function(resolve,reject){pendingImageGen.set(requestId,{resolve:resolve,reject:reject});window.parent.postMessage(payload,'*');});},regenerateImage:function(input){if(!input||typeof input!=='object'||typeof input.targetUri!=='string'||input.targetUri.trim().indexOf('cas://sha256/')!==0){return Promise.reject(new Error('INVALID_TARGET_URI'));}if(typeof input.prompt!=='string'||input.prompt.trim().length===0){return Promise.reject(new Error('INVALID_IMAGE_PROMPT'));}imageRegenSeq+=1;var requestId='img-regen-'+imageRegenSeq+'-'+Date.now();var payload={type:'virtualism:regenerate-image',requestId:requestId,targetUri:input.targetUri.trim(),prompt:input.prompt.trim()};if(typeof input.turn==='number'&&Number.isFinite(input.turn)&&input.turn>=0){payload.turn=Math.trunc(input.turn);}if(typeof input.negativePrompt==='string'&&input.negativePrompt.trim().length>0){payload.negativePrompt=input.negativePrompt.trim();}if(typeof input.aspectRatio==='string'&&input.aspectRatio.trim().length>0){payload.aspectRatio=input.aspectRatio.trim();}if(typeof input.label==='string'&&input.label.trim().length>0){payload.label=input.label.trim();}if(Array.isArray(input.actors)){var cleanActors=[];for(var ri=0;ri<input.actors.length;ri+=1){var ra=input.actors[ri];if(typeof ra==='string'&&ra.trim().length>0){cleanActors.push(ra.trim());}}payload.actors=cleanActors;}if(Array.isArray(input.referenceAssets)){var cleanRefs=[];for(var rj=0;rj<input.referenceAssets.length;rj+=1){var rr=input.referenceAssets[rj];if(typeof rr==='string'&&rr.trim().length>0){cleanRefs.push(rr.trim());}}payload.referenceAssets=cleanRefs;}return new Promise(function(resolve,reject){pendingImageRegen.set(requestId,{resolve:resolve,reject:reject});window.parent.postMessage(payload,'*');});}});})();</script>`;

/**
 * Composes an isolated `srcDoc` HTML document by prepending non-colliding `--vt-host-*` host
 * theme CSS variables (or mirrored `--vt-*` + `color-scheme` when opted in via
 * `inheritHostTheme` or `<html data-vt-theme-sync="host">`) and the lightweight
 * `window.Virtualism` postMessage bridge before any author-supplied HTML/JS executes.
 */
export function composeSandboxSrcDoc(
  html: string,
  options?: Readonly<ComposeSandboxSrcDocOptions>,
): string {
  const trimmed = html.trim();
  const htmlHasHostThemeSyncAttr = htmlOptsIntoHostThemeSync(trimmed);
  const inheritHostTheme = options?.inheritHostTheme === true || htmlHasHostThemeSyncAttr;
  const headOpenMatch = /<head(?:\s[^>]*)?>/i.exec(trimmed);
  const htmlOpenMatch = HTML_OPEN_TAG_PATTERN.exec(trimmed);
  const hasExistingDocumentShell = headOpenMatch !== null || htmlOpenMatch !== null;
  const markThemeSyncAttr =
    hasExistingDocumentShell && inheritHostTheme && !htmlHasHostThemeSyncAttr;

  const themePreamble =
    options?.theme !== undefined
      ? buildHostThemePreamble(options.theme, { inheritHostTheme, markThemeSyncAttr })
      : markThemeSyncAttr
        ? '<script>(function(){var r=document.documentElement;if(r){r.dataset.vtThemeSync="host";}})();</script>'
        : '';
  const aliasPreamble =
    options?.assetAliases !== undefined && Object.keys(options.assetAliases).length > 0
      ? `<script>window.__VT_INITIAL_ASSET_ALIASES__=${JSON.stringify(options.assetAliases).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')};</script>`
      : '';
  const injectedHeadContent = `${themePreamble}${aliasPreamble}${VIRTUALISM_BRIDGE_INLINE_SCRIPT}`;

  if (headOpenMatch !== null) {
    const insertPos = headOpenMatch.index + headOpenMatch[0].length;
    return `${trimmed.slice(0, insertPos)}${injectedHeadContent}${trimmed.slice(insertPos)}`;
  }

  if (htmlOpenMatch !== null) {
    const insertPos = htmlOpenMatch.index + htmlOpenMatch[0].length;
    return `${trimmed.slice(0, insertPos)}<head>${injectedHeadContent}</head>${trimmed.slice(insertPos)}`;
  }

  const htmlAttrs: string[] = [];
  if (inheritHostTheme) {
    htmlAttrs.push('data-vt-theme-sync="host"');
  }
  if (options?.theme !== undefined) {
    const scheme: 'light' | 'dark' = options.theme.scheme === 'light' ? 'light' : 'dark';
    htmlAttrs.push(`data-vt-host-scheme="${scheme}"`);
    if (inheritHostTheme) {
      htmlAttrs.push(`data-vt-scheme="${scheme}"`);
    }
  }
  const htmlAttrString = htmlAttrs.length > 0 ? ` ${htmlAttrs.join(' ')}` : '';

  return `<!doctype html><html${htmlAttrString}><head><meta charset="utf-8" />${injectedHeadContent}</head><body>${trimmed}</body></html>`;
}
