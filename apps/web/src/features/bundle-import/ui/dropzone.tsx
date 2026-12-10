import { useLocalization } from '@fluent/react';
import { casSha256Schema } from '@virtualism/shared';
import {
  CheckCircle2,
  CloudDownload,
  ExternalLink,
  FileArchive,
  Loader2,
  QrCode,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { type DragEvent, useRef, useState, useSyncExternalStore } from 'react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button, cn } from '../../../shared/ui.ts';
import { scanQrSourceUrlFromBlob } from '../api/upload-client.ts';
import type { BundleImportFlowStore } from '../model/import-flow-store.ts';

export interface BundleDropzoneProps {
  readonly store: BundleImportFlowStore;
  readonly className?: string;
}

export function BundleDropzone({ store, className }: BundleDropzoneProps) {
  const { l10n } = useLocalization();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [dragActive, setDragActive] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFile = async (file: File): Promise<void> => {
    const buffer = await file.arrayBuffer();
    const isImage = file.type.startsWith('image/') || /\.(?:png|jpe?g|webp)$/i.test(file.name);
    await store.importFile({
      name: file.name,
      type: file.type,
      bytes: new Uint8Array(buffer),
      ...(isImage ? { scanQrFallback: () => scanQrSourceUrlFromBlob(file) } : {}),
    });
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files[0];
    if (file !== undefined) {
      void handleFile(file);
    }
  };

  return (
    <section
      aria-label={formatFluentMessage(l10n, 'bundle-dropzone-title')}
      onDragOver={(event) => {
        event.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
      className={cn(
        'flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-6 text-center transition-colors',
        dragActive
          ? 'border-accent-primary bg-accent-primary/10'
          : 'border-border-strong bg-surface-panel',
        className,
      )}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".vrecipe,.vlayer,.vtavern,.json,.zip,.png,.jpg,.jpeg,.webp"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file !== undefined) {
            void handleFile(file);
          }
          event.target.value = '';
        }}
      />

      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-elevated text-accent-primary">
        {state.kind === 'uploading' || (state.kind === 'remote-fallback' && state.qrScanning) ? (
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        ) : state.kind === 'imported' ? (
          <CheckCircle2 className="h-5 w-5 text-status-success" aria-hidden="true" />
        ) : state.kind === 'rejected' ? (
          <ShieldAlert className="h-5 w-5 text-status-danger" aria-hidden="true" />
        ) : state.kind === 'remote-fallback' ? (
          <QrCode className="h-5 w-5 text-status-warning" aria-hidden="true" />
        ) : (
          <FileArchive className="h-5 w-5" aria-hidden="true" />
        )}
      </div>

      <div className="space-y-1">
        <p className="text-sm font-medium text-fg-primary">
          {formatFluentMessage(l10n, 'bundle-dropzone-title')}
        </p>
        <p className="text-xs text-fg-secondary">
          {formatFluentMessage(l10n, 'bundle-dropzone-subtitle')}
        </p>
      </div>

      <Button
        variant="secondary"
        size="sm"
        disabled={state.kind === 'uploading'}
        onClick={() => inputRef.current?.click()}
      >
        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{formatFluentMessage(l10n, 'bundle-dropzone-browse')}</span>
      </Button>

      {state.kind === 'uploading' && (
        <Badge variant="accent">
          {formatFluentMessage(l10n, 'bundle-dropzone-uploading', { fileName: state.fileName })}
        </Badge>
      )}

      {state.kind === 'imported' && (
        <Badge variant="success">
          {state.resolvedRemoteInputsCount !== undefined && state.resolvedRemoteInputsCount > 0
            ? formatFluentMessage(l10n, 'bundle-dropzone-imported-with-deps', {
                pkgName: state.packageName,
                version: state.version,
                deps: state.resolvedRemoteInputsCount,
              })
            : formatFluentMessage(l10n, 'bundle-dropzone-imported', {
                pkgName: state.packageName,
                version: state.version,
              })}
        </Badge>
      )}

      {state.kind === 'rejected' && (
        <Badge variant="danger">
          {formatFluentMessage(l10n, 'bundle-dropzone-rejected', {
            code: state.code,
            message: state.message,
          })}
        </Badge>
      )}

      {state.kind === 'remote-fallback' && (
        <div className="flex flex-col items-center gap-2 text-xs text-fg-secondary">
          {state.qrScanning ? (
            <Badge variant="warning">
              {formatFluentMessage(l10n, 'bundle-dropzone-qr-scanning')}
            </Badge>
          ) : state.sourceUrl !== undefined ? (
            <>
              <Badge variant="warning">
                {formatFluentMessage(l10n, 'bundle-dropzone-fallback-found', {
                  url: state.sourceUrl,
                })}
              </Badge>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  variant="default"
                  size="sm"
                  data-dropzone-pull-remote="true"
                  onClick={() => {
                    const url = state.sourceUrl;
                    if (url === undefined) {
                      return;
                    }
                    const parsedSha =
                      state.expectedSha256 !== undefined
                        ? casSha256Schema.safeParse(state.expectedSha256)
                        : undefined;
                    void store.importFromUrl({
                      url,
                      ...(parsedSha?.success ? { expectedSha256: parsedSha.data } : {}),
                    });
                  }}
                >
                  <CloudDownload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'bundle-dropzone-pull-remote')}</span>
                </Button>
                <Button variant="outline" size="sm" asChild>
                  <a href={state.sourceUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'bundle-dropzone-open-source')}</span>
                  </a>
                </Button>
              </div>
            </>
          ) : (
            <Badge variant="danger">
              {formatFluentMessage(l10n, 'bundle-dropzone-fallback-missing')}
            </Badge>
          )}
        </div>
      )}
    </section>
  );
}
