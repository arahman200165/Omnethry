import { HostLink, type LinkEvents } from '../src/device/link';
import { native, type StagedFile } from '../src/device/native';
import { store } from '../src/device/store';
import { vault, type Pairing } from '../src/device/vault';
import { queue } from '../src/queue/queue';
import { uploads } from '../src/queue/uploads';
import { epoch, host, installationId, phoneId, pin } from '../test-support/fakes';

const pairing: Pairing = {
  deviceId: phoneId,
  refreshToken: 'refresh-0',
  pin,
  addresses: ['192.168.0.10:5443'],
  installationId,
  epoch,
};
const recordId = '0192f000-0000-7000-8000-0000000000cc';
const uploadId = '0192f000-0000-7000-8000-0000000000dd';

const events = (): LinkEvents => ({
  load: vault.pairing,
  save: vault.savePairing,
  unpaired: jest.fn(),
  revoked: jest.fn(),
  askPassword: async () => false,
});
const linked = () => new HostLink(native, pairing, events());

const photo = (name = 'synthetic.jpg') => native.stageFile(host.file(name), 'synthetic-key');
const commands = () => host.sent.filter((request) => request.path === '/api/v1/commands');
const reservations = () => host.sent.filter((request) => request.path === '/api/v1/uploads');
const completions = () => host.sent.filter((request) => request.path.endsWith('/complete'));
const problem = (status: number, code: string) => () => [status, { code }] as [number, unknown];

let now = Date.parse('2026-06-01T12:00:00Z');
beforeEach(async () => {
  host.paired();
  await store.check();
  now = Date.parse('2026-06-01T12:00:00Z');
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  jest.spyOn(Math, 'random').mockReturnValue(0.5);
  host.routes['POST /api/v1/commands'] = () => [200, {}];
  host.routes['POST /api/v1/uploads'] = () => [
    200,
    { state: 'pending', uploadId, partBytes: 4 * 1024 * 1024, parts: [] },
  ];
  host.routes[`POST /api/v1/uploads/${uploadId}/complete`] = () => [200, {}];
});
afterEach(() => jest.restoreAllMocks());

const capture = async (text = '', files?: StagedFile[]) =>
  queue.add({ text, source: 'android', files: files ?? [await photo()] }, pairing);

describe('a capture with files', () => {
  it('declares them, is titled for them when nothing was written, and sends them after it', async () => {
    const file = await photo();
    const id = await capture('', [file]);

    const [item] = await queue.list();
    expect(item.payload.title).toBe('Photo');
    expect(item.payload.files).toEqual([
      { id: file.id, name: 'synthetic.jpg', contentType: 'image/jpeg', bytes: 2048, digest: file.digest },
    ]);
    expect(await queue.count()).toBe(1);

    await queue.drain(linked());

    expect(commands()).toHaveLength(1);
    expect(reservations()[0].body).toEqual({ attachmentId: file.id, bytes: 2048, digest: file.digest });
    expect(host.sentFiles).toEqual([
      expect.objectContaining({
        staged: file.id,
        url: `https://192.168.0.10:5443/api/v1/uploads/${uploadId}/parts/`,
        headers: expect.objectContaining({ 'If-Omnethry-Epoch': epoch }),
      }),
    ]);
    expect(completions()).toHaveLength(1);
    expect(await uploads.list()).toEqual([]);
    expect(host.staged.size).toBe(0);
    expect(id).toBeTruthy();
    expect(native.stopUploadNotice).toHaveBeenCalled();
  });

  it('keeps the files back until the capture is stored', async () => {
    await capture('With words');
    host.routes['POST /api/v1/commands'] = () => [503, {}];

    await queue.drain(linked());

    expect(reservations()).toEqual([]);
    expect(await uploads.list()).toHaveLength(1);
    expect(await queue.count()).toBe(1);
  });

  it('counts a record still waiting for its files once', async () => {
    await capture('', [await photo('one.jpg'), await photo('two.jpg')]);
    host.routes['POST /api/v1/uploads'] = problem(507, 'files.disk_reserve');

    await queue.drain(linked());

    expect(await queue.list()).toEqual([]);
    expect(await uploads.list()).toHaveLength(2);
    expect(await queue.count()).toBe(1);
  });

  it('waits for room on the computer without counting it against the file', async () => {
    await capture();
    host.routes['POST /api/v1/uploads'] = problem(507, 'files.disk_reserve');

    for (let attempt = 0; attempt < 8; attempt++) {
      await queue.drain(linked());
      now += 10 * 60_000;
    }

    const [item] = await uploads.list();
    expect(item).toMatchObject({ state: 'pending', attempts: 0 });
  });

  it('tries damaged parts again, and stops by itself after too many failures', async () => {
    await capture();
    host.uploadReply = { status: 400, body: JSON.stringify({ code: 'upload.digest_mismatch' }) };

    for (let attempt = 0; attempt < 5; attempt++) {
      await queue.drain(linked());
      now += 10 * 60_000;
    }

    const [item] = await uploads.list();
    expect(item).toMatchObject({ state: 'paused', attempts: 5 });

    host.uploadReply = { status: 204, body: '' };
    await uploads.retry(item.id);
    await queue.drain(linked());
    expect(await uploads.list()).toEqual([]);
  });

  it('keeps a refused file for the owner to see, and forgets one they removed elsewhere', async () => {
    await capture();
    host.uploadReply = { status: 409, body: JSON.stringify({ code: 'upload.part_conflict' }) };
    await queue.drain(linked());
    expect((await uploads.list())[0].state).toBe('review');

    await uploads.retry((await uploads.list())[0].id);
    host.routes['POST /api/v1/uploads'] = problem(410, 'file.removed');
    await queue.drain(linked());
    expect(await uploads.list()).toEqual([]);
    expect(host.staged.size).toBe(0);
  });

  it('does not send a file the computer already has', async () => {
    await capture();
    host.routes['POST /api/v1/uploads'] = () => [200, { state: 'ready' }];

    await queue.drain(linked());

    expect(host.sentFiles).toEqual([]);
    expect(await uploads.list()).toEqual([]);
  });

  it('is given new file identities when sent again as a new capture', async () => {
    const file = await photo();
    const id = await capture('', [file]);
    host.routes['POST /api/v1/commands'] = problem(409, 'command.conflict');
    await queue.drain(linked());

    await queue.resubmit(id, pairing, true);

    const [item] = await queue.list();
    const [upload] = await uploads.list();
    expect(item.id).not.toBe(id);
    expect(upload.recordId).toBe(item.id);
    expect(upload.id).not.toBe(file.id);
    expect(item.payload.files![0].id).toBe(upload.id);
    // The encrypted copy is the one already made.
    expect(upload.staged).toBe(file.id);
  });

  it('takes its files with it when discarded', async () => {
    const id = await capture();

    await queue.discard(id);

    expect(await uploads.list()).toEqual([]);
    expect(host.staged.size).toBe(0);
  });

  it('keeps them through the end of a pairing, and loses them with the store', async () => {
    await capture();

    expect(await queue.hold()).toBe(1);
    expect((await uploads.list())[0].state).toBe('held');

    await store.destroy();
    expect(host.staged.size).toBe(0);
  });
});

describe('a file added to a record the computer has', () => {
  it('is queued only once the computer has taken the change', async () => {
    const file = await photo();

    await expect(
      uploads.declare(recordId, [file], pairing, () => Promise.reject(new Error('refused'))),
    ).rejects.toThrow();
    // Still staged, so that the owner can try again.
    expect(await uploads.list()).toEqual([]);
    expect(host.staged.size).toBe(1);

    await uploads.declare(recordId, [file], pairing, async () => undefined);
    expect((await uploads.list())[0]).toMatchObject({ recordId, state: 'pending' });
    await queue.drain(linked());
    expect(completions()).toHaveLength(1);
  });
});
