import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { components } from '@omnethry/contracts';
import { MessageKey } from '@omnethry/design';
import { API_CLIENT } from '../core/api-client';
import { call, describe, Message } from '../core/api';
import { Changes } from '../core/changes';
import { groupFingerprint } from '../core/fingerprint';
import { checkFields, FormState, formValues } from '../core/form-state';
import { translate, TranslatePipe } from '../core/i18n';
import { Preferences } from '../core/preferences';
import { Session } from '../core/session';
import { Field } from '../shared/field';
import { FormMessage } from '../shared/form-message';
import { Modal } from '../shared/modal';
import { QrCode } from '../shared/qr-code';

type Device = components['schemas']['DeviceSummary'];
type Network = components['schemas']['NetworkReport'];
type Invitation = components['schemas']['PairingReply'];

const defaultPort = 5443;

/** How much of the key's fingerprint the owner compares by eye. */
const comparedBytes = 8;

const problems: Partial<Record<string, MessageKey>> = {
  'network.address_unavailable': 'network.problem.address',
  'network.port_in_use': 'network.problem.port',
};

@Component({
  selector: 'app-devices-page',
  host: { class: 'page narrow' },
  imports: [Field, FormMessage, Modal, QrCode, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (network(); as network) {
      <section class="panel stack" aria-labelledby="network-title">
        <h2 id="network-title">{{ 'network.title' | t }}</h2>
        @if (network.state === 'listening') {
          <p role="status">{{ 'network.on' | t: { address: network.address + ':' + network.port } }}</p>
          <p>
            {{ 'network.fingerprint' | t }}
            <code>{{ short(network.fingerprint!) }}</code>
          </p>
          <details>
            <summary>{{ 'network.browser' | t }}</summary>
            <p>{{ 'network.browser.intro' | t }}</p>
            <code class="wrap">{{ full(network.fingerprint!) }}</code>
          </details>
          <p>{{ 'network.firewall' | t }}</p>
          <pre tabindex="0"><code>{{ firewallCommand() }}</code></pre>
          <div class="actions">
            <button type="button" class="button" (click)="copyCommand()">
              {{ (copied() ? 'codes.copied' : 'codes.copy') | t }}
            </button>
            @if (local()) {
              <button type="button" class="button" [disabled]="switching.busy()" (click)="turnOff()">
                {{ 'network.turnOff' | t }}
              </button>
            }
          </div>
        } @else {
          <p>{{ 'network.off' | t }}</p>
          @if (network.state === 'failed') {
            <p class="error" role="alert">{{ problem(network.problem) | t }}</p>
          }
          @if (!local()) {
            <p>{{ 'devices.hostOnly' | t }}</p>
          } @else if (network.adapters.length === 0) {
            <p>{{ 'network.none' | t }}</p>
          } @else {
            <form class="form" novalidate (submit)="turnOn($event)">
              <div class="field">
                <label for="network-address">{{ 'network.adapter' | t }}</label>
                <div class="control">
                  <select id="network-address" name="address">
                    @for (adapter of network.adapters; track adapter.address) {
                      <option [value]="adapter.address" [selected]="adapter.address === network.address">
                        {{ adapter.address }} ({{ adapter.adapter }})
                      </option>
                    }
                  </select>
                </div>
              </div>
              <app-field
                label="network.port"
                name="port"
                [value]="(network.port ?? defaultPort).toString()"
                [error]="switching.fields()['port']"
              />
              <button type="submit" class="button primary" [disabled]="switching.busy()">
                {{ 'network.turnOn' | t }}
              </button>
            </form>
          }
          @if (network.state === 'failed' && local()) {
            <button type="button" class="button" [disabled]="switching.busy()" (click)="turnOff()">
              {{ 'network.turnOff' | t }}
            </button>
          }
        }
        <app-form-message [message]="switching.message()" />
      </section>

      <section class="panel stack" aria-labelledby="pair-title">
        <h2 id="pair-title">{{ 'pair.title' | t }}</h2>
        @if (invitation(); as invitation) {
          <p>{{ 'pair.scan' | t }}</p>
          <app-qr-code [value]="invitation.payload" [label]="'pair.qr' | t" />
          <p>{{ 'pair.manual' | t }}</p>
          <dl>
            <dt>{{ 'pair.address' | t }}</dt>
            <dd>
              <code>{{ invitation.address }}</code>
            </dd>
            <dt>{{ 'pair.code' | t }}</dt>
            <dd>
              <code>{{ invitation.code }}</code>
            </dd>
            <dt>{{ 'network.fingerprint' | t }}</dt>
            <dd>
              <code>{{ short(invitation.fingerprint) }}</code>
            </dd>
          </dl>
          <p>{{ 'pair.compare' | t }}</p>
          <p class="hint">{{ 'pair.expires' | t: { when: format(invitation.expiresAt) } }}</p>
          <button type="button" class="button" (click)="endInvitation()">{{ 'common.cancel' | t }}</button>
        } @else if (!local()) {
          <p>{{ 'devices.hostOnly' | t }}</p>
        } @else if (network.state !== 'listening') {
          <p>{{ 'pair.needsNetwork' | t }}</p>
        } @else {
          <button type="button" class="button primary" [disabled]="pairing.busy()" (click)="invite()">
            {{ 'pair.start' | t }}
          </button>
        }
        <p role="status">{{ outcome() ? (outcome()!.key | t: outcome()!.values) : '' }}</p>
        <app-form-message [message]="pairing.message()" />
      </section>

      <section class="panel stack" aria-labelledby="devices-title">
        <h2 id="devices-title">{{ 'devices.title' | t }}</h2>
        @if (devices().length === 0) {
          <p>{{ 'devices.empty' | t }}</p>
        }
        <ul class="rows">
          @for (device of devices(); track device.id) {
            <li>
              @if (renaming() === device.id) {
                <form class="form" novalidate (submit)="rename($event, device)">
                  <app-field
                    label="devices.name"
                    name="label"
                    [value]="device.label"
                    [error]="listing.fields()['label']"
                  />
                  <div class="actions">
                    <button type="submit" class="button primary" [disabled]="listing.busy()">
                      {{ 'preferences.save' | t }}
                    </button>
                    <button type="button" class="button" (click)="renaming.set(null)">
                      {{ 'common.cancel' | t }}
                    </button>
                  </div>
                </form>
              } @else {
                <span>
                  <strong>{{ device.label }}</strong>
                  <span class="hint">{{ 'devices.lastContact' | t: { when: format(device.lastContactAt) } }}</span>
                  <span class="hint">{{ 'devices.pairedAt' | t: { when: format(device.pairedAt) } }}</span>
                  @if (device.pendingCaptures !== null && device.pendingCaptures !== undefined) {
                    <span class="hint">
                      {{
                        'devices.pending'
                          | t: { count: device.pendingCaptures, when: format(device.pendingReportedAt!) }
                      }}
                    </span>
                  }
                </span>
                <span class="actions">
                  <button
                    type="button"
                    class="button small"
                    [attr.aria-label]="'devices.renameOne' | t: { device: device.label }"
                    (click)="renaming.set(device.id)"
                  >
                    {{ 'devices.rename' | t }}
                  </button>
                  <button
                    type="button"
                    class="button small"
                    [attr.aria-label]="'devices.unpairOne' | t: { device: device.label }"
                    [disabled]="listing.busy()"
                    (click)="unpairing.set(device)"
                  >
                    {{ 'devices.unpair' | t }}
                  </button>
                </span>
              }
            </li>
          }
        </ul>
        <app-form-message [message]="listing.message()" />
      </section>

      @if (unpairing(); as device) {
        <app-modal [heading]="unpairTitle(device)" (dismissed)="unpairing.set(null)">
          <p>{{ 'devices.unpairWarning' | t }}</p>
          @if (device.pendingCaptures) {
            <p class="notice">{{ 'devices.unpairPending' | t: { count: device.pendingCaptures } }}</p>
          }
          <div class="actions">
            <button type="button" class="button primary" (click)="unpair(device)">
              {{ 'devices.unpair' | t }}
            </button>
            <button type="button" class="button" data-autofocus (click)="unpairing.set(null)">
              {{ 'common.cancel' | t }}
            </button>
          </div>
        </app-modal>
      }
    } @else if (failure(); as failure) {
      <app-form-message [message]="failure" />
      <button type="button" class="button" (click)="load()">{{ 'common.retry' | t }}</button>
    } @else {
      <p role="status">{{ 'common.loading' | t }}</p>
    }
  `,
  styleUrl: './settings-page.css',
})
export class DevicesPage {
  private readonly client = inject(API_CLIENT);
  private readonly preferences = inject(Preferences);
  private readonly session = inject(Session);

  protected readonly defaultPort = defaultPort;
  protected readonly switching = new FormState();
  protected readonly pairing = new FormState();
  protected readonly listing = new FormState();
  protected readonly network = signal<Network | undefined>(undefined);
  protected readonly devices = signal<Device[]>([]);
  protected readonly failure = signal<Message | null>(null);
  protected readonly invitation = signal<Invitation | null>(null);
  protected readonly outcome = signal<Message | null>(null);
  protected readonly renaming = signal<string | null>(null);
  /** The device the owner is being asked about. */
  protected readonly unpairing = signal<Device | null>(null);
  protected readonly copied = signal(false);
  protected readonly local = computed(() => this.session.report()?.local !== false);

  protected readonly firewallCommand = computed(() => {
    const network = this.network();
    if (!network?.address) return '';
    return network.windows
      ? `New-NetFirewallRule -DisplayName "Omnethry" -Direction Inbound -Action Allow -Protocol TCP -LocalAddress ${network.address} -LocalPort ${network.port} -RemoteAddress LocalSubnet`
      : `sudo ufw allow in proto tcp from any to ${network.address} port ${network.port}`;
  });

  /** The devices there were when the invitation was made, so that a new one stands out. */
  private known = new Set<string>();
  private expiry: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    void this.load();
    inject(Changes)
      .all.pipe(takeUntilDestroyed())
      .subscribe(({ topic }) => {
        if (['devices', 'network', 'resync'].includes(topic)) void this.load();
      });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.expiry));
  }

  protected async load(): Promise<void> {
    this.failure.set(null);
    try {
      const [network, devices] = await Promise.all([
        call(this.client.GET('/api/v1/network')),
        call(this.client.GET('/api/v1/devices')),
      ]);
      this.network.set(network);
      this.devices.set(devices);
      const paired = this.invitation() && devices.find((device) => !this.known.has(device.id));
      if (paired) {
        this.endInvitation();
        this.outcome.set({ key: 'pair.done', values: { device: paired.label } });
      }
    } catch (error) {
      this.failure.set(describe(error));
    }
  }

  protected short(fingerprint: string): string {
    return groupFingerprint(fingerprint, comparedBytes);
  }

  protected full(fingerprint: string): string {
    return groupFingerprint(fingerprint);
  }

  protected format(instant: string): string {
    return this.preferences.format(instant);
  }

  protected problem(code: string | null | undefined): MessageKey {
    return problems[code ?? ''] ?? 'network.problem.other';
  }

  protected async turnOn(event: Event): Promise<void> {
    const { value } = formValues(event);
    const port = Number(value('port'));
    await this.switching.run(
      async () => {
        await this.session.command('network.lan.enable', { address: value('address'), port });
        await this.load();
      },
      Number.isInteger(port) && port >= 1024 && port <= 65535 ? {} : { port: 'error.port' },
    );
  }

  protected async turnOff(): Promise<void> {
    await this.switching.run(async () => {
      this.endInvitation();
      await this.session.command('network.lan.disable', {});
      await this.load();
    });
  }

  protected async copyCommand(): Promise<void> {
    await navigator.clipboard.writeText(this.firewallCommand());
    this.copied.set(true);
  }

  protected async invite(): Promise<void> {
    this.outcome.set(null);
    await this.pairing.run(async () => {
      const invitation = await this.session.createPairing();
      this.known = new Set(this.devices().map((device) => device.id));
      this.invitation.set(invitation);
      this.expiry = setTimeout(
        () => {
          this.endInvitation();
          this.outcome.set({ key: 'pair.expired' });
        },
        Math.max(0, Date.parse(invitation.expiresAt) - Date.now()),
      );
    });
  }

  protected endInvitation(): void {
    clearTimeout(this.expiry);
    this.invitation.set(null);
  }

  protected async rename(event: Event, device: Device): Promise<void> {
    const { value } = formValues(event);
    await this.listing.run(
      async () => {
        await this.session.command('device.rename', { label: value('label') }, { subjectId: device.id });
        this.renaming.set(null);
        await this.load();
      },
      checkFields(value, ['label']),
    );
  }

  protected unpairTitle(device: Device): string {
    return translate('devices.unpairTitle', { device: device.label });
  }

  protected async unpair(device: Device): Promise<void> {
    this.unpairing.set(null);
    await this.listing.run(async () => {
      await this.session.command('device.revoke', {}, { subjectId: device.id });
      await this.load();
    });
  }
}
