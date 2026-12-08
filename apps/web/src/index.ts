export const name = '@virtualism/web';
export const PACKAGE_NAME = '@virtualism/web' as const;

/**
 * Lightweight Host placeholder plugin for `@virtualism/web`.
 * The interactive browser microkernel face is delivered via `package.json#dsh.client` (`./client`).
 */
export function apply(): void {
  // No host-side services required; browser face activates through dsh.client.
}
