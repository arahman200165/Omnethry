/**
 * Until pairing arrives (M04) only debug builds talk to a host: the development
 * one on this computer, reached through `adb reverse`. Release builds allow no
 * unencrypted traffic and have no host to call.
 */
export const hostUrl: string | null = __DEV__ ? 'http://127.0.0.1:5180' : null;
