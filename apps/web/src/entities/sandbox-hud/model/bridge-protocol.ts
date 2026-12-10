import { type CharacterDef, type JsonObject, jsonObjectSchema } from '@virtualism/shared';
import { z } from 'zod';

export const SANDBOX_HUD_SURFACE_ID = 'sandbox-ui' as const;
export const DEFAULT_SANDBOX_UI_HEIGHT_PX = 280;
export const MIN_SANDBOX_UI_HEIGHT_PX = 120;
export const MAX_SANDBOX_UI_HEIGHT_PX = 720;

export interface SandboxStateHostMessage {
  readonly type: 'virtualism:state';
  readonly publicWorldState: JsonObject;
  readonly turn: number;
  readonly actors: Readonly<Record<string, CharacterDef>>;
}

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

export const sandboxInboundMessageSchema: z.ZodType<SandboxInboundMessage> = z.discriminatedUnion(
  'type',
  [localActionInboundSchema, promptInboundSchema],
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

const VIRTUALISM_BRIDGE_INLINE_SCRIPT = `<script>(function(){if(window.Virtualism){return;}var listeners=[];var latestState=null;function notify(payload){for(var i=0;i<listeners.length;i+=1){try{listeners[i](payload);}catch(_err){}}}window.addEventListener('message',function(event){var data=event&&event.data;if(!data||typeof data!=='object'||data.type!=='virtualism:state'){return;}latestState={publicWorldState:data.publicWorldState||{},turn:typeof data.turn==='number'?data.turn:0,actors:data.actors||{}};notify(latestState);});window.Virtualism=Object.freeze({onState:function(cb){if(typeof cb!=='function'){return function(){};}listeners.push(cb);if(latestState!==null){try{cb(latestState);}catch(_err){}}return function(){var idx=listeners.indexOf(cb);if(idx!==-1){listeners.splice(idx,1);}};},commitLocalAction:function(input){if(!input||typeof input!=='object'){return;}var payload={type:'virtualism:local-action',actionId:String(input.actionId||''),summaryForNextTurn:String(input.summaryForNextTurn||'')};if(input.stateMerge&&typeof input.stateMerge==='object'&&!Array.isArray(input.stateMerge)){payload.stateMerge=input.stateMerge;}window.parent.postMessage(payload,'*');},sendPrompt:function(promptText){if(typeof promptText!=='string'||promptText.trim().length===0){return;}window.parent.postMessage({type:'virtualism:prompt',prompt:promptText},'*');}});})();</script>`;

/**
 * Composes an isolated `srcDoc` HTML document by prepending the lightweight
 * `window.Virtualism` postMessage bridge before any author-supplied HTML/JS executes.
 */
export function composeSandboxSrcDoc(html: string): string {
  const trimmed = html.trim();
  const headOpenMatch = /<head(?:\s[^>]*)?>/i.exec(trimmed);
  if (headOpenMatch !== null) {
    const insertPos = headOpenMatch.index + headOpenMatch[0].length;
    return `${trimmed.slice(0, insertPos)}${VIRTUALISM_BRIDGE_INLINE_SCRIPT}${trimmed.slice(insertPos)}`;
  }

  const htmlOpenMatch = /<html(?:\s[^>]*)?>/i.exec(trimmed);
  if (htmlOpenMatch !== null) {
    const insertPos = htmlOpenMatch.index + htmlOpenMatch[0].length;
    return `${trimmed.slice(0, insertPos)}<head>${VIRTUALISM_BRIDGE_INLINE_SCRIPT}</head>${trimmed.slice(insertPos)}`;
  }

  return `<!doctype html><html><head><meta charset="utf-8" />${VIRTUALISM_BRIDGE_INLINE_SCRIPT}</head><body>${trimmed}</body></html>`;
}
