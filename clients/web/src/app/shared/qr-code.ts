import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import qrcode from 'qrcode-generator';

const quietZone = 4;

/** Always dark on light, whatever the theme: cameras expect it. */
@Component({
  selector: 'app-qr-code',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg role="img" [attr.aria-label]="label()" [attr.viewBox]="drawing().viewBox">
      <rect x="-4" y="-4" width="100%" height="100%" fill="#fff" />
      <path [attr.d]="drawing().path" fill="#000" shape-rendering="crispEdges" />
    </svg>
  `,
  styles: `
    :host {
      display: block;
      inline-size: min(18rem, 100%);
    }

    svg {
      display: block;
      inline-size: 100%;
    }
  `,
})
export class QrCode {
  readonly value = input.required<string>();
  readonly label = input.required<string>();

  protected readonly drawing = computed(() => {
    const code = qrcode(0, 'M');
    code.addData(this.value());
    code.make();
    const size = code.getModuleCount();
    let path = '';
    for (let row = 0; row < size; row++) {
      for (let column = 0; column < size; column++) {
        if (code.isDark(row, column)) path += `M${column} ${row}h1v1h-1z`;
      }
    }
    const width = size + 2 * quietZone;
    return { path, viewBox: `${-quietZone} ${-quietZone} ${width} ${width}` };
  });
}
