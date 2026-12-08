import { z } from 'zod';
import type {
  A2UIComponentNode,
  A2UIProtocolMessage,
  A2UISlot,
  A2UISurfaceSnapshot,
  A2UIUserAction,
} from '../a2ui.ts';
import { jsonObjectSchema, jsonValueSchema } from '../ids/schemas.ts';

export const a2uiSlotSchema: z.ZodType<A2UISlot> = z.enum(['inline', 'hud', 'modal']);

export const a2uiComponentNodeSchema: z.ZodType<A2UIComponentNode> = z
  .object({
    id: z.string().min(1),
    component: z.string().min(1),
    props: z.record(z.string(), jsonValueSchema).optional(),
    children: z.array(z.string().min(1)).optional(),
  })
  .transform(
    (raw): A2UIComponentNode => ({
      id: raw.id,
      component: raw.component,
      ...(raw.props !== undefined ? { props: raw.props } : {}),
      ...(raw.children !== undefined ? { children: raw.children } : {}),
    }),
  );

export const a2uiSurfaceSnapshotSchema: z.ZodType<A2UISurfaceSnapshot> = z
  .object({
    surfaceId: z.string().min(1),
    slot: a2uiSlotSchema,
    anchorTurn: z.number().int().nonnegative().optional(),
    rootId: z.string().min(1).optional(),
    components: z.record(z.string(), a2uiComponentNodeSchema),
    dataModel: jsonObjectSchema,
  })
  .transform(
    (raw): A2UISurfaceSnapshot => ({
      surfaceId: raw.surfaceId,
      slot: raw.slot,
      ...(raw.anchorTurn !== undefined ? { anchorTurn: raw.anchorTurn } : {}),
      ...(raw.rootId !== undefined ? { rootId: raw.rootId } : {}),
      components: raw.components,
      dataModel: raw.dataModel,
    }),
  );

export const a2uiProtocolMessageSchema: z.ZodType<A2UIProtocolMessage> = z
  .discriminatedUnion('type', [
    z.object({
      type: z.literal('createSurface'),
      surfaceId: z.string().min(1),
      slot: a2uiSlotSchema,
      anchorTurn: z.number().int().nonnegative().optional(),
    }),
    z.object({
      type: z.literal('updateComponents'),
      surfaceId: z.string().min(1),
      rootId: z.string().min(1),
      components: z.array(a2uiComponentNodeSchema),
    }),
    z.object({
      type: z.literal('updateDataModel'),
      surfaceId: z.string().min(1),
      mergeData: jsonObjectSchema,
    }),
    z.object({
      type: z.literal('deleteSurface'),
      surfaceId: z.string().min(1),
    }),
  ])
  .transform((raw): A2UIProtocolMessage => {
    switch (raw.type) {
      case 'createSurface':
        return {
          type: 'createSurface',
          surfaceId: raw.surfaceId,
          slot: raw.slot,
          ...(raw.anchorTurn !== undefined ? { anchorTurn: raw.anchorTurn } : {}),
        };
      case 'updateComponents':
        return {
          type: 'updateComponents',
          surfaceId: raw.surfaceId,
          rootId: raw.rootId,
          components: raw.components,
        };
      case 'updateDataModel':
        return {
          type: 'updateDataModel',
          surfaceId: raw.surfaceId,
          mergeData: raw.mergeData,
        };
      case 'deleteSurface':
        return {
          type: 'deleteSurface',
          surfaceId: raw.surfaceId,
        };
    }
  });

export const a2uiUserActionSchema: z.ZodType<A2UIUserAction> = z
  .discriminatedUnion('mode', [
    z.object({
      mode: z.literal('local'),
      surfaceId: z.string().min(1),
      actionId: z.string().min(1),
      stateMerge: jsonObjectSchema.optional(),
      summaryForNextTurn: z.string().min(1),
    }),
    z.object({
      mode: z.literal('turn'),
      surfaceId: z.string().min(1),
      actionId: z.string().min(1),
      playerPrompt: z.string().min(1),
      payload: jsonObjectSchema.optional(),
    }),
  ])
  .transform((raw): A2UIUserAction => {
    if (raw.mode === 'local') {
      return {
        mode: 'local',
        surfaceId: raw.surfaceId,
        actionId: raw.actionId,
        ...(raw.stateMerge !== undefined ? { stateMerge: raw.stateMerge } : {}),
        summaryForNextTurn: raw.summaryForNextTurn,
      };
    }
    return {
      mode: 'turn',
      surfaceId: raw.surfaceId,
      actionId: raw.actionId,
      playerPrompt: raw.playerPrompt,
      ...(raw.payload !== undefined ? { payload: raw.payload } : {}),
    };
  });
