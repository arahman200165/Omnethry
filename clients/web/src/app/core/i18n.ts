import { Pipe, PipeTransform } from '@angular/core';
import { createTranslator, MessageKey } from '@omnethry/design';

export const translate = createTranslator('en');

@Pipe({ name: 't' })
export class TranslatePipe implements PipeTransform {
  transform(key: MessageKey): string {
    return translate(key);
  }
}
