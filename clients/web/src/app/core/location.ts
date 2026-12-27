// Takes where a picture was made out of it, without touching the picture itself. Everything is
// overwritten in place and nothing moves, so offsets that other parts of the file hold stay right.

/** The same bytes without any location, or the very array given when there was none. */
export function withoutLocation(bytes: Uint8Array<ArrayBuffer>, type: string): Uint8Array<ArrayBuffer> {
  if (type === 'image/jpeg') return jpeg(bytes);
  if (type === 'image/png') return png(bytes);
  return bytes;
}

const exifHeader = 'Exif\0\0';
const xmpHeaders = ['http://ns.adobe.com/xap/1.0/\0', 'http://ns.adobe.com/xmp/extension/\0'];
const gpsPointer = 0x8825;
/** Bytes in one value of each TIFF type. */
const typeSizes = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

function ascii(bytes: Uint8Array, from: number, text: string): boolean {
  if (from + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[from + i] !== text.charCodeAt(i)) return false;
  return true;
}

function indexOf(bytes: Uint8Array, text: string, from = 0, to = bytes.length): number {
  const first = text.charCodeAt(0);
  for (let at = bytes.indexOf(first, from); at >= 0 && at < to; at = bytes.indexOf(first, at + 1)) {
    if (ascii(bytes, at, text)) return at;
  }
  return -1;
}

/**
 * Every segment that could carry a location is looked for wherever it is, so that pictures tucked
 * inside this one, such as thumbnails and the extra images some cameras append, are cleaned too.
 */
function jpeg(original: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  if (original[0] !== 0xff || original[1] !== 0xd8) return original;
  const bytes = original.slice();
  let changed = false;

  for (let at = bytes.indexOf(0xff); at >= 0 && at + 4 < bytes.length; at = bytes.indexOf(0xff, at + 1)) {
    if (bytes[at + 1] !== 0xe1) continue;
    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
    const start = at + 4;
    const end = Math.min(at + 2 + length, bytes.length);
    if (ascii(bytes, start, exifHeader)) {
      changed = tiff(bytes.subarray(start + exifHeader.length, end)) || changed;
      continue;
    }

    const header = xmpHeaders.find((known) => ascii(bytes, start, known));
    if (header && indexOf(bytes, 'GPS', start + header.length, end) >= 0) {
      bytes.fill(0x20, start + header.length, end);
      changed = true;
    }
  }

  // A moving picture carries a film after the still one, and the film records the place itself.
  const film = indexOf(bytes, 'ftyp', 8);
  if (film >= 0 && bytes[film - 4] === 0 && bytes[film - 3] === 0 && bytes[film - 2] === 0) {
    return bytes.slice(0, film - 4);
  }

  return changed ? bytes : original;
}

function png(original: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  if (!ascii(original, 1, 'PNG')) return original;
  const bytes = original.slice();
  const view = new DataView(bytes.buffer);
  let changed = false;

  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at);
    const data = at + 8;
    const end = data + length;
    if (end + 4 > bytes.length) break;

    let touched = false;
    if (ascii(bytes, at + 4, 'eXIf')) {
      touched = tiff(bytes.subarray(data, end));
    } else if (['tEXt', 'zTXt', 'iTXt'].some((chunk) => ascii(bytes, at + 4, chunk))) {
      // Camera data copied into text, often compressed, so it cannot be searched for a place.
      const keyword = ['XML:com.adobe.xmp', 'Raw profile type'].find((known) => ascii(bytes, data, known));
      if (keyword) {
        bytes.fill(0x20, data + bytes.subarray(data, end).indexOf(0) + 1, end);
        // An uncompressed text chunk of spaces is valid; a compressed or international one is not.
        bytes.set(
          [...'tEXt'].map((c) => c.charCodeAt(0)),
          at + 4,
        );
        touched = true;
      }
    }

    if (touched) {
      view.setUint32(end, crc(bytes.subarray(at + 4, end)));
      changed = true;
    }
    at = end + 4;
  }

  return changed ? bytes : original;
}

/** Empties the location directory of a TIFF block, which is how Exif keeps it. */
function tiff(block: Uint8Array): boolean {
  const little = block[0] === 0x49 && block[1] === 0x49;
  if (!little && !(block[0] === 0x4d && block[1] === 0x4d)) return false;
  const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
  const fits = (at: number, size: number) => at >= 0 && at + size <= block.length;
  const short = (at: number) => view.getUint16(at, little);
  const long = (at: number) => view.getUint32(at, little);

  let changed = false;
  const seen = new Set<number>();
  let directory = fits(4, 4) ? long(4) : 0;
  while (directory && fits(directory, 2) && !seen.has(directory)) {
    seen.add(directory);
    const count = short(directory);
    for (let i = 0; i < count; i++) {
      const entry = directory + 2 + i * 12;
      if (!fits(entry, 12)) return changed;
      if (short(entry) === gpsPointer) changed = empty(long(entry + 8)) || changed;
    }
    const next = directory + 2 + count * 12;
    directory = fits(next, 4) ? long(next) : 0;
  }

  return changed;

  function empty(gps: number): boolean {
    if (!fits(gps, 2)) return false;
    const count = short(gps);
    if (!count) return false;
    for (let i = 0; i < count; i++) {
      const entry = gps + 2 + i * 12;
      if (!fits(entry, 12)) break;
      const size = (typeSizes[short(entry + 2)] ?? 1) * long(entry + 4);
      // Values too long for the entry are kept elsewhere in the block.
      if (size > 4) {
        const value = long(entry + 8);
        if (fits(value, 0)) block.fill(0, value, Math.min(value + size, block.length));
      }
      block.fill(0, entry, entry + 12);
    }
    view.setUint16(gps, 0, little);
    return true;
  }
}

function crc(data: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of data) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return ~value >>> 0;
}
