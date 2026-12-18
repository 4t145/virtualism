const ASSET_UPLOAD_DIR = 'assets/uploads';
const FALLBACK_ASSET_STEM = 'asset';
const FALLBACK_ASSET_NAME = 'asset.png';

function sanitizeUploadFileName(rawName: string): string {
  const cleaned = rawName.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (cleaned.length === 0) {
    return FALLBACK_ASSET_NAME;
  }
  // Names made only of non-ASCII characters collapse to a bare extension (`截图.png` -> `.png`),
  // which would become a hidden dotfile filtered out of Studio trees.
  return cleaned.startsWith('.') ? `${FALLBACK_ASSET_STEM}${cleaned}` : cleaned;
}

function withNumericSuffix(fileName: string, ordinal: number): string {
  const dotIndex = fileName.lastIndexOf('.');
  if (dotIndex <= 0) {
    return `${fileName}-${ordinal}`;
  }
  return `${fileName.slice(0, dotIndex)}-${ordinal}${fileName.slice(dotIndex)}`;
}

/**
 * Plans `assets/uploads/<name>` workspace paths for one multi-file upload batch, sanitizing names
 * and suffixing collisions (`hero.png`, `hero-2.png`) so no selected file overwrites a sibling
 * from the same batch.
 */
export function planAssetUploadPaths(fileNames: readonly string[]): readonly string[] {
  const usedNames = new Set<string>();
  return fileNames.map((rawName) => {
    const baseName = sanitizeUploadFileName(rawName);
    let candidate = baseName;
    for (let ordinal = 2; usedNames.has(candidate.toLowerCase()); ordinal += 1) {
      candidate = withNumericSuffix(baseName, ordinal);
    }
    usedNames.add(candidate.toLowerCase());
    return `${ASSET_UPLOAD_DIR}/${candidate}`;
  });
}
