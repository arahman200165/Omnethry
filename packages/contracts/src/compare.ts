import { diffArrays, diffWordsWithSpace } from 'diff';

export interface Part {
  text: string;
  changed: boolean;
}

/** One line of a comparison. A side that has no line at this place is absent. */
export interface Row {
  left?: Part[];
  right?: Part[];
  changed: boolean;
}

/** Two texts line by line, with the words that differ marked on lines that correspond. */
export function compare(left: string, right: string): Row[] {
  const rows: Row[] = [];
  const same = (line: string) => [{ text: line, changed: false }];
  const all = (line: string) => [{ text: line, changed: true }];
  let removed: string[] = [];
  let added: string[] = [];

  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      const before = removed[i];
      const after = added[i];
      if (before !== undefined && after !== undefined) rows.push({ ...words(before, after), changed: true });
      else if (before !== undefined) rows.push({ left: all(before), changed: true });
      else rows.push({ right: all(after!), changed: true });
    }

    removed = [];
    added = [];
  };

  for (const change of diffArrays(lines(left), lines(right))) {
    if (change.removed) removed.push(...change.value);
    else if (change.added) added.push(...change.value);
    else {
      flush();
      for (const line of change.value) rows.push({ left: same(line), right: same(line), changed: false });
    }
  }

  flush();
  return rows;
}

const lines = (text: string) => (text === '' ? [] : text.replace(/\r\n?/g, '\n').split('\n'));

function words(before: string, after: string): { left: Part[]; right: Part[] } {
  const left: Part[] = [];
  const right: Part[] = [];
  for (const change of diffWordsWithSpace(before, after)) {
    if (!change.added) left.push({ text: change.value, changed: !!change.removed });
    if (!change.removed) right.push({ text: change.value, changed: !!change.added });
  }

  return { left, right };
}
