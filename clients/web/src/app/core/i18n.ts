import { Pipe, PipeTransform } from '@angular/core';
import { createTranslator, MessageKey, MessageValues } from '@omnethry/design';

export const translate = createTranslator('en');

@Pipe({ name: 't' })
export class TranslatePipe implements PipeTransform {
  transform(key: MessageKey, values?: MessageValues): string {
    return translate(key, values);
  }
}
