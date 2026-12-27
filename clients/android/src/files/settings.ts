import AsyncStorage from '@react-native-async-storage/async-storage';

/** How this phone takes and prepares files. Nothing secret. */
export interface FileSettings {
  /** The camera built into the app, or the phone's own. */
  camera: 'app' | 'system';
  removeLocation: boolean;
}

export const defaultFileSettings: FileSettings = { camera: 'app', removeLocation: true };

const key = 'omnethry.files';

export const fileSettings = {
  async read(): Promise<FileSettings> {
    const stored = await AsyncStorage.getItem(key).catch(() => null);
    return { ...defaultFileSettings, ...(stored ? (JSON.parse(stored) as Partial<FileSettings>) : {}) };
  },
  save: (settings: FileSettings) => AsyncStorage.setItem(key, JSON.stringify(settings)),
};
