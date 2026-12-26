import { MessageKey } from '@omnethry/design';

export interface PageData {
  titleKey: MessageKey;
  messageKey?: MessageKey;
  /** A standing caution about the view, shown above its content. */
  noticeKey?: MessageKey;
  /** Whether the view can select something to show beside the work area. */
  inspector?: boolean;
}
