import { t } from '../i18n';
import { uploads, type QueuedUpload } from '../queue/uploads';

/** How a file this phone is still to send stands, in words. */
export function uploadStatus(file: QueuedUpload): string {
  const sent = uploads.sent(file.staged);
  if (sent !== undefined) {
    return t('file.state.uploading', { percent: Math.floor((sent * 100) / file.bytes) });
  }
  if (file.state === 'paused') return t('phone.queue.paused');
  if (file.state === 'held') return t('phone.queue.held');
  if (file.state === 'review') return t('phone.file.notSent');
  return t('file.state.queued');
}

/** Whether nothing will happen to it until the owner says. */
export const uploadStopped = (file: QueuedUpload) =>
  file.state === 'paused' || file.state === 'review' || file.state === 'held';
