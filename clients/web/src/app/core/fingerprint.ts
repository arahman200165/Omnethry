/**
 * A key fingerprint as people compare it: hex in groups of four, which is also how a browser's
 * certificate viewer shows the public key's SHA-256.
 */
export function groupFingerprint(base64url: string, bytes = 32): string {
  const binary = atob(base64url.replaceAll('-', '+').replaceAll('_', '/'));
  const hex = [...binary.slice(0, bytes)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  return (hex.toUpperCase().match(/.{1,4}/g) ?? []).join(' ');
}
