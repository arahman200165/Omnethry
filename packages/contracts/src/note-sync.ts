/**
 * Saves one note as it is typed, the same way in both clients. It never loses text: whatever it
 * cannot save stays in `current` until the owner saves it, keeps the other version or discards it.
 *
 * - Changes are saved shortly after typing stops, one request at a time.
 * - A request that gets no clear answer is repeated exactly, under the same command ID.
 * - After any failure nothing more is sent until the owner asks. Changes are never queued.
 * - A collision stops saving until the owner chooses.
 */

export interface NoteText {
  title: string;
  body: string;
}

export interface SavedNote extends NoteText {
  version: number;
}

export type NoteCommandType = 'note.create' | 'note.save' | 'note.save_version';

export interface NoteCommand {
  type: NoteCommandType;
  noteId: string;
  commandId: string;
  occurredAt: string;
  payload: Record<string, unknown>;
}

export interface NoteTransport {
  /** Throws an error carrying the host's `status` and `code`, with status 0 if it was not reached. */
  send(command: NoteCommand): Promise<{ contentVersion?: number | string | null }>;
  /** What the host has now, or null if it is not a note any more. */
  read(noteId: string): Promise<SavedNote | null>;
}

export type SaveState =
  /** The host has what is shown. */
  | 'saved'
  /** There are changes, and they will be sent shortly. */
  | 'pending'
  | 'saving'
  /** There are changes, and nothing will be sent until the owner saves. */
  | 'paused'
  /** The note changed elsewhere. */
  | 'conflict'
  /** The note cannot be saved as it is: trashed, converted, too long. */
  | 'blocked';

/** What is kept so that unsaved text survives the editor being closed. */
export interface NoteDraft extends NoteText {
  noteId: string;
  /** The version the text was written against, or 0 for a note that does not exist yet. */
  version: number;
}

export interface NoteSyncOptions {
  noteId: string;
  /** Identifies this run of editing, which the host keeps as one history entry. */
  editorId: string;
  transport: NoteTransport;
  /** The note as the host has it, or null for a new one. */
  saved: SavedNote | null;
  /** Unsaved text from before. It is shown, and waits to be saved by hand. */
  draft?: NoteDraft;
  newId(): string;
  /** The title for a note whose title is empty. */
  titleFor(body: string): string;
  /** Given to a new note. */
  tags?: string[];
  delayMs?: number;
  longestWaitMs?: number;
}

interface Failure {
  status?: number;
  code?: string;
}

export class NoteSync {
  current: NoteText;
  saved: NoteText;
  /** The version of the saved text, or 0 while the note does not exist. */
  version: number;
  state: SaveState = 'saved';
  /** Why saving stopped, as the host's code. */
  error: string | null = null;
  /** The other version, while in conflict. */
  theirs: SavedNote | null = null;
  /** Counts the times `current` was replaced from outside, so that an editor knows to redraw. */
  replaced = 0;

  /**
   * Set while working from a draft alone, without ever having read the host's copy. There is then
   * nothing to compare with or go back to: to discard, drop this and read the note again.
   */
  unseen = false;

  private readonly options: NoteSyncOptions;
  private readonly listeners = new Set<() => void>();
  private inflight: NoteCommand | null = null;
  private sending: Promise<void> | null = null;
  private wantedVersion: { name?: string } | null = null;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private longest: ReturnType<typeof setTimeout> | undefined;

  constructor(options: NoteSyncOptions) {
    this.options = options;
    const saved = options.saved ?? { title: '', body: '', version: 0 };
    this.saved = { title: saved.title, body: saved.body };
    this.current = this.saved;
    this.version = saved.version;

    const draft = options.draft;
    this.unseen = !!draft && !options.saved && draft.version > 0;
    if (draft && (this.unseen || !this.same(draft, this.saved))) {
      this.current = { title: draft.title, body: draft.body };
      this.version = draft.version;
      this.state = 'paused';
      // The note moved on while the draft was away, so say so now rather than at the next save.
      if (options.saved && options.saved.version > draft.version) {
        this.theirs = options.saved;
        this.state = 'conflict';
      }
    }
  }

  get noteId(): string {
    return this.options.noteId;
  }

  /** Whether there is text the host does not have. */
  get dirty(): boolean {
    if (this.unseen) return true;
    if (this.version === 0 && !this.current.title.trim() && !this.current.body.trim()) return false;
    return !this.same(this.current, this.saved);
  }

  /** What to keep in case the editor closes, or null when there is nothing to lose. */
  get draft(): NoteDraft | null {
    return this.dirty ? { noteId: this.noteId, version: this.version, ...this.current } : null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The owner typed. */
  edit(text: NoteText): void {
    this.current = { title: text.title, body: text.body };
    if (this.state === 'saved' || this.state === 'pending') this.schedule();
    else if (this.state === 'blocked') {
      // Shortening a note that was too long, say, is worth another try when asked.
      this.state = 'paused';
    }

    this.changed();
  }

  /** Saves now, and resumes saving by itself if this works. */
  async save(): Promise<void> {
    if (this.state === 'conflict') return;
    this.clearTimers();
    await this.sending;
    await this.send(true);
  }

  /** Saves now and keeps this version in the history, under a name if one is given. */
  async saveVersion(name?: string): Promise<void> {
    if (this.state === 'conflict') return;
    this.wantedVersion = { name };
    await this.save();
  }

  /** The host cannot be reached, so what is typed from now waits to be saved by hand. */
  pause(): void {
    this.clearTimers();
    if (this.state === 'pending') {
      this.state = 'paused';
      this.changed();
    }
  }

  /** The note was read again, after a notice that it changed. */
  remote(note: SavedNote | null): void {
    // While sending, the answer will say whether this collided.
    if (this.sending || !note || note.version < this.version) return;
    if (note.version === this.version) {
      if (!this.unseen) return;
      // The copy the draft was written against, seen at last.
      this.unseen = false;
      this.saved = { title: note.title, body: note.body };
      if (!this.dirty) this.adopt(note);
    } else if (this.wasSent(note)) {
      // Our own change, whose reply was lost. What was typed since is still to be saved.
      if (this.inflight!.type === 'note.save_version') this.wantedVersion = null;
      this.inflight = null;
      this.saved = { title: note.title, body: note.body };
      this.version = note.version;
      if (!this.dirty && !this.wantedVersion) this.adopt(note);
    } else if (!this.dirty || this.same(this.current, note)) {
      this.adopt(note);
    } else {
      this.collide(note);
    }

    this.changed();
  }

  /** Ends a conflict. The version not chosen stays in the history, if it was saved. */
  async resolve(choice: 'mine' | 'theirs' | NoteText): Promise<void> {
    const theirs = this.theirs;
    if (this.state !== 'conflict' || !theirs) return;
    this.theirs = null;
    if (choice === 'theirs') {
      this.adopt(theirs);
      this.changed();
      return;
    }

    this.saved = { title: theirs.title, body: theirs.body };
    this.version = theirs.version;
    if (choice !== 'mine') {
      this.current = { title: choice.title, body: choice.body };
      this.replaced++;
    }

    this.state = 'paused';
    this.changed();
    await this.save();
  }

  /** The editor is closing. Sends what is waiting; anything paused stays in the draft. */
  async flush(): Promise<void> {
    if (this.state === 'pending') await this.save();
    else await this.sending;
  }

  /** Throws the unsaved text away. See `unseen` for when there is nothing to go back to. */
  discard(): void {
    this.clearTimers();
    this.inflight = null;
    this.wantedVersion = null;
    this.theirs = null;
    if (this.unseen) return;
    this.current = this.saved;
    this.state = 'saved';
    this.error = null;
    this.replaced++;
    this.changed();
  }

  dispose(): void {
    this.clearTimers();
    this.listeners.clear();
  }

  private send(asked: boolean): Promise<void> {
    if (this.sending) return this.sending;
    if (!asked && this.state !== 'pending') return Promise.resolve();
    if (!this.inflight && !this.dirty && (!this.wantedVersion || this.version === 0)) {
      this.wantedVersion = null;
      this.settle();
      return Promise.resolve();
    }

    this.sending = this.deliver().finally(() => (this.sending = null));
    return this.sending.then(() => this.follow());
  }

  /** Sends what was typed while the last request was on its way. */
  private follow(): Promise<void> {
    if (this.state !== 'pending') return Promise.resolve();
    if (this.wantedVersion && this.version > 0) return this.send(true);
    this.schedule();
    return Promise.resolve();
  }

  private async deliver(): Promise<void> {
    const command = (this.inflight ??= this.command());
    const sent: NoteText = {
      title: command.payload['title'] as string,
      body: command.payload['body'] as string,
    };
    this.state = 'saving';
    this.error = null;
    this.changed();

    try {
      const receipt = await this.options.transport.send(command);
      this.inflight = null;
      this.version = Number(receipt.contentVersion ?? this.version + 1);
      this.saved = sent;
      this.unseen = false;
      if (command.type === 'note.save_version') this.wantedVersion = null;
      this.state = this.dirty || this.wantedVersion ? 'pending' : 'saved';
    } catch (failure) {
      await this.failed(failure as Failure);
    }

    this.changed();
  }

  private async failed(failure: Failure): Promise<void> {
    const { status = 0, code = 'server.error' } = failure;
    this.error = code;

    // Whether it was applied is unknown, so it is kept to be repeated exactly.
    if (status === 0 || status >= 500 || status === 401 || status === 423 || status === 429) {
      this.state = 'paused';
      return;
    }

    this.inflight = null;
    this.wantedVersion = null;
    if (code === 'revision_conflict') {
      const theirs = await this.options.transport.read(this.noteId).catch(() => null);
      if (!theirs) {
        this.state = 'paused';
      } else if (this.same(this.current, theirs)) {
        this.adopt(theirs);
      } else {
        this.collide(theirs);
      }
    } else {
      this.state = code === 'command.expired' ? 'paused' : 'blocked';
    }
  }

  private command(): NoteCommand {
    const title = this.current.title.trim() || this.options.titleFor(this.current.body);
    const { body } = this.current;
    const { editorId, tags } = this.options;
    const base = {
      noteId: this.noteId,
      commandId: this.options.newId(),
      occurredAt: new Date().toISOString(),
    };
    if (this.version === 0) {
      return { ...base, type: 'note.create', payload: { title, body, editorId, tags: tags ?? [] } };
    }

    const payload = { title, body, editorId, baseVersion: this.version };
    return this.wantedVersion
      ? { ...base, type: 'note.save_version', payload: { ...payload, name: this.wantedVersion.name } }
      : { ...base, type: 'note.save', payload };
  }

  private wasSent(note: SavedNote): boolean {
    const sent = this.inflight?.payload;
    return !!sent && note.version === this.version + 1 && sent['body'] === note.body && sent['title'] === note.title;
  }

  private adopt(note: SavedNote): void {
    this.clearTimers();
    this.unseen = false;
    this.saved = { title: note.title, body: note.body };
    if (!this.same(this.current, note)) this.replaced++;
    this.current = this.saved;
    this.version = note.version;
    this.inflight = null;
    this.state = 'saved';
    this.error = null;
  }

  private collide(theirs: SavedNote): void {
    this.clearTimers();
    this.inflight = null;
    this.wantedVersion = null;
    this.unseen = false;
    this.theirs = theirs;
    this.state = 'conflict';
  }

  private settle(): void {
    if (this.state !== 'saved') {
      this.state = 'saved';
      this.error = null;
      this.changed();
    }
  }

  private schedule(): void {
    clearTimeout(this.idle);
    if (!this.dirty) {
      this.clearTimers();
      this.state = 'saved';
      return;
    }

    this.state = 'pending';
    const due = () => {
      this.clearTimers();
      void this.send(false);
    };
    this.idle = setTimeout(due, this.options.delayMs ?? 2000);
    // Someone who never stops typing is still saved now and then.
    this.longest ??= setTimeout(due, this.options.longestWaitMs ?? 30_000);
  }

  private clearTimers(): void {
    clearTimeout(this.idle);
    clearTimeout(this.longest);
    this.idle = this.longest = undefined;
  }

  /** The host trims titles, and names a note that has none. */
  private same(a: NoteText, b: NoteText): boolean {
    const title = (text: NoteText) => text.title.trim() || this.options.titleFor(text.body);
    return a.body === b.body && title(a) === title(b);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
