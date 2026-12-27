import { useEffect, useState } from 'react';
import type { StagedFile } from '../device/native';
import { fileSettings } from './settings';

/** The state an `Attacher` works on. The location toggle starts as the settings say. */
export function useAttachments(initial: StagedFile[] = []) {
  const [files, setFiles] = useState<StagedFile[]>(initial);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [preferred, setPreferred] = useState(true);
  const any = files.length > 0;

  // Read again for each new set, so that a setting changed since is what counts.
  useEffect(() => {
    let live = true;
    void fileSettings.read().then((settings) => live && setPreferred(settings.removeLocation));
    return () => {
      live = false;
    };
  }, [any]);

  return {
    files,
    setFiles,
    removeLocation: chosen ?? preferred,
    setRemoveLocation: setChosen,
    reset() {
      setFiles([]);
      setChosen(null);
    },
  };
}
