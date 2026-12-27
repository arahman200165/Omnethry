import { withoutLocation } from './location';

const text = (value: string) => [...value].map((c) => c.charCodeAt(0));
const u16 = (value: number) => [value >> 8, value & 0xff];
const u32 = (value: number) => [...u16(value >>> 16), ...u16(value & 0xffff)];

/** A big-endian TIFF block with one camera make and a location directory holding a latitude. */
function exif(): number[] {
  const make = 8 + 2 + 2 * 12 + 4;
  const gps = make + 6;
  const latitude = gps + 2 + 12 + 4;
  return [
    ...text('MM'),
    ...u16(42),
    ...u32(8),
    ...u16(2),
    // Make, as text kept elsewhere.
    ...u16(0x010f),
    ...u16(2),
    ...u32(6),
    ...u32(make),
    // Where the location directory is.
    ...u16(0x8825),
    ...u16(4),
    ...u32(1),
    ...u32(gps),
    ...u32(0),
    ...text('Synth\0'),
    ...u16(1),
    ...u16(2),
    ...u16(5),
    ...u32(3),
    ...u32(latitude),
    ...u32(0),
    ...u32(51),
    ...u32(1),
    ...u32(30),
    ...u32(1),
    ...u32(7),
    ...u32(1),
  ];
}

function jpeg(...segments: number[][]): Uint8Array<ArrayBuffer> {
  const marked = segments.flatMap((body) => [0xff, 0xe1, ...u16(body.length + 2), ...body]);
  return new Uint8Array([0xff, 0xd8, ...marked, 0xff, 0xd9]);
}

const has = (bytes: Uint8Array, value: number[]) => bytes.join(',').includes(value.join(','));
const latitude = [...u32(51), ...u32(1), ...u32(30)];

describe('withoutLocation', () => {
  it('empties the location in a JPEG and keeps everything else in place', () => {
    const original = jpeg([...text('Exif\0\0'), ...exif()]);
    const cleaned = withoutLocation(original, 'image/jpeg');

    expect(cleaned.length).toBe(original.length);
    expect(has(original, latitude)).toBe(true);
    expect(has(cleaned, latitude)).toBe(false);
    expect(has(cleaned, text('Synth'))).toBe(true);
  });

  it('blanks an XMP packet that names a place', () => {
    const header = 'http://ns.adobe.com/xap/1.0/\0';
    const cleaned = withoutLocation(jpeg(text(header + '<exif:GPSLatitude>51,30N')), 'image/jpeg');

    expect(has(cleaned, text('GPS'))).toBe(false);
    expect(has(cleaned, text(header))).toBe(true);
  });

  it('cuts off the film of a moving picture', () => {
    const still = jpeg();
    const moving = new Uint8Array([...still, ...u32(24), ...text('ftypmp42'), ...text('+51.5-000.1/')]);

    expect([...withoutLocation(moving, 'image/jpeg')]).toEqual([...still]);
  });

  it('empties the location in a PNG and corrects the checksum', () => {
    const block = exif();
    const png = new Uint8Array([
      0x89,
      ...text('PNG\r\n\u001a\n'),
      ...u32(block.length),
      ...text('eXIf'),
      ...block,
      ...u32(0),
    ]);
    const cleaned = withoutLocation(png, 'image/png');

    expect(cleaned.length).toBe(png.length);
    expect(has(cleaned, latitude)).toBe(false);
    expect([...cleaned.slice(-4)]).not.toEqual([0, 0, 0, 0]);
  });

  it('returns the same bytes when there is nothing to take out', () => {
    const plain = jpeg([...text('Exif\0\0'), ...text('MM'), ...u16(42), ...u32(8), ...u16(0), ...u32(0)]);

    expect(withoutLocation(plain, 'image/jpeg')).toBe(plain);
    expect(withoutLocation(plain, 'application/pdf')).toBe(plain);
  });

  it('does not run past the end of a cut-off file', () => {
    const cut = jpeg([...text('Exif\0\0'), ...exif()]).slice(0, 40);

    expect(() => withoutLocation(cut, 'image/jpeg')).not.toThrow();
  });
});
