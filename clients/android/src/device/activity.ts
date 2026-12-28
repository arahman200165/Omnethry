/**
 * When the owner last did something in the app, so that restricted records can be hidden after a
 * pause, and whether the app has put a camera or a picker over itself, which is not leaving it.
 */
let last = Date.now();
const chooserMs = 5 * 60_000;
let chooserUntil = 0;

export const activity = {
  touch(): void {
    last = Date.now();
  },
  last: () => last,
};

export const choosing = () => Date.now() < chooserUntil;

export function doneChoosing(): void {
  chooserUntil = 0;
}

/**
 * Runs something that shows the camera, a picker or the fingerprint prompt over the app. Coming back
 * from it needs no unlock: the owner never left.
 */
export async function whileChoosing<T>(show: () => Promise<T>): Promise<T> {
  chooserUntil = Date.now() + chooserMs;
  try {
    return await show();
  } finally {
    // The app's return can be heard of just after the answer. Nothing later is excused.
    setTimeout(doneChoosing, 2000);
  }
}
