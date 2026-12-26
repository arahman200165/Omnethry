import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MessageKey } from '@omnethry/design';
import { HostStatus } from '../core/host-status';
import { TranslatePipe } from '../core/i18n';

@Component({
  selector: 'app-host-indicator',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p role="status" [attr.data-state]="status.state()">
      <span class="dot" aria-hidden="true"></span>
      {{ messages[status.state()] | t }}
    </p>
    @if (status.state() === 'unavailable' || status.state() === 'unreachable') {
      <button type="button" class="button" (click)="status.retry()">{{ 'host.retry' | t }}</button>
    }
  `,
  styleUrl: './host-indicator.css',
})
export class HostIndicator {
  protected readonly status = inject(HostStatus);
  protected readonly messages = {
    checking: 'host.checking',
    ready: 'host.ready',
    unavailable: 'host.unavailable',
    unreachable: 'host.unreachable',
  } as const satisfies Record<string, MessageKey>;
}
