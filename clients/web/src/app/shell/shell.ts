import { BreakpointObserver } from '@angular/cdk/layout';
import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { Overlay } from '@angular/cdk/overlay';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterOutlet } from '@angular/router';
import { breakpoints } from '@omnethry/design';
import { map } from 'rxjs';
import { action, ActionId, Actions } from '../core/actions';
import { Capture } from '../core/capture';
import { Changes } from '../core/changes';
import { TranslatePipe } from '../core/i18n';
import { Lenses } from '../core/lens';
import { Lens } from '../core/records';
import { PageHeading } from '../core/page-heading';
import { PageTitle } from '../core/page-title';
import { PasswordPrompt } from '../core/password-prompt';
import { Purging } from '../core/purge';
import { RecordMenu } from '../core/record-menu';
import { Selection } from '../core/selection';
import { Session } from '../core/session';
import { announced, bindable, pressed, Shortcuts, shown } from '../core/shortcuts';
import { Undo } from '../core/undo';
import { AddDialog } from '../shared/add-dialog';
import { CaptureDialog } from '../shared/capture-dialog';
import { Logo } from '../shared/logo';
import { carried, Uploads } from '../core/files';
import { Palette } from '../shared/palette';
import { PurgeDialog } from '../shared/purge-dialog';
import { QuickCapture } from '../shared/quick-capture';
import { RecordMenuDialog } from '../shared/record-menu';
import { ShortcutHelp } from '../shared/shortcut-help';
import { UndoBar } from '../shared/undo-bar';
import { HostIndicator } from './host-indicator';
import { Icon } from './icon';
import { Inspector } from './inspector';
import { Sidebar } from './sidebar';

/** Navigation and the work area. It exists only while the owner is signed in and unlocked. */
@Component({
  selector: 'app-shell',
  imports: [
    AddDialog,
    CaptureDialog,
    HostIndicator,
    Icon,
    Inspector,
    Logo,
    Palette,
    PurgeDialog,
    QuickCapture,
    RecordMenuDialog,
    RouterOutlet,
    ShortcutHelp,
    Sidebar,
    TranslatePipe,
    UndoBar,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './shell.html',
  styleUrl: './shell.css',
  host: {
    '(document:keydown)': 'shortcut($event)',
    '(document:dragover)': 'dragged($event)',
    '(document:drop)': 'dropped($event)',
    '(document:paste)': 'pasted($event)',
  },
})
export class Shell {
  private readonly dialog = inject(Dialog);
  private readonly overlay = inject(Overlay);
  private readonly document = inject(DOCUMENT);
  private readonly selection = inject(Selection);
  private readonly router = inject(Router);
  private readonly actions = inject(Actions);
  private readonly shortcuts = inject(Shortcuts);
  protected readonly panel = signal<'palette' | 'help' | null>(null);
  private drawer: DialogRef<unknown, Inspector> | undefined;
  protected readonly drawerOpen = signal(false);
  protected readonly capture = inject(Capture);
  protected readonly uploads = inject(Uploads);
  protected readonly lenses = inject(Lenses);
  protected readonly recordMenu = inject(RecordMenu);
  protected readonly purging = inject(Purging);
  protected readonly adding = signal(false);

  protected readonly session = inject(Session);
  private readonly undo = inject(Undo);
  private readonly prompt = inject(PasswordPrompt);
  /** Whether restricted records are being shown. */
  protected readonly open = computed(() => !!this.session.report()?.protectedUntil && !this.session.closing());
  /** Screens are built again when this changes, so that they read again what may now be read. */
  protected readonly showing = computed(() => (this.session.closing() ? 'closing' : this.open() ? 'all' : 'open'));
  protected readonly page = inject(PageTitle).page;
  /** A view's own heading, in place of its name. */
  protected readonly heading = inject(PageHeading).heading;

  private readonly observer = inject(BreakpointObserver);
  private readonly wide = toSignal(
    this.observer.observe(`(min-width: ${breakpoints.wide}px)`).pipe(map((state) => state.matches)),
    { initialValue: false },
  );
  /** A single column, with the destinations along the bottom. */
  protected readonly compact = toSignal(
    this.observer.observe(`(width < ${breakpoints.medium}px)`).pipe(map((state) => state.matches)),
    { initialValue: false },
  );
  protected readonly showPane = computed(
    () => this.page().inspector === true && this.wide() && (!this.page().paneOnDemand || this.selection.id() !== null),
  );
  protected readonly showOpener = computed(() => this.page().inspector === true && !this.wide());

  constructor() {
    // What was deleted for good elsewhere, or while this browser was away, is dropped here too.
    void this.purging.sweep();
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        if (topic === 'record' || topic === 'resync') void this.purging.sweep();
      });
    effect(() => {
      // A drawer left open would duplicate the pane, or describe a view that is gone.
      this.page();
      this.wide();
      untracked(() => this.closeDrawer());
    });
    effect(() => {
      // Where there is no pane, choosing a record opens the drawer on it.
      const selected = this.selection.id() !== null && this.showOpener();
      untracked(() => (selected ? this.openDrawer() : this.selection.id() === null && this.closeDrawer()));
    });
    let shown = false;
    effect(() => {
      const open = this.open();
      // What was on screen is built again, and so read again, when what may be read changes.
      if (shown && !open) {
        untracked(() => {
          this.recordMenu.close();
          this.panel.set(null);
          this.undo.dismiss();
        });
      }
      shown = open;
    });
    const withdraw = this.actions.offer([
      action('palette.open', () => this.panel.set('palette')),
      action('help.open', () => this.panel.set('help')),
      action('capture.open', () => this.capture.open.set(true)),
      action('add.open', () => this.adding.set(true)),
      action('note.new', () => void this.router.navigate(['/notes/new'])),
      action('lock.now', () => void this.session.lock()),
      action('nav.today', () => void this.go('/today')),
      action('nav.inbox', () => void this.go('/inbox')),
      action('nav.library', () => void this.go('/library')),
      action('nav.search', () => void this.searching()),
      action('nav.tasks', () => void this.go('/library/tasks')),
      action('nav.projects', () => void this.go('/library/projects')),
      action('nav.activity', () => void this.go('/more/activity')),
      action('nav.more', () => void this.go('/more')),
    ]);
    // Overlays live outside this component and would otherwise stay on screen when it locks.
    inject(DestroyRef).onDestroy(() => {
      withdraw();
      this.dialog.closeAll();
    });
  }

  protected showRestricted(): void {
    void this.prompt.ask('open');
  }

  protected openDrawer(): void {
    if (this.drawer) return;
    const drawer: DialogRef<unknown, Inspector> = this.dialog.open(Inspector, {
      ariaLabelledBy: 'inspector-title',
      ariaModal: true,
      direction: this.document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr',
      hasBackdrop: true,
      panelClass: 'drawer-panel',
      positionStrategy: this.overlay.position().global().end('0').top('0'),
    });
    this.drawer = drawer;
    this.drawerOpen.set(true);
    drawer.closed.subscribe(() => {
      // Closed by the owner, not by us: leave the record too.
      if (this.drawer !== drawer) return;
      this.drawer = undefined;
      this.drawerOpen.set(false);
      if (this.selection.id()) void this.selection.select(null, true);
    });
  }

  private closeDrawer(): void {
    const drawer = this.drawer;
    this.drawer = undefined;
    this.drawerOpen.set(false);
    drawer?.close();
  }

  protected look(value: string): void {
    this.lenses.select((value || null) as Lens | null);
  }

  protected keys(id: ActionId): string | null {
    return announced(this.shortcuts.keys(id));
  }

  protected shownKeys(id: ActionId): string {
    return shown(this.shortcuts.keys(id));
  }

  protected shortcut(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.repeat || event.isComposing) return;
    const keys = pressed(event);
    if (!keys || !bindable(keys)) return;
    const id = this.shortcuts.find(keys);
    // A dialog that is open has the keys to itself.
    if (!id || this.document.querySelector('dialog[open]')) return;
    if (this.actions.run(id)) event.preventDefault();
  }

  /** Without this the browser would leave the app to show a file dropped beside its target. */
  protected dragged(event: DragEvent): void {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  }

  /** Files dropped or pasted where nothing else takes them start a capture. */
  protected dropped(event: DragEvent): void {
    if (event.dataTransfer?.types.includes('Files') !== true) return;
    const taken = event.defaultPrevented && !!(event.target as Element).closest('app-file-chooser, app-record-files');
    event.preventDefault();
    if (!taken) this.captureFiles(carried(event.dataTransfer));
  }

  protected pasted(event: ClipboardEvent): void {
    if (!event.defaultPrevented) this.captureFiles(carried(event.clipboardData));
  }

  private captureFiles(files: File[]): void {
    // A dialog that is open, other than the capture itself, is left alone.
    if (!files.length || this.document.querySelector('dialog[open]')) return;
    this.capture.add(files);
    this.capture.open.set(true);
  }

  private go(path: string): Promise<boolean> {
    return this.router.navigate([path], { queryParams: { item: null }, queryParamsHandling: 'merge' });
  }

  private async searching(): Promise<void> {
    await this.go('/library/search');
    // The page arrives after the address does.
    setTimeout(() => this.document.querySelector<HTMLInputElement>('[data-search-box]')?.focus(), 50);
  }

  protected skipToContent(event: Event, content: HTMLElement): void {
    event.preventDefault();
    content.focus();
  }
}
