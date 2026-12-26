/** What the computer offers a phone: where it is, which key it must have, and a one-use code. */
export interface Invitation {
  addresses: string[];
  pin: string;
  code: string;
}

const prefix = 'omnethry-pair:1:';
const defaultPort = 5443;

/** `host:port` as typed or read from a code, or nothing if it is not one. */
export function parseAddress(text: string): { host: string; port: number; address: string } | null {
  const match = /^(?:https:\/\/)?([A-Za-z0-9._-]+)(?::(\d{1,5}))?\/?$/.exec(text.trim());
  if (!match) return null;
  const host = match[1].toLowerCase();
  const port = match[2] ? Number(match[2]) : defaultPort;
  return port > 0 && port <= 65535 ? { host, port, address: `${host}:${port}` } : null;
}

/** The content of a pairing QR code, or nothing if it is some other code. */
export function readInvitation(text: string): Invitation | null {
  if (!text.startsWith(prefix)) return null;
  try {
    const base64 = text.slice(prefix.length).replaceAll('-', '+').replaceAll('_', '/');
    const data = JSON.parse(atob(base64)) as { a?: unknown; f?: unknown; c?: unknown };
    if (typeof data.f !== 'string' || typeof data.c !== 'string' || !Array.isArray(data.a)) return null;

    const addresses = data.a.flatMap((value) => {
      const parsed = typeof value === 'string' ? parseAddress(value) : null;
      return parsed ? [parsed.address] : [];
    });
    return addresses.length > 0 ? { addresses, pin: data.f, code: data.c } : null;
  } catch {
    return null;
  }
}

/** As the host reads a typed code, so that the signature covers the same text. */
export const normalizeCode = (code: string) =>
  code.toUpperCase().replaceAll(/[-\s]/g, '').replaceAll('O', '0').replaceAll(/[IL]/g, '1');

/** The part of a fingerprint people compare: hex in groups of four, as the computer shows it. */
export function shortFingerprint(pin: string): string {
  const binary = atob(pin.replaceAll('-', '+').replaceAll('_', '/'));
  const hex = [...binary.slice(0, 8)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  return (hex.toUpperCase().match(/.{1,4}/g) ?? []).join(' ');
}
