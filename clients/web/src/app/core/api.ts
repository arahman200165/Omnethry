import { ApiError } from '@omnethry/contracts';
import { MessageKey, MessageValues } from '@omnethry/design';

export { ApiError, call } from '@omnethry/contracts';

export interface Message {
  key: MessageKey;
  values?: MessageValues;
}

const messages: Partial<Record<string, MessageKey>> = {
  'host.unreachable': 'error.unreachable',
  'request.invalid_fields': 'error.fields',
  'auth.invalid_credentials': 'error.invalidCredentials',
  'setup.code_invalid': 'error.setupCode',
  'setup.already_claimed': 'error.alreadyClaimed',
  'recovery.code_invalid': 'error.recoveryCode',
  epoch_mismatch: 'error.hostChanged',
  'command.expired': 'error.commandExpired',
  'host.local_only': 'devices.hostOnly',
  revision_conflict: 'error.changedElsewhere',
  'record.trashed': 'error.changedElsewhere',
  'record.not_convertible': 'error.changedElsewhere',
  'inbox.closed': 'error.changedElsewhere',
  'record.not_note': 'note.blocked.notNote',
  'record.not_task': 'error.changedElsewhere',
  'record.not_project': 'error.changedElsewhere',
  'project.closed': 'error.projectClosed',
  'project.not_nested': 'error.changedElsewhere',
  'project.has_open_tasks': 'error.projectOpenTasks',
  'task.reopen_first': 'error.reopenFirst',
  'checklist.full': 'error.checklistFull',
  'commitment.past': 'error.commitmentPast',
  'commitment.changed': 'error.changedElsewhere',
  'commitment.unavailable': 'error.changedElsewhere',
  'commitment.full': 'error.commitmentFull',
  'reminder.restricted': 'error.reminderRestricted',
  'reminder.changed': 'error.changedElsewhere',
  'tag.exists': 'error.tagExists',
  'network.off': 'pair.needsNetwork',
  'files.quota_exceeded': 'error.quota',
  'files.disk_reserve': 'error.diskReserve',
  'storage.critical': 'error.storageCritical',
  'files.storage_failed': 'error.storageFailed',
  'file.removed': 'error.changedElsewhere',
  'file.unavailable': 'error.changedElsewhere',
  'file.not_quarantined': 'error.changedElsewhere',
};

export function describe(error: unknown): Message {
  if (!(error instanceof ApiError)) return { key: 'error.unexpected' };
  if (error.code === 'rate_limited') return { key: 'error.rateLimited', values: { seconds: error.retryAfterSeconds } };
  return { key: messages[error.code] ?? 'error.unexpected' };
}

const fieldMessages: Partial<Record<string, MessageKey>> = {
  'password.too_short': 'error.passwordTooShort',
  'password.too_long': 'error.passwordTooLong',
  'password.too_common': 'error.passwordTooCommon',
  'password.incorrect': 'error.passwordIncorrect',
  'user_name.invalid': 'error.userName',
  'preference.unsupported': 'error.unsupported',
  'device.label_invalid': 'error.deviceName',
  'network.address_unavailable': 'network.problem.address',
  'network.port_invalid': 'error.port',
  'tag.invalid': 'error.tagInvalid',
  'tag.too_long': 'error.tagTooLong',
  'tag.inside_itself': 'error.tagInside',
  'relation.self': 'error.linkSelf',
  'file.count': 'file.refused.tooMany',
  'priority.invalid': 'error.unsupported',
  'estimate.invalid': 'error.estimate',
  'date.invalid': 'error.date',
  'text.too_long': 'error.tooLong',
  'text.required': 'error.required',
  'task.reason_required': 'error.required',
  'files.cap_out_of_range': 'files.capInvalid',
  'reminder.past': 'error.reminderPast',
  'reminder.no_due': 'error.reminderNoDue',
  'reminder.full': 'error.reminderFull',
  'reminder.when': 'error.unsupported',
  'time.invalid': 'error.time',
  'time.required': 'error.time',
  'date.required': 'error.required',
  'zone.unknown': 'error.unsupported',
  'hours.order': 'error.hoursOrder',
  'hours.day': 'error.unsupported',
  'hours.buffer': 'error.buffer',
};

export function describeFields(error: unknown): Record<string, MessageKey> {
  if (!(error instanceof ApiError)) return {};
  return Object.fromEntries(
    Object.entries(error.fields).map(([field, codes]) => [field, fieldMessages[codes[0]] ?? 'error.unexpected']),
  );
}
