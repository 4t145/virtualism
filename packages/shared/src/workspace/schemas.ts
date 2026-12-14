import { z } from 'zod';
import {
  layerIdSchema,
  workspaceAssetUriSchema,
  workspaceRelPathSchema,
  workspaceScopeSchema,
} from '../ids/schemas.ts';
import { promptLayerDefSchema } from '../layer/schemas.ts';
import type {
  LayerFileSourceMap,
  WorkspaceDiagnostic,
  WorkspaceEntryNode,
  WorkspaceFileRole,
  WorkspaceReadFileResult,
  WorkspaceRevisionSnapshot,
  WorkspaceUnitSnapshot,
  WorkspaceUnitTemplate,
} from '../workspace.ts';

export const workspaceFileRoleSchema: z.ZodType<WorkspaceFileRole> = z.enum([
  'manifest',
  'state',
  'prompt',
  'lore',
  'cast',
  'opening',
  'table',
  'script',
  'ui',
  'asset',
  'other',
]);

export const workspaceUnitTemplateSchema: z.ZodType<WorkspaceUnitTemplate> = z.enum([
  'blank',
  'companion',
  'scifi',
  'ancient',
  'dnd',
  'interactive-stage',
]);

export const workspaceDiagnosticSchema: z.ZodType<WorkspaceDiagnostic> = z
  .object({
    severity: z.enum(['error', 'warning']),
    code: z.string().min(1),
    message: z.string(),
    scope: workspaceScopeSchema,
    ownerId: layerIdSchema,
    relPath: workspaceRelPathSchema.optional(),
    line: z.number().int().positive().optional(),
  })
  .transform(
    (raw): WorkspaceDiagnostic => ({
      severity: raw.severity,
      code: raw.code,
      message: raw.message,
      scope: raw.scope,
      ownerId: raw.ownerId,
      ...(raw.relPath !== undefined ? { relPath: raw.relPath } : {}),
      ...(raw.line !== undefined ? { line: raw.line } : {}),
    }),
  );

export const workspaceEntryNodeSchema: z.ZodType<WorkspaceEntryNode> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('directory'),
      name: z.string().min(1),
      relPath: workspaceRelPathSchema,
      children: z.array(workspaceEntryNodeSchema),
    }),
    z
      .object({
        kind: z.literal('file'),
        name: z.string().min(1),
        relPath: workspaceRelPathSchema,
        role: workspaceFileRoleSchema,
        sizeBytes: z.number().int().nonnegative(),
        updatedAtMs: z.number().nonnegative(),
        isBinary: z.boolean(),
        mimeType: z.string().min(1).optional(),
        assetUri: workspaceAssetUriSchema.optional(),
      })
      .transform(
        (raw): WorkspaceEntryNode => ({
          kind: 'file',
          name: raw.name,
          relPath: raw.relPath,
          role: raw.role,
          sizeBytes: raw.sizeBytes,
          updatedAtMs: raw.updatedAtMs,
          isBinary: raw.isBinary,
          ...(raw.mimeType !== undefined ? { mimeType: raw.mimeType } : {}),
          ...(raw.assetUri !== undefined ? { assetUri: raw.assetUri } : {}),
        }),
      ),
  ]),
);

export const layerFileSourceMapSchema: z.ZodType<LayerFileSourceMap> = z
  .object({
    scope: workspaceScopeSchema,
    ownerId: layerIdSchema,
    manifestPath: workspaceRelPathSchema,
    statePath: workspaceRelPathSchema.optional(),
    sections: z.record(z.string(), workspaceRelPathSchema),
    triggers: z.record(z.string(), workspaceRelPathSchema),
    actors: z.record(z.string(), workspaceRelPathSchema),
    playerPersonaPath: workspaceRelPathSchema.optional(),
    openings: z.record(z.string(), workspaceRelPathSchema),
    tables: z.record(z.string(), workspaceRelPathSchema),
    scripts: z.record(z.string(), workspaceRelPathSchema),
    uiFiles: z.array(workspaceRelPathSchema),
    uiEntryPath: workspaceRelPathSchema.optional(),
  })
  .transform(
    (raw): LayerFileSourceMap => ({
      scope: raw.scope,
      ownerId: raw.ownerId,
      manifestPath: raw.manifestPath,
      ...(raw.statePath !== undefined ? { statePath: raw.statePath } : {}),
      sections: raw.sections,
      triggers: raw.triggers,
      actors: raw.actors,
      ...(raw.playerPersonaPath !== undefined ? { playerPersonaPath: raw.playerPersonaPath } : {}),
      openings: raw.openings,
      tables: raw.tables,
      scripts: raw.scripts,
      uiFiles: raw.uiFiles,
      ...(raw.uiEntryPath !== undefined ? { uiEntryPath: raw.uiEntryPath } : {}),
    }),
  );

export const workspaceUnitSnapshotSchema: z.ZodType<WorkspaceUnitSnapshot> = z.object({
  scope: workspaceScopeSchema,
  ownerId: layerIdSchema,
  revision: z.number().int().nonnegative(),
  tree: z.array(workspaceEntryNodeSchema),
  compiledLayers: z.array(promptLayerDefSchema),
  sourceMap: layerFileSourceMapSchema,
  diagnostics: z.array(workspaceDiagnosticSchema),
});

export const workspaceRevisionSnapshotSchema: z.ZodType<WorkspaceRevisionSnapshot> = z.object({
  workspaceRevision: z.number().int().nonnegative(),
  unitRevisions: z.record(z.string(), z.number().int().nonnegative()),
});

export const workspaceReadFileResultSchema: z.ZodType<WorkspaceReadFileResult> =
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('text'),
      relPath: workspaceRelPathSchema,
      role: workspaceFileRoleSchema,
      content: z.string(),
      sizeBytes: z.number().int().nonnegative(),
      updatedAtMs: z.number().nonnegative(),
      mimeType: z.string().min(1),
    }),
    z.object({
      kind: z.literal('binary'),
      relPath: workspaceRelPathSchema,
      role: workspaceFileRoleSchema,
      mimeType: z.string().min(1),
      sizeBytes: z.number().int().nonnegative(),
      updatedAtMs: z.number().nonnegative(),
      assetUri: workspaceAssetUriSchema,
    }),
  ]);
