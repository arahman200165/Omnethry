// Reading files and sending their bytes. Loaded only once there is a file.
import { ApiClient } from '@omnethry/contracts';
import { call } from './api';
import { Chosen, Prepared, Upload } from './files';
import { withoutLocation } from './location';

export async function sha256(bytes: BufferSource): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function prepare({ id, file, type, name }: Chosen, removeLocation: boolean): Promise<Prepared> {
  const original = new Uint8Array(await file.arrayBuffer());
  const bytes = removeLocation ? withoutLocation(original, type) : original;
  return {
    declaration: { id, name, contentType: type, bytes: bytes.length, digest: await sha256(bytes) },
    blob: bytes === original ? file : new Blob([bytes], { type }),
  };
}

/** Sends the parts the host does not have yet, and asks it to check and keep the file. */
export async function transfer(
  client: ApiClient,
  epoch: () => string,
  { declaration, blob }: Prepared,
  progress: (change: Partial<Upload>) => void,
): Promise<void> {
  const headers = () => ({ 'If-Omnethry-Epoch': epoch() });
  progress({ state: 'uploading', sent: 0 });

  const status = await call(
    client.POST('/api/v1/uploads', {
      body: { attachmentId: declaration.id, bytes: declaration.bytes, digest: declaration.digest },
      headers: headers(),
    }),
  );
  if (status.state !== 'pending') return;

  const upload = status.uploadId!;
  const size = status.partBytes!;
  for (let part = 1; (part - 1) * size < blob.size; part++) {
    const slice = blob.slice((part - 1) * size, part * size);
    if (!status.parts?.includes(part)) {
      await call(
        client.PUT('/api/v1/uploads/{id}/parts/{part}', {
          params: { path: { id: upload, part } },
          body: slice as never,
          // Sent as it is, not turned into JSON.
          bodySerializer: (body) => body as unknown as Blob,
          headers: {
            ...headers(),
            'Content-Type': 'application/octet-stream',
            'X-Omnethry-Part-Digest': await sha256(await slice.arrayBuffer()),
          },
        }),
      );
    }
    progress({ sent: Math.min(part * size, blob.size) });
  }

  progress({ state: 'checking' });
  await call(client.POST('/api/v1/uploads/{id}/complete', { params: { path: { id: upload } }, headers: headers() }));
}
