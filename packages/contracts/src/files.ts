// What the web and the phone agree on about files.
import type { components } from './schema';

export type AttachmentInfo = components['schemas']['AttachmentInfo'];
export type FileOverview = components['schemas']['FileOverview'];
export type UploadStatus = components['schemas']['UploadStatus'];
export type QuarantinedFile = components['schemas']['QuarantinedFile'];

export const fileTypes = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export type FileType = (typeof fileTypes)[number];

export const maximumFileBytes = 25 * 1024 * 1024;
export const maximumFiles = 10;

/** A file named before its bytes are sent. It travels inside a command, so the API contract has no type. */
export interface FileDeclaration {
  id: string;
  name: string;
  contentType: FileType;
  bytes: number;
  digest: string;
}

const extensions: Record<string, FileType> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  pdf: 'application/pdf',
};

/** The type a file claims to be, from what the device says or else its name. The host checks the bytes. */
export function fileType(name: string, declared: string | null | undefined): FileType | null {
  const type = declared?.toLowerCase();
  if ((fileTypes as readonly string[]).includes(type ?? '')) return type as FileType;
  if (type && type !== 'application/octet-stream') return null;
  return extensions[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? null;
}

/** Why a file cannot be attached, before any of it is read. */
export type FileRefusal = 'type' | 'empty' | 'tooLarge';

export function refusal(name: string, declared: string | null | undefined, bytes: number): FileRefusal | null {
  if (!fileType(name, declared)) return 'type';
  if (bytes === 0) return 'empty';
  return bytes > maximumFileBytes ? 'tooLarge' : null;
}

/** A name the host takes: no folders, no control characters, and not too long. */
export function fileName(name: string, type: FileType): string {
  const extension = type === 'image/jpeg' ? 'jpg' : type === 'image/png' ? 'png' : 'pdf';
  const cleaned = [...name]
    .filter((c) => c >= ' ' && c !== '\u007f')
    .join('')
    .replaceAll(/[\\/]/g, '_')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return `file.${extension}`;
  if (cleaned.length <= 255) return cleaned;

  const dot = cleaned.lastIndexOf('.');
  const end = dot > cleaned.length - 12 && dot > 0 ? cleaned.slice(dot) : '';
  return cleaned.slice(0, 255 - end.length) + end;
}

/** Sizes are shown in binary units, as the limits are set. */
export function sizeParts(bytes: number): { unit: 'bytes' | 'kib' | 'mib' | 'gib'; value: number } {
  if (bytes < 1024) return { unit: 'bytes', value: bytes };
  const units = ['kib', 'mib', 'gib'] as const;
  let value = bytes / 1024;
  let at = 0;
  while (value >= 1024 && at < units.length - 1) {
    value /= 1024;
    at++;
  }

  return { unit: units[at]!, value: value < 10 ? Math.round(value * 10) / 10 : Math.round(value) };
}
