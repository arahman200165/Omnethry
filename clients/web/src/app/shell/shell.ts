import { BreakpointObserver } from '@angular/cdk/layout';
import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { Overlay } from '@angular/cdk/overlay';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, DOCUMENT, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { breakpoints, IconName, MessageKey } from '@omnethry/design';
import { map } from 'rxjs';
import { TranslatePipe } from '../core/i18n';
import { PageTitle } from '../core/page-title';
import { Session } from '../core/session';
import { HostIndicator } from './host-indicator';
import { Icon } from './icon';
import { Inspector } from './inspector';

/** Navigation and the work area. It exists only while the owner is signed in and unlocked. */
@Component({
  selector: 'app-shell',
  imports: [HostIndicator, Icon, Inspector, RouterLink, RouterLinkActive, RouterOutlet, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './shell.html',
  styleUrl: './shell.css',
})
export class Shell {
  private readonly dialog = inject(Dialog);
  private readonly overlay = inject(Overlay);
  private readonly document = inject(DOCUMENT);
  private drawer: DialogRef<unknown, Inspector> | undefined;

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
      this.drawer?.close();
    });
    // Overlays live outside this component and would otherwise stay on screen when it locks.
    inject(DestroyRef).onDestroy(() => this.dialog.closeAll());
  }

  protected openDrawer(): void {
    this.drawer = this.dialog.open(Inspector, {
      ariaLabelledBy: 'inspector-title',
      ariaModal: true,
      direction: this.document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr',
      hasBackdrop: true,
      panelClass: 'drawer-panel',
      positionStrategy: this.overlay.position().global().end('0').top('0'),
    });
  }

  protected skipToContent(event: Event, content: HTMLElement): void {
    event.preventDefault();
    content.focus();
  }
}
