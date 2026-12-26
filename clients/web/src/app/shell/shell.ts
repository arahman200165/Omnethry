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
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { breakpoints, IconName, MessageKey } from '@omnethry/design';
import { map } from 'rxjs';
import { Capture } from '../core/capture';
import { TranslatePipe } from '../core/i18n';
import { Lenses } from '../core/lens';
import { Lens } from '../core/records';
import { PageTitle } from '../core/page-title';
import { Selection } from '../core/selection';
import { Session } from '../core/session';
import { CaptureDialog } from '../shared/capture-dialog';
import { UndoBar } from '../shared/undo-bar';
import { HostIndicator } from './host-indicator';
import { Icon } from './icon';
import { Inspector } from './inspector';

/** Navigation and the work area. It exists only while the owner is signed in and unlocked. */
@Component({
  selector: 'app-shell',
  imports: [
    CaptureDialog,
    HostIndicator,
    Icon,
    Inspector,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    TranslatePipe,
    UndoBar,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './shell.html',
  styleUrl: './shell.css',
  host: { '(document:keydown)': 'shortcut($event)' },
})
export class Shell {
  private readonly dialog = inject(Dialog);
  private readonly overlay = inject(Overlay);
  private readonly document = inject(DOCUMENT);
  private readonly selection = inject(Selection);
  private drawer: DialogRef<unknown, Inspector> | undefined;
  protected readonly drawerOpen = signal(false);
  protected readonly capture = inject(Capture);
  protected readonly lenses = inject(Lenses);

  protected readonly session = inject(Session);
  protected readonly page = inject(PageTitle).page;
  protected readonly items: readonly { path: string; label: MessageKey; icon: IconName }[] = [
    { path: '/today', label: 'nav.today', icon: 'today' },
    { path: '/inbox', label: 'nav.inbox', icon: 'inbox' },
    { path: '/library', label: 'nav.library', icon: 'library' },
    { path: '/more', label: 'nav.more', icon: 'more' },
  ];

  private readonly wide = toSignal(
    inject(BreakpointObserver)
      .observe(`(min-width: ${breakpoints.wide}px)`)
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );
  protected readonly showPane = computed(() => this.page().inspector === true && this.wide());
  protected readonly showOpener = computed(() => this.page().inspector === true && !this.wide());

  constructor() {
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
    // Overlays live outside this component and would otherwise stay on screen when it locks.
    inject(DestroyRef).onDestroy(() => this.dialog.closeAll());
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

  protected shortcut(event: KeyboardEvent): void {
    if (!event.altKey || !event.shiftKey || event.code !== 'KeyN') return;
    event.preventDefault();
    this.capture.open.set(true);
  }

  protected skipToContent(event: Event, content: HTMLElement): void {
    event.preventDefault();
    content.focus();
  }
}
