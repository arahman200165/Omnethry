import { MessageKey } from '@omnethry/design';

export interface PageData {
  titleKey: MessageKey;
  messageKey?: MessageKey;
  /** Whether the view can select something to show beside the work area. */
  inspector?: boolean;
}
