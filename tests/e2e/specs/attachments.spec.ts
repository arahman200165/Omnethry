import { expect, test, type Page } from '@playwright/test';
import { deflateSync } from 'node:zlib';
import { expectNoViolations, watchConsole } from '../owner.ts';

// Later tests look at what earlier ones attached.
test.describe.configure({ mode: 'serial' });

const composer = (page: Page) => page.getByRole('dialog', { name: 'New capture' });
const rows = (page: Page) => page.locator('ul.records > li');
const row = (page: Page, title: string) => rows(page).filter({ hasText: title });
const files = (page: Page) => page.locator('app-record-files');
const file = (page: Page, name: string) => files(page).locator('li').filter({ hasText: name });

/** Where screenshots go when someone wants to look. Unset, none are taken. */
async function look(page: Page, name: string): Promise<void> {
  const folder = process.env['SCREENSHOTS'];
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true });
}

function crc(data: Buffer): number {
  let value = 0xffffffff;
  for (const byte of data) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return ~value >>> 0;
}

/** A square of one colour. */
function png(colour: [number, number, number]): Buffer {
  const size = 48;
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => colour).flat())]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: size }, () => line)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function pdf(): Buffer {
  const content = 'BT /F1 24 Tf 72 700 Td (Synthetic page) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let text = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const at = text.length;
    text += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  text += offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('');
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(text, 'latin1');
}

/** A JPEG the browser drew, with a made-up latitude written into it. */
async function placedJpeg(page: Page): Promise<Buffer> {
  const drawn = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    canvas.getContext('2d')!.fillRect(4, 4, 24, 24);
    return canvas.toDataURL('image/jpeg').split(',')[1]!;
  });
  // A TIFF block: one directory pointing to a location directory holding the latitude 51, 30, 7.
  const tiff = Buffer.alloc(80);
  tiff.write('MM\0*', 0, 'latin1');
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x8825, 10);
  tiff.writeUInt16BE(4, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt32BE(26, 18);
  tiff.writeUInt16BE(1, 26);
  tiff.writeUInt16BE(2, 28);
  tiff.writeUInt16BE(5, 30);
  tiff.writeUInt32BE(3, 32);
  tiff.writeUInt32BE(44, 36);
  [51, 1, 30, 1, 7, 1].forEach((value, i) => tiff.writeUInt32BE(value, 44 + i * 4));
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const jpeg = Buffer.from(drawn, 'base64');
  const length = Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 0xff]);
  return Buffer.concat([jpeg.subarray(0, 2), length, body, jpeg.subarray(2)]);
}

const latitude = Buffer.from([0, 0, 0, 51, 0, 0, 0, 1, 0, 0, 0, 30]);

const asPng = (name: string, colour: [number, number, number]) => ({
  name,
  mimeType: 'image/png',
  buffer: png(colour),
});

async function openRecord(page: Page, title: string): Promise<void> {
  // Within the app where it is already open, because loading a page again drops unsent bytes.
  if (page.url() === 'about:blank') await page.goto('/inbox');
  else await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Inbox' }).click();
  await row(page, title).first().getByRole('link').click();
  await expect(files(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('captures files without a word, and keeps the picture free of where it was taken', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/inbox');
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await composer(page)
    .getByLabel('Add files')
    .setInputFiles([
      { name: 'synthetic-placed.jpg', mimeType: 'image/jpeg', buffer: await placedJpeg(page) },
      { name: 'synthetic-statement.pdf', mimeType: 'application/pdf', buffer: pdf() },
    ]);
  await expect(composer(page).getByLabel('Remove location from pictures')).toBeChecked();
  await expect(composer(page).getByRole('listitem')).toHaveCount(2);
  await look(page, 'files-capture');
  await expectNoViolations(page, 'capture with files');
  await composer(page).getByRole('button', { name: 'Save' }).click();
  await expect(composer(page)).toHaveCount(0);

  await row(page, 'Photo').getByRole('link').click();
  await expect(file(page, 'synthetic-placed.jpg').getByRole('link', { name: 'Open' })).toBeVisible();
  await expect(file(page, 'synthetic-statement.pdf').getByRole('link', { name: 'Open' })).toBeVisible();
  await expect(row(page, 'Photo')).toContainText('2 files');
  await expect(row(page, 'Photo').locator('img.thumbnail')).toBeVisible();
  await expect(file(page, 'synthetic-placed.jpg').locator('img')).toHaveJSProperty('complete', true);
  await look(page, 'files-record');
  await expectNoViolations(page, 'record with files');

  const address = await file(page, 'synthetic-placed.jpg').getByRole('link', { name: 'Open' }).getAttribute('href');
  const stored = await (await page.request.get(address!)).body();
  expect(stored.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  expect(stored.includes(latitude)).toBe(false);

  // A PDF opens in a tab of its own, shown by the browser and not saved.
  const pdfAddress = await file(page, 'synthetic-statement.pdf').getByRole('link', { name: 'Open' });
  const reply = await page.request.get((await pdfAddress.getAttribute('href'))!);
  expect(reply.headers()['content-type']).toBe('application/pdf');
  expect(reply.headers()['content-disposition']).toMatch(/^inline/);
  const tab = page.waitForEvent('popup');
  await pdfAddress.click();
  await (await tab).close();
  expect(problems).toEqual([]);
});

test('takes files dropped on the window or pasted into a capture', async ({ page }) => {
  await page.goto('/today');
  const dropped = await page.evaluateHandle(
    (bytes) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], 'synthetic-dropped.png', { type: 'image/png' }));
      return data;
    },
    [...png([200, 40, 40])],
  );
  await page.dispatchEvent('main', 'dragover', { dataTransfer: dropped });
  await page.dispatchEvent('main', 'drop', { dataTransfer: dropped });
  await expect(composer(page)).toBeVisible();
  await expect(composer(page).getByText('synthetic-dropped.png')).toBeVisible();

  await composer(page)
    .getByLabel('Text or link')
    .evaluate(
      (area, bytes) => {
        const data = new DataTransfer();
        data.items.add(new File([new Uint8Array(bytes)], 'synthetic-pasted.png', { type: 'image/png' }));
        area.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      },
      [...png([40, 200, 40])],
    );
  await expect(composer(page).getByRole('listitem')).toHaveCount(2);

  await composer(page)
    .getByLabel('Add files')
    .setInputFiles({ name: 'synthetic.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic') });
  await expect(composer(page).getByText('synthetic.txt is not a JPEG, PNG or PDF file.')).toBeVisible();
  await composer(page).getByLabel('Text or link').fill('Synthetic dropped and pasted');
  await composer(page).getByRole('button', { name: 'Save' }).click();
  await expect(composer(page)).toHaveCount(0);

  await openRecord(page, 'Synthetic dropped and pasted');
  await expect(files(page).getByRole('link', { name: 'Open' })).toHaveCount(2);
});

test('removes a file and puts it back', async ({ page }) => {
  await openRecord(page, 'Synthetic dropped and pasted');
  await file(page, 'synthetic-dropped.png').getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('app-undo-bar').getByRole('status')).toHaveText('File removed');
  await expect(files(page).getByRole('link', { name: 'Open' })).toHaveCount(1);

  await files(page).getByText('Removed files (1)').click();
  await look(page, 'files-removed');
  await files(page).getByRole('button', { name: 'Put back' }).click();
  await expect(files(page).getByRole('link', { name: 'Open' })).toHaveCount(2);
});

test('says what went wrong with an upload, and finishes it when asked', async ({ page }) => {
  await openRecord(page, 'Synthetic dropped and pasted');
  await page.route('**/api/v1/uploads/*/parts/*', (route) => route.abort());
  await files(page)
    .getByLabel('Add files')
    .setInputFiles(asPng('synthetic-late.png', [40, 40, 200]));
  const late = file(page, 'synthetic-late.png');
  await expect(late.getByRole('alert')).toContainText('Cannot reach the host');
  await look(page, 'files-failed');
  await expectNoViolations(page, 'a failed upload');

  // After a reload the page no longer holds the bytes, and asks for the same file.
  await page.unroute('**/api/v1/uploads/*/parts/*');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.reload();
  await expect(late).toContainText('Waiting for the file');
  await late.locator('input[type=file]').setInputFiles(asPng('synthetic-late.png', [99, 99, 99]));
  await expect(files(page).getByText('That is a different file.')).toBeVisible();
  await late.locator('input[type=file]').setInputFiles(asPng('synthetic-late.png', [40, 40, 200]));
  await expect(late.getByRole('link', { name: 'Open' })).toBeVisible();
});

test('holds back a file that is not what it says, until it is deleted', async ({ page }) => {
  await openRecord(page, 'Synthetic dropped and pasted');
  await files(page)
    .getByLabel('Add files')
    .setInputFiles({ name: 'synthetic-wrong.png', mimeType: 'image/png', buffer: Buffer.from('<html></html>') });
  const wrong = file(page, 'synthetic-wrong.png');
  await expect(wrong).toContainText('Held back');
  await expect(wrong).toContainText('Its contents do not match its type.');
  await expect(wrong.getByRole('link', { name: 'Open' })).toHaveCount(0);
  await look(page, 'files-quarantined-record');

  await page.goto('/more/files');
  const held = page.getByRole('region', { name: 'Quarantine' });
  await expect(held).toContainText('synthetic-wrong.png');
  await look(page, 'files-page');
  await expectNoViolations(page, 'files page with a quarantined file');
  await held.getByRole('button', { name: 'Delete for good' }).click();
  await held.getByRole('button', { name: 'Delete for good' }).click();
  await expect(held).toContainText('No files are held back.');
});

test('keeps the storage limit the owner sets', async ({ page }) => {
  await page.goto('/more/files');
  const cap = page.getByLabel('Most space files may use, in GB');
  await expect(cap).toHaveValue('50');
  await cap.fill('0');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Enter a whole number of GB')).toBeVisible();
  await cap.fill('20');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('app-undo-bar').getByRole('status')).toHaveText('Storage settings saved');
  await page.reload();
  await expect(cap).toHaveValue('20');

  await page.goto('/more/files?dir=rtl');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await look(page, 'files-page-rtl');
  await page.setViewportSize({ width: 390, height: 844 });
  await openRecord(page, 'Synthetic dropped and pasted');
  await look(page, 'files-narrow');
});

test('finds records by having a file, and hides files while locked', async ({ page }) => {
  await page.goto('/library/search');
  await page.getByRole('searchbox', { name: 'Search your records' }).fill('statement');
  const results = page.locator('app-search-page ul.results > li');
  await expect(results).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Search your records' }).fill('');
  await page.getByText('Filters and layout').click();
  await page.getByLabel('Add a filter').selectOption({ label: 'Has file' });
  await page.getByLabel('PDF').check();
  await expect(results).toHaveCount(1);
  await look(page, 'files-search');

  await openRecord(page, 'Photo');
  const address = await files(page).getByRole('link', { name: 'Open' }).first().getAttribute('href');
  expect((await page.request.get(address!)).status()).toBe(200);
  await page.getByRole('button', { name: 'Lock' }).click();
  await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible();
  // The page hides its content at once, and the host hears of the lock a moment later.
  await expect.poll(async () => (await page.request.get(address!)).status()).toBe(423);
  await expect(page.locator('app-record-files')).toHaveCount(0);
});
