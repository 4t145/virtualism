import { z } from 'zod';
import {
  assetUriSchema,
  casSha256Schema,
  layerIdSchema,
  workspaceRelPathSchema,
  workspaceScopeSchema,
} from '../ids/schemas.ts';
import type { MediaAssetSummary } from '../studio-mentions.ts';

export const mediaAssetSummarySchema: z.ZodType<MediaAssetSummary> = z
  .object({
    sha256: casSha256Schema,
    uri: assetUriSchema,
    mimeType: z.string().min(1),
    sizeBytes: z.number().int().nonnegative(),
    label: z.string().min(1),
    tags: z.array(z.string()),
    createdAtMs: z.number().int().nonnegative(),
    projectIds: z.array(layerIdSchema).readonly().optional(),
    relPath: workspaceRelPathSchema.optional(),
    ownerScope: workspaceScopeSchema.optional(),
    ownerId: layerIdSchema.optional(),
  })
  .transform(
    (raw): MediaAssetSummary => ({
      sha256: raw.sha256,
      uri: raw.uri,
      mimeType: raw.mimeType,
      sizeBytes: raw.sizeBytes,
      label: raw.label,
      tags: raw.tags,
      createdAtMs: raw.createdAtMs,
      ...(raw.projectIds !== undefined ? { projectIds: raw.projectIds } : {}),
      ...(raw.relPath !== undefined ? { relPath: raw.relPath } : {}),
      ...(raw.ownerScope !== undefined ? { ownerScope: raw.ownerScope } : {}),
      ...(raw.ownerId !== undefined ? { ownerId: raw.ownerId } : {}),
    }),
  );
