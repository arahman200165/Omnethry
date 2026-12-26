import * as BackgroundTask from 'expo-background-task';

/** The task Android runs now and then to send captures while the app is closed. */
export const sendTask = 'omnethry.send-captures';

/** Android decides the moment, no sooner than every 15 minutes and only with a network. */
export const schedule = () =>
  BackgroundTask.registerTaskAsync(sendTask, { minimumInterval: 15 }).catch(() => undefined);

export const unschedule = () => BackgroundTask.unregisterTaskAsync(sendTask).catch(() => undefined);
