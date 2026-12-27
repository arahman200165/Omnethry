import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import {
  FileDeclaration,
  fileName,
  FileOverview,
  fileType,
  FileType,
  maximumFiles,
  QuarantinedFile,
  refusal,
  sizeParts,
} from '@omnethry/contracts/files';
import { API_CLIENT } from './api-client';
import { ApiError, call, describe, Message } from './api';
import { translate } from './i18n';
import { Session } from './session';

/** A file picked here, which nothing has read yet. */
export interface Chosen {
  id: string;
  file: File;
  type: FileType;
  name: string;
}

/** A file as it will be declared to the host, with the bytes that will follow. */
export interface Prepared {
  declaration: FileDeclaration;
  blob: Blob;
}

export interface Upload {
  recordId: string;
  prepared: Prepared;
  state: 'queued' | 'uploading' | 'checking' | 'failed';
  sent: number;
  failure?: Message;
}

/** Files a drop or a paste carries, if any. */
export const carried = (data: DataTransfer | null): File[] => [...(data?.files ?? [])];

export const sizeText = (bytes: number): string => {
  const { unit, value } = sizeParts(bytes);
  return translate(`file.size.${unit}`, { value });
};

/** Sorts what was picked into what can be attached and why the rest cannot. */
export function choose(files: Iterable<File>, already: number): { chosen: Chosen[]; refused: Message[] } {
  const chosen: Chosen[] = [];
  const refused: Message[] = [];
  for (const file of files) {
    const problem = refusal(file.name, file.type, file.size);
    if (problem) {
      refused.push({ key: `file.refused.${problem}`, values: { name: file.name } });
    } else if (already + chosen.length >= maximumFiles) {
      refused.push({ key: 'file.refused.tooMany' });
      break;
    } else {
      const type = fileType(file.name, file.type)!;
      chosen.push({ id: crypto.randomUUID(), file, type, name: fileName(file.name, type) });
    }
  }

  return { chosen, refused };
}

/** Where the host keeps files, and how much room there is. */
@Injectable({ providedIn: 'root' })
export class Files {
  private readonly client = inject(API_CLIENT);
  private readonly session = inject(Session);

  overview(): Promise<FileOverview> {
    return call(this.client.GET('/api/v1/files'));
  }

  quarantine(): Promise<QuarantinedFile[]> {
    return call(this.client.GET('/api/v1/files/quarantine')).then((list) => list.items);
  }

  /** Adds files to a record that exists, and sends them. */
  async add(recordId: string, prepared: Prepared[]): Promise<void> {
    const files = prepared.map((each) => each.declaration);
    await this.session.command('attachment.add', { files }, { subjectId: recordId });
  }
}

/**
 * Sends the bytes of declared files, one at a time. They are held in memory only: a lock pauses
 * them, and signing out or closing the page drops them, leaving the file waiting on its record.
 */
@Injectable({ providedIn: 'root' })
export class Uploads {
  private readonly client = inject(API_CLIENT);
  private readonly session = inject(Session);
  private readonly held = signal<ReadonlyMap<string, Upload>>(new Map());
  private running = false;

  readonly all = this.held.asReadonly();
  /** How many are on their way. */
  readonly active = computed(() => [...this.held().values()].filter((upload) => upload.state !== 'failed').length);

  constructor() {
    effect(() => {
      if (this.session.signOuts() > 0) untracked(() => this.held.set(new Map()));
    });
    effect(() => {
      const view = this.session.view();
      if (view === 'setup') untracked(() => this.held.set(new Map()));
      // What a lock interrupted carries on.
      if (view === 'shell') {
        untracked(() => {
          for (const [id, upload] of this.held()) if (upload.state === 'failed') this.retry(id);
        });
      }
    });

    const warn = (event: BeforeUnloadEvent) => {
      if (this.held().size) event.preventDefault();
    };
    addEventListener('beforeunload', warn);
    inject(DestroyRef).onDestroy(() => removeEventListener('beforeunload', warn));
  }

  send(recordId: string, prepared: Prepared[]): void {
    this.held.update((held) => {
      const next = new Map(held);
      for (const each of prepared)
        next.set(each.declaration.id, { recordId, prepared: each, state: 'queued', sent: 0 });
      return next;
    });
    void this.run();
  }

  retry(id: string): void {
    this.patch(id, { state: 'queued', failure: undefined });
    void this.run();
  }

  forget(id: string): void {
    this.held.update((held) => {
      const next = new Map(held);
      next.delete(id);
      return next;
    });
  }

  private patch(id: string, change: Partial<Upload>): void {
    this.held.update((held) => {
      const upload = held.get(id);
      return upload ? new Map(held).set(id, { ...upload, ...change }) : held;
    });
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const next = [...this.held()].find(([, upload]) => upload.state === 'queued');
        if (!next) return;
        const [id, upload] = next;
        try {
          // Loaded when there is something to send, so that signing in does not wait for it.
          const { transfer } = await import('./file-bytes');
          await transfer(
            this.client,
            () => this.session.report()?.epoch ?? '',
            upload.prepared,
            (change) => this.patch(id, change),
          );
          this.forget(id);
        } catch (error) {
          // Gone from the record, or the record from the Library: there is nothing left to finish.
          if (error instanceof ApiError && (error.status === 404 || error.code === 'file.removed')) this.forget(id);
          else this.patch(id, { state: 'failed', failure: describe(error) });
        }
      }
    } finally {
      this.running = false;
    }
  }
}
