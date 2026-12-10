import { useLocalization } from '@fluent/react';
import {
  assertNever,
  casSha256Schema,
  normalizeFolderPath,
  type PendingCodeTrustSummary,
} from '@virtualism/shared';
import { CloudDownload, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import type { TavernRpcClient } from '../../../shared/rpc-client.ts';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '../../../shared/ui.ts';

export interface UrlImportSuccessInfo {
  readonly packageName: string;
  readonly version: string;
  readonly layerCount: number;
  readonly resolvedRemoteInputsCount: number;
}

export interface UrlImportDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly rpc: TavernRpcClient;
  readonly defaultTargetFolder?: string;
  readonly existingFolders: readonly string[];
  readonly onImported: (info: Readonly<UrlImportSuccessInfo>) => void;
  readonly onRequiresCodeTrust: (pending: PendingCodeTrustSummary) => void;
}

export function UrlImportDialog({
  open,
  onOpenChange,
  rpc,
  defaultTargetFolder,
  existingFolders,
  onImported,
  onRequiresCodeTrust,
}: UrlImportDialogProps) {
  const { l10n } = useLocalization();
  const [urlInput, setUrlInput] = useState('');
  const [sha256Input, setSha256Input] = useState('');
  const [targetFolderInput, setTargetFolderInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setUrlInput('');
    setSha256Input('');
    setTargetFolderInput(defaultTargetFolder ?? '');
    setErrorMessage(null);
    setSubmitting(false);
  }, [open, defaultTargetFolder]);

  const handleSubmit = async (): Promise<void> => {
    setErrorMessage(null);
    const trimmedUrl = urlInput.trim();
    if (trimmedUrl.length === 0) {
      return;
    }

    let validUrl: string;
    try {
      const parsedUrl = new URL(trimmedUrl);
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        setErrorMessage(formatFluentMessage(l10n, 'library-url-import-invalid-url'));
        return;
      }
      validUrl = parsedUrl.toString();
    } catch {
      setErrorMessage(formatFluentMessage(l10n, 'library-url-import-invalid-url'));
      return;
    }

    const trimmedSha = sha256Input.trim().toLowerCase();
    let expectedSha256: ReturnType<typeof casSha256Schema.parse> | undefined;
    if (trimmedSha.length > 0) {
      const parsedSha = casSha256Schema.safeParse(trimmedSha);
      if (!parsedSha.success) {
        setErrorMessage(formatFluentMessage(l10n, 'library-url-import-invalid-sha256'));
        return;
      }
      expectedSha256 = parsedSha.data;
    }

    let normalizedFolder: string | undefined;
    const trimmedFolder = targetFolderInput.trim();
    if (trimmedFolder.length > 0) {
      try {
        normalizedFolder = normalizeFolderPath(trimmedFolder);
      } catch {
        setErrorMessage(formatFluentMessage(l10n, 'library-folder-invalid-error'));
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await rpc.call('assets/importFromUrl', {
        url: validUrl,
        ...(expectedSha256 !== undefined ? { expectedSha256 } : {}),
        ...(normalizedFolder !== undefined ? { targetFolder: normalizedFolder } : {}),
      });

      if (!res.ok) {
        setErrorMessage(res.error.message);
        return;
      }

      const outcome = res.value;
      switch (outcome.kind) {
        case 'imported-fast':
          onImported({
            packageName: outcome.packageName,
            version: outcome.version,
            layerCount: outcome.layerIds.length,
            resolvedRemoteInputsCount: outcome.resolvedRemoteInputsCount,
          });
          onOpenChange(false);
          return;

        case 'requires-code-trust':
          onRequiresCodeTrust(outcome.pending);
          onOpenChange(false);
          return;

        case 'rejected':
          setErrorMessage(
            formatFluentMessage(l10n, 'library-url-import-rejected', {
              code: outcome.reason.code,
              message: outcome.reason.message,
            }),
          );
          return;

        default:
          assertNever(outcome);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-url-import-dialog="true" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{formatFluentMessage(l10n, 'library-url-import-title')}</DialogTitle>
          <DialogDescription>
            {formatFluentMessage(l10n, 'library-url-import-desc')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3.5 text-xs">
          <div className="space-y-1">
            <label htmlFor="library-url-import-url" className="block font-medium text-fg-primary">
              {formatFluentMessage(l10n, 'library-url-import-url-label')}
            </label>
            <Input
              id="library-url-import-url"
              data-url-import-url="true"
              type="url"
              value={urlInput}
              onChange={(event) => {
                setUrlInput(event.target.value);
                setErrorMessage(null);
              }}
              placeholder={formatFluentAttribute(
                l10n,
                'library-url-import-url-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(l10n, 'library-url-import-url-input', 'aria-label')}
              className="font-mono text-xs"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="library-url-import-sha256"
              className="block font-medium text-fg-secondary"
            >
              {formatFluentMessage(l10n, 'library-url-import-sha256-label')}
            </label>
            <Input
              id="library-url-import-sha256"
              data-url-import-sha256="true"
              value={sha256Input}
              onChange={(event) => {
                setSha256Input(event.target.value);
                setErrorMessage(null);
              }}
              placeholder={formatFluentAttribute(
                l10n,
                'library-url-import-sha256-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'library-url-import-sha256-input',
                'aria-label',
              )}
              className="font-mono text-xs"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="library-url-import-folder"
              className="block font-medium text-fg-secondary"
            >
              {formatFluentMessage(l10n, 'library-url-import-folder-label')}
            </label>
            <Input
              id="library-url-import-folder"
              data-url-import-folder="true"
              list="library-url-folder-suggestions"
              value={targetFolderInput}
              onChange={(event) => {
                setTargetFolderInput(event.target.value);
                setErrorMessage(null);
              }}
              placeholder={formatFluentAttribute(
                l10n,
                'library-url-import-folder-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'library-url-import-folder-input',
                'aria-label',
              )}
              className="text-xs"
            />
            <datalist id="library-url-folder-suggestions">
              {existingFolders.map((folder) => (
                <option key={folder} value={folder} />
              ))}
            </datalist>
          </div>

          {errorMessage !== null && (
            <Badge variant="danger" data-url-import-error="true" className="w-full justify-start">
              {errorMessage}
            </Badge>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            {formatFluentMessage(l10n, 'common-action-cancel')}
          </Button>
          <Button
            variant="default"
            size="sm"
            data-url-import-submit="true"
            disabled={submitting || urlInput.trim().length === 0}
            onClick={() => {
              void handleSubmit();
            }}
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <CloudDownload className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {submitting
                ? formatFluentMessage(l10n, 'library-url-import-submitting')
                : formatFluentMessage(l10n, 'library-url-import-submit')}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
