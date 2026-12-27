import { Undo } from './undo';

/** Copies a link that holds a record's ID and nothing else about it. */
export async function copyRecordLink(id: string, undo: Undo): Promise<void> {
  try {
    await navigator.clipboard.writeText(`${location.origin}/library?item=${id}`);
    undo.show({ key: 'record.linkCopied' });
  } catch {
    undo.show({ key: 'record.linkFailed' });
  }
}
