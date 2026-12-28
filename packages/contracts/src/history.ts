// What the web and the phone say about history.
import type { components } from './schema';

export type HistoryEntry = components['schemas']['HistoryEntry'];
export type HistoryPage = components['schemas']['HistoryPage'];
export type HistoryDevice = components['schemas']['HistoryDevice'];

export interface HistoryFilter {
  from?: string;
  to?: string;
  kind?: string[];
  action?: string[];
  device?: string;
}

/** The actions, grouped as an owner would look for them. */
export const actionGroups = {
  created: ['capture.create', 'note.create', 'task.create', 'project.create'],
  edited: [
    'note.save',
    'note.save_version',
    'note.restore',
    'record.rename',
    'record.convert',
    'task.update',
    'task.set_status',
    'task.complete',
    'task.cancel',
    'task.reopen',
    'task.add_item',
    'task.change_item',
    'task.remove_item',
    'task.move_item',
    'task.bulk',
    'project.update',
    'project.set_status',
  ],
  inbox: ['inbox.file', 'inbox.reopen', 'inbox.defer', 'inbox.undefer'],
  organised: [
    'record.tag',
    'record.untag',
    'record.retag',
    'relation.add',
    'relation.remove',
    'record.set_sensitivity',
    'project.assign',
    'project.move_item',
  ],
  files: ['attachment.add', 'attachment.remove', 'attachment.restore', 'attachment.discard'],
  removed: ['record.archive', 'record.unarchive', 'record.trash', 'record.restore', 'record.purge', 'project.put_away'],
} as const satisfies Record<string, readonly string[]>;

export type ActionGroupName = keyof typeof actionGroups;

export const actionGroupNames = Object.keys(actionGroups) as ActionGroupName[];

/** The message naming what was done. Changes made before actions were kept are named by what changed. */
export const historyActionKey = (entry: HistoryEntry): string =>
  entry.action ? `history.action.${entry.action}` : `history.change.${entry.change}`;

/** The message standing for a record whose title is not shown. */
export const hiddenRecordKey = (state: HistoryEntry['state']) =>
  state === 'restricted'
    ? ('history.restrictedRecord' as const)
    : state === 'trashed'
      ? ('history.trashedRecord' as const)
      : ('history.hiddenRecord' as const);

/** Something done offline reaches the host well after it was done. */
export const receivedLater = (entry: HistoryEntry): boolean =>
  new Date(entry.recordedAt).getTime() - new Date(entry.at).getTime() > 5 * 60_000;
