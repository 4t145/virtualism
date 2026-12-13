import { z } from 'zod';
import { casAssetUriSchema, casSha256Schema } from '../ids/schemas.ts';
import type { MediaAssetSummary } from '../studio-mentions.ts';

export const mediaAssetSummarySchema: z.ZodType<MediaAssetSummary> = z.object({
  sha256: casSha256Schema,
  uri: casAssetUriSchema,
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  label: z.string().min(1),
  tags: z.array(z.string()),
  createdAtMs: z.number().int().nonnegative(),
});
