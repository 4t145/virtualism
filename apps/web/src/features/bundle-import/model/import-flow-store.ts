import {
  assertNever,
  type ImportFromUrlRequest,
  type PendingCodeTrustSummary,
} from '@virtualism/shared';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';
import type { BundleImportApi } from '../api/upload-client.ts';

export interface ImportedAssetCounts {
  readonly worlds: number;
  readonly characters: number;
  readonly scenarios: number;
  readonly overlays: number;
}

export type BundleImportState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'uploading'; readonly fileName: string }
  | {
      readonly kind: 'imported';
      readonly packageName: string;
      readonly version: string;
      readonly counts: ImportedAssetCounts;
      readonly layerCount?: number;
      readonly resolvedRemoteInputsCount?: number;
    }
  | {
      readonly kind: 'awaiting-code-trust';
      readonly pending: PendingCodeTrustSummary;
      readonly submitting: boolean;
    }
  | {
      readonly kind: 'remote-fallback';
      readonly fileName: string;
      readonly sourceUrl?: string;
      readonly expectedSha256?: string;
      readonly qrScanning: boolean;
      readonly reason?: string;
    }
  | {
      readonly kind: 'rejected';
      readonly code: string;
      readonly message: string;
    };

export interface ImportFileInput {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
  readonly scanQrFallback?: () => Promise<string | undefined>;
}

export interface BundleImportFlowStore extends ObservableSnapshot<BundleImportState> {
  importFile(input: Readonly<ImportFileInput>, signal?: AbortSignal): Promise<void>;
  importFromUrl(request: Readonly<ImportFromUrlRequest>, signal?: AbortSignal): Promise<void>;
  presentPendingTrust(pending: Readonly<PendingCodeTrustSummary>): void;
  resolveCodeTrust(approved: boolean, signal?: AbortSignal): Promise<void>;
  reset(): void;
}

export interface CreateBundleImportFlowStoreOptions {
  readonly api: BundleImportApi;
  readonly onImported?: () => void;
}

/**
 * React-free state machine orchestrating `.vtavern` & Polyglot PNG poster uploads,
 * browser-side visual QR fallback scanning, and explicit `CodeTrustDialog` confirmation.
 */
export function createBundleImportFlowStore(
  options: Readonly<CreateBundleImportFlowStoreOptions>,
): BundleImportFlowStore {
  const store = createObservableStore<BundleImportState>({ kind: 'idle' });

  return {
    getSnapshot(): BundleImportState {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    async importFile(input: Readonly<ImportFileInput>, signal?: AbortSignal): Promise<void> {
      signal?.throwIfAborted();
      store.set({ kind: 'uploading', fileName: input.name });

      const result = await options.api.uploadBundle(input.bytes, {
        fileName: input.name,
        mimeType: input.type || 'application/octet-stream',
        ...(signal !== undefined ? { signal } : {}),
      });

      if (!result.ok) {
        store.set({
          kind: 'rejected',
          code: result.error.code,
          message: result.error.message,
        });
        return;
      }

      const outcome = result.value;
      switch (outcome.kind) {
        case 'imported-fast':
          store.set({
            kind: 'imported',
            packageName: outcome.packageName,
            version: outcome.version,
            counts: outcome.counts,
            ...(outcome.layerCount > 0 ? { layerCount: outcome.layerCount } : {}),
          });
          options.onImported?.();
          return;

        case 'requires-code-trust':
          store.set({
            kind: 'awaiting-code-trust',
            pending: outcome.pending,
            submitting: false,
          });
          return;

        case 'remote-fallback-needed': {
          if (outcome.sourceUrl !== undefined || input.scanQrFallback === undefined) {
            store.set({
              kind: 'remote-fallback',
              fileName: input.name,
              qrScanning: false,
              ...(outcome.sourceUrl !== undefined ? { sourceUrl: outcome.sourceUrl } : {}),
              ...(outcome.expectedSha256 !== undefined
                ? { expectedSha256: outcome.expectedSha256 }
                : {}),
              ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
            });
            return;
          }

          store.set({
            kind: 'remote-fallback',
            fileName: input.name,
            qrScanning: true,
            ...(outcome.expectedSha256 !== undefined
              ? { expectedSha256: outcome.expectedSha256 }
              : {}),
            ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
          });

          const recoveredUrl = await input.scanQrFallback();
          signal?.throwIfAborted();
          store.set({
            kind: 'remote-fallback',
            fileName: input.name,
            qrScanning: false,
            ...(recoveredUrl !== undefined ? { sourceUrl: recoveredUrl } : {}),
            ...(outcome.expectedSha256 !== undefined
              ? { expectedSha256: outcome.expectedSha256 }
              : {}),
            ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
          });
          return;
        }

        case 'rejected':
          store.set({
            kind: 'rejected',
            code: outcome.code,
            message: outcome.message,
          });
          return;

        default:
          assertNever(outcome);
      }
    },

    async importFromUrl(
      request: Readonly<ImportFromUrlRequest>,
      signal?: AbortSignal,
    ): Promise<void> {
      signal?.throwIfAborted();
      if (options.api.importFromUrl === undefined) {
        store.set({
          kind: 'rejected',
          code: 'IMPORT_FROM_URL_UNSUPPORTED',
          message: 'Remote URL import is unavailable in this environment.',
        });
        return;
      }

      store.set({ kind: 'uploading', fileName: request.url });
      const res = await options.api.importFromUrl(request, signal);
      if (!res.ok) {
        store.set({
          kind: 'rejected',
          code: res.error.code,
          message: res.error.message,
        });
        return;
      }

      const outcome = res.value;
      switch (outcome.kind) {
        case 'imported-fast':
          store.set({
            kind: 'imported',
            packageName: outcome.packageName,
            version: outcome.version,
            counts: { worlds: 0, characters: 0, scenarios: 0, overlays: 0 },
            ...(outcome.resolvedRemoteInputsCount > 0
              ? { resolvedRemoteInputsCount: outcome.resolvedRemoteInputsCount }
              : {}),
          });
          options.onImported?.();
          return;

        case 'requires-code-trust':
          store.set({
            kind: 'awaiting-code-trust',
            pending: outcome.pending,
            submitting: false,
          });
          return;

        case 'rejected':
          store.set({
            kind: 'rejected',
            code: outcome.reason.code,
            message: outcome.reason.message,
          });
          return;

        default:
          assertNever(outcome);
      }
    },

    presentPendingTrust(pending: Readonly<PendingCodeTrustSummary>): void {
      store.set({
        kind: 'awaiting-code-trust',
        pending,
        submitting: false,
      });
    },

    async resolveCodeTrust(approved: boolean, signal?: AbortSignal): Promise<void> {
      const current = store.getSnapshot();
      if (current.kind !== 'awaiting-code-trust' || current.submitting) {
        return;
      }

      store.set({
        ...current,
        submitting: true,
      });

      const res = await options.api.approveCodeTrust(current.pending.stagingId, approved, signal);
      if (!res.ok) {
        store.set({
          kind: 'rejected',
          code: res.error.code,
          message: res.error.message,
        });
        return;
      }

      if (res.value.status === 'installed') {
        store.set({
          kind: 'imported',
          packageName: res.value.packageName ?? current.pending.packageName,
          version: current.pending.version,
          counts: { worlds: 0, characters: 0, scenarios: 0, overlays: 0 },
        });
        options.onImported?.();
      } else {
        store.set({ kind: 'idle' });
      }
    },

    reset(): void {
      store.set({ kind: 'idle' });
    },
  };
}
