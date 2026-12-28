import { useEffect, useState } from 'react';
import { AppState, PermissionsAndroid } from 'react-native';
import { useDevice } from '../device/context';
import { native } from '../device/native';
import { t } from '../i18n';
import { Body, Button, Checkbox, Panel } from '../ui';
import { checkTrash, notifying, notifyingTrash, setNotifying, setNotifyingTrash, syncReminders } from './notify';

/** Whether this phone says when a reminder is due. It works as a queue in Today either way. */
export function NotifyPanel() {
  const { link } = useDevice();
  const [on, setOn] = useState(false);
  const [access, setAccess] = useState(() => native.reminderAccess());

  const [trash, setTrash] = useState(false);

  useEffect(() => {
    void notifying().then(setOn);
    void notifyingTrash().then(setTrash);
  }, []);
  // What Android allows is changed on its own pages, so look again on coming back.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      setAccess(native.reminderAccess());
      if (link) void syncReminders(link).catch(() => undefined);
    });
    return () => subscription.remove();
  }, [link]);

  const change = async (next: boolean) => {
    setOn(next);
    // Asked only when the owner asks to be notified. Refusing leaves the queue as it was.
    if (next) await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS').catch(() => undefined);
    await setNotifying(next);
    setAccess(native.reminderAccess());
    if (next && link) await syncReminders(link).catch(() => undefined);
  };

  const changeTrash = async (next: boolean) => {
    setTrash(next);
    if (next) await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS').catch(() => undefined);
    await setNotifyingTrash(next);
    setAccess(native.reminderAccess());
    if (next && link) await checkTrash(link).catch(() => undefined);
  };

  return (
    <Panel title={t('phone.reminder.title')}>
      <Checkbox label={t('phone.reminder.notify')} checked={on} onChange={(next) => void change(next)} />
      <Body muted>{t('phone.reminder.hint')}</Body>
      <Checkbox label={t('phone.trash.notify')} checked={trash} onChange={(next) => void changeTrash(next)} />
      {(on || trash) && !access.notifications && (
        <>
          <Body error>{t('phone.reminder.denied')}</Body>
          <Button label={t('phone.reminder.settings')} onPress={() => native.openNotificationSettings()} />
        </>
      )}
      {on && access.notifications && !access.exact && (
        <>
          <Body muted>{t('phone.reminder.inexact')}</Body>
          <Button label={t('phone.reminder.exact')} onPress={() => native.openExactAlarmSettings()} />
        </>
      )}
    </Panel>
  );
}
