import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActionId, actionCatalog } from '../core/actions';
import { describe, Message } from '../core/api';
import { translate, TranslatePipe } from '../core/i18n';
import { bindable, pressed, reserved, Shortcuts, shown } from '../core/shortcuts';
import { FormMessage } from '../shared/form-message';

/** Which keys run which action, and changing them. */
@Component({
  selector: 'app-shortcuts-page',
  imports: [FormMessage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="hint">{{ 'shortcuts.explain' | t }}</p>
    <app-form-message [message]="failure()" />
    <ul class="panel">
      @for (id of actions; track id) {
        <li>
          <span class="name">{{ label(id) }}</span>
          @if (recording() === id) {
            <input
              class="recorder"
              readonly
              [attr.aria-label]="'shortcuts.press' | t: { action: label(id) }"
              [value]="'shortcuts.waiting' | t"
              (keydown)="record($event, id)"
              (blur)="recording.set(null)"
              #recorder
              [attr.data-autofocus]="true"
            />
          } @else if (keys(id)) {
            <kbd>{{ display(keys(id)) }}</kbd>
          } @else {
            <span class="hint">{{ 'shortcuts.none' | t }}</span>
          }
          <span class="actions">
            <button
              type="button"
              class="button"
              [attr.aria-label]="'shortcuts.changeFor' | t: { action: label(id) }"
              (click)="start(id, $event)"
            >
              {{ 'shortcuts.change' | t }}
            </button>
            @if (keys(id)) {
              <button
                type="button"
                class="button"
                [attr.aria-label]="'shortcuts.removeFor' | t: { action: label(id) }"
                (click)="set(id, '')"
              >
                {{ 'shortcuts.remove' | t }}
              </button>
            }
          </span>
        </li>
      }
    </ul>
    <button type="button" class="button" (click)="restore()">{{ 'shortcuts.restore' | t }}</button>
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-l);
      justify-items: start;
    }

    p {
      margin: 0;
    }

    ul {
      display: grid;
      gap: var(--space-s);
      inline-size: 100%;
      margin: 0;
      list-style: none;
    }

    li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-m);
      min-block-size: var(--touch-target);
    }

    .name {
      flex: 1 1 14rem;
    }

    .recorder {
      min-block-size: var(--touch-target);
      padding-inline: var(--space-m);
    }
  `,
})
export class ShortcutsPage {
  private readonly shortcuts = inject(Shortcuts);
  protected readonly actions = Object.keys(actionCatalog) as ActionId[];
  protected readonly recording = signal<ActionId | null>(null);
  protected readonly failure = signal<Message | null>(null);

  constructor() {
    void this.shortcuts.load();
  }

  protected label(id: ActionId): string {
    return translate(actionCatalog[id].label);
  }

  protected keys(id: ActionId): string {
    return this.shortcuts.keys(id);
  }

  protected display(keys: string): string {
    return shown(keys);
  }

  protected start(id: ActionId, event: Event): void {
    this.failure.set(null);
    this.recording.set(id);
    // The box appears beside the button, and the keys are read from it.
    const row = (event.target as HTMLElement).closest('li');
    setTimeout(() => row?.querySelector<HTMLInputElement>('.recorder')?.focus());
  }

  protected record(event: KeyboardEvent, id: ActionId): void {
    // Tab moves on and Escape gives up, as they do everywhere.
    if (event.key === 'Tab') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      this.recording.set(null);
      return;
    }

    const keys = pressed(event);
    if (!keys) return;
    if (!bindable(keys)) {
      this.failure.set({ key: 'shortcuts.needsModifier' });
      return;
    }

    if (reserved.has(keys)) {
      this.failure.set({ key: 'shortcuts.reserved', values: { keys: shown(keys) } });
      return;
    }

    const other = this.shortcuts.find(keys);
    if (other && other !== id) {
      this.failure.set({ key: 'shortcuts.taken', values: { keys: shown(keys), action: this.label(other) } });
      return;
    }

    this.recording.set(null);
    void this.set(id, keys);
  }

  protected async set(id: ActionId, keys: string): Promise<void> {
    await this.save({ ...this.shortcuts.overrides(), [id]: keys });
  }

  protected async restore(): Promise<void> {
    await this.save({});
  }

  private async save(bindings: Record<string, string>): Promise<void> {
    this.failure.set(null);
    try {
      await this.shortcuts.save(bindings);
    } catch (error) {
      this.failure.set(describe(error));
    }
  }
}
