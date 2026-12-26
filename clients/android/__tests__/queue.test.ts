import { HostLink, type LinkEvents } from '../src/device/link';
import { native } from '../src/device/native';
import { store } from '../src/device/store';
import { vault, type Pairing } from '../src/device/vault';
import { longestText, queue } from '../src/queue/queue';
import { epoch, host, installationId, phoneId, pin, type Sent } from '../test-support/fakes';

const pairing: Pairing = {
  deviceId: phoneId,
  refreshToken: 'refresh-0',
  pin,
  addresses: ['192.168.0.10:5443'],
  installationId,
  epoch,
};
const restored = '0192f000-0000-7000-8000-0000000000ff';

const events = (): LinkEvents => ({
  load: vault.pairing,
  save: vault.savePairing,
  unpaired: jest.fn(),
  revoked: jest.fn(),
  askPassword: async () => false,
});
const linked = (changes: Partial<Pairing> = {}) => new HostLink(native, { ...pairing, ...changes }, events());

const add = (text = 'A synthetic thought') => queue.add({ text, source: 'android' }, pairing);
const only = async () => {
  const items = await queue.list();
  expect(items).toHaveLength(1);
  return items[0];
};
const commands = () => host.sent.filter((request) => request.path === '/api/v1/commands');
const answer = (status: number, body: unknown = {}) => {
  host.routes['POST /api/v1/commands'] = () => [status, body];
};
/** The host gets the request and its reply never arrives. */
const loseTheReply = () => {
  host.routes['POST /api/v1/commands'] = () => {
    throw Object.assign(new Error('unreachable'), { code: 'unreachable' });
  };
};

let now = Date.parse('2026-06-01T12:00:00Z');
beforeEach(async () => {
  host.paired();
  await store.check();
  now = Date.parse('2026-06-01T12:00:00Z');
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  jest.spyOn(Math, 'random').mockReturnValue(0.5);
});
afterEach(() => jest.restoreAllMocks());

describe('a capture on the phone', () => {
  it('keeps its command, times, text, installation and history', async () => {
    const id = await add('Line one\nLine two');

    const item = await only();
    expect(item).toMatchObject({ id, installationId, epoch, state: 'pending', attempts: 0, uncertain: false });
    expect(item.commandId).not.toBe(id);
    expect(item.payload).toEqual({
      text: 'Line one\nLine two',
      source: 'android',
      capturedAt: item.occurredAt,
      sourceTitle: null,
      sourceApp: null,
    });
  });

  it('is refused when empty or too long, and long titles are cut rather than refused', async () => {
    await expect(add('   \n ')).rejects.toThrow();
    await expect(add('x'.repeat(longestText + 1))).rejects.toThrow();
    expect(await queue.count()).toBe(0);

    await queue.add(
      { text: 'Shared', source: 'androidShare', sourceTitle: `${'t'.repeat(499)}😀`, sourceApp: 'a'.repeat(200) },
      pairing,
    );
    const { payload } = await only();
    expect(payload.sourceTitle).toBe('t'.repeat(499));
    expect(payload.sourceApp).toHaveLength(100);
  });

  it('cannot be kept once the phone has let go of its data', async () => {
    await store.destroy();

    await expect(add()).rejects.toThrow();
  });
});

describe('sending', () => {
  it('sends exactly what was kept, then forgets it', async () => {
    const id = await add();
    const item = await only();
    answer(200);

    await queue.drain(linked());

    expect(commands()[0].body).toEqual({
      type: 'capture.create',
      version: 1,
      commandId: item.commandId,
      epoch,
      subjectId: id,
      occurredAt: item.occurredAt,
      payload: item.payload,
    });
    expect(await queue.count()).toBe(0);
    expect(queue.wasStored(id)).toBe(true);
  });

  it('asks for the receipt after a lost reply, and does not send again', async () => {
    await add();
    const { commandId } = await only();
    loseTheReply();
    await queue.drain(linked());
    expect(await only()).toMatchObject({ state: 'pending', uncertain: true });

    host.sent = [];
    host.routes[`GET /api/v1/commands/${commandId}`] = () => [200, { commandId }];
    await queue.drain(linked());

    expect(commands()).toEqual([]);
    expect(host.sent.find((request) => request.method === 'GET')!.headers['if-omnethry-epoch']).toBe(epoch);
    expect(await queue.count()).toBe(0);
  });

  it('sends the same command again when the computer has no receipt for it', async () => {
    await add();
    const { commandId } = await only();
    loseTheReply();
    await queue.drain(linked());

    host.sent = [];
    host.routes[`GET /api/v1/commands/${commandId}`] = () => [404, { code: 'receipt.unavailable' }];
    answer(200);
    await queue.drain(linked());

    expect(commands().map((request) => request.body.commandId)).toEqual([commandId]);
    expect(await queue.count()).toBe(0);
  });

  it('waits and backs off when the computer fails, then pauses', async () => {
    await add();
    answer(500);
    const link = linked();
    host.routes[`GET /api/v1/commands/${(await only()).commandId}`] = () => [404, { code: 'receipt.unavailable' }];

    const delays: number[] = [];
    for (let attempt = 1; attempt <= 5; attempt++) {
      await queue.drain(link);
      const item = await only();
      expect(item.attempts).toBe(attempt);
      delays.push(item.nextTryAt - now);
      // Not again before its time.
      await queue.drain(link);
      expect(commands()).toHaveLength(attempt);
      now = item.nextTryAt;
    }

    expect(delays).toEqual([5_000, 10_000, 20_000, 40_000, 80_000]);
    expect(await only()).toMatchObject({ state: 'paused' });
    await queue.drain(link);
    expect(commands()).toHaveLength(5);

    const { id, commandId } = await only();
    await queue.retry(id);
    answer(200);
    await queue.drain(link);
    expect(commands()[5].body.commandId).toBe(commandId);
    expect(await queue.count()).toBe(0);
  });

  it('waits at least as long as the computer asks', async () => {
    await add();
    answer(429, { code: 'rate_limited', retryAfterSeconds: 120 });

    await queue.drain(linked());

    expect((await only()).nextTryAt - now).toBe(120_000);
  });

  it('does not count the computer being away against a capture', async () => {
    await add('first');
    await add('second');
    host.failure = 'unreachable';

    await queue.drain(linked());

    expect(await queue.list()).toMatchObject([
      { state: 'pending', attempts: 0 },
      { state: 'pending', attempts: 0 },
    ]);
  });

  it('sends oldest first, one at a time', async () => {
    await add('first');
    await add('second');
    answer(200);
    const link = linked();

    await Promise.all([queue.drain(link), queue.drain(link)]);

    expect(commands().map((request) => (request.body.payload as { text: string }).text)).toEqual(['first', 'second']);
  });

  it('leaves alone what was discarded while others were being sent', async () => {
    await add('first');
    const second = await add('second');
    host.routes['POST /api/v1/commands'] = () => {
      void queue.discard(second);
      return [200, {}];
    };

    await queue.drain(linked());

    expect(commands()).toHaveLength(1);
    expect(await queue.count()).toBe(0);
  });
});

describe('what needs the owner', () => {
  it('never moves a capture to a newer history by itself', async () => {
    const id = await add();
    const before = await only();
    answer(200);
    const after = linked({ epoch: restored });

    await queue.drain(after);
    expect(commands()).toEqual([]);
    expect(await only()).toMatchObject({ state: 'review', reason: 'epoch', epoch, commandId: before.commandId });

    now += 1_000;
    expect(await queue.resubmit(id, after.pairing)).toBe(true);
    const again = await only();
    expect(again).toMatchObject({ id, state: 'pending', epoch: restored, payload: before.payload });
    expect(again.commandId).not.toBe(before.commandId);
    await queue.drain(after);
    expect(commands()[0].body).toMatchObject({ epoch: restored, subjectId: id, commandId: again.commandId });
  });

  it.each([
    [409, 'command.expired', 'expired'],
    [409, 'epoch_mismatch', 'epoch'],
    [409, 'record.id_in_use', 'conflict'],
    [422, 'request.invalid_fields', 'rejected'],
  ])('holds back a capture refused with %i %s', async (status, code, reason) => {
    await add();
    answer(status, { code });

    await queue.drain(linked());
    await queue.drain(linked());

    expect(commands()).toHaveLength(1);
    expect(await only()).toMatchObject({ state: 'review', reason });
  });

  it('can send what was refused as something new', async () => {
    const id = await add();
    answer(409, { code: 'record.id_in_use' });
    await queue.drain(linked());

    await queue.resubmit(id, pairing, true);

    expect((await only()).id).not.toBe(id);
  });

  it('never goes to another installation, even when asked', async () => {
    const id = await add();
    answer(200);
    const other = linked({ installationId: restored });

    await queue.drain(other);

    expect(commands()).toEqual([]);
    expect(await only()).toMatchObject({ state: 'review', reason: 'installation' });
    expect(await queue.resubmit(id, other.pairing)).toBe(false);
    expect(await only()).toMatchObject({ state: 'review', installationId });
  });

  it('is not sent by itself once a pairing has ended', async () => {
    await add();
    expect(await queue.hold()).toBe(1);
    answer(200);

    await queue.drain(linked());
    await queue.retry((await only()).id);
    await queue.drain(linked());

    expect(commands()).toEqual([]);
    expect(await only()).toMatchObject({ state: 'held' });
  });

  it.each([
    ['fails', 500, {}],
    ['is refused', 422, {}],
  ])('stays held when the pairing ends while it %s', async (_how, status, body) => {
    await add();
    host.routes['POST /api/v1/commands'] = (): [number, unknown] => {
      void queue.hold();
      return [status, body];
    };

    await queue.drain(linked());

    expect(await only()).toMatchObject({ state: 'held' });
  });
});

describe('telling the computer what is waiting', () => {
  const reports = () => host.sent.filter((request) => request.path === '/api/v1/device/status');

  it('sends the count with the history, and only when it changes', async () => {
    host.routes['POST /api/v1/device/status'] = () => [204];
    const link = linked();
    await add('first');
    await add('second');

    await queue.report(link);
    await queue.report(link);
    await queue.discard((await queue.list())[0].id);
    await queue.report(link);

    expect(reports().map((request) => request.body)).toEqual([{ pendingCaptures: 2 }, { pendingCaptures: 1 }]);
    expect(reports()[0].headers['if-omnethry-epoch']).toBe(epoch);
  });
});

describe('renewing the sign-in', () => {
  it('uses each refresh token once, however many links ask at once', async () => {
    const used: unknown[] = [];
    let issued = 0;
    host.routes['POST /api/v1/device/token'] = (request: Sent) => {
      used.push(request.body.refreshToken);
      issued++;
      return [200, { refreshToken: `refresh-${issued}`, accessToken: 'a', accessExpiresAt: '2030-01-01T00:00:00Z' }];
    };

    // The app and the background task, each with the pairing as it first read it.
    await Promise.all([linked().check(), linked().check()]);

    expect(used).toEqual(['refresh-0', 'refresh-1']);
    expect((await vault.pairing())!.refreshToken).toBe('refresh-2');
  });
});
