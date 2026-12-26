/** Changes to a note's Markdown made by the toolbar and the `[[` shortcut. */
export interface Selection {
  start: number;
  end: number;
}

export interface Edited {
  body: string;
  selection: Selection;
}

export type Format = 'heading' | 'bold' | 'italic' | 'list' | 'task' | 'code';

export const formats: Format[] = ['heading', 'bold', 'italic', 'list', 'task', 'code'];

const prefixes = { heading: '## ', list: '- ', task: '- [ ] ' } as const;

export function insert(body: string, { start, end }: Selection, text: string): Edited {
  const at = start + text.length;
  return { body: body.slice(0, start) + text + body.slice(end), selection: { start: at, end: at } };
}

function wrap(body: string, { start, end }: Selection, mark: string, close = mark): Edited {
  return {
    body: body.slice(0, start) + mark + body.slice(start, end) + close + body.slice(end),
    selection: { start: start + mark.length, end: end + mark.length },
  };
}

export function format(body: string, selection: Selection, kind: Format): Edited {
  if (kind === 'bold') return wrap(body, selection, '**');
  if (kind === 'italic') return wrap(body, selection, '*');
  if (kind === 'code') {
    return body.slice(selection.start, selection.end).includes('\n')
      ? wrap(body, selection, '```\n', '\n```')
      : wrap(body, selection, '`');
  }

  // Line marks go in front of every line the selection touches.
  const prefix = prefixes[kind];
  const from = selection.start === 0 ? 0 : body.lastIndexOf('\n', selection.start - 1) + 1;
  const lines = body.slice(from, selection.end).split('\n');
  const marked = lines.map((line) => prefix + line).join('\n');
  return {
    body: body.slice(0, from) + marked + body.slice(selection.end),
    selection: { start: selection.start + prefix.length, end: selection.end + prefix.length * lines.length },
  };
}

/** Where `[[` has just been completed: the position after it, or null. */
export function linkOpened(before: string, after: string): number | null {
  const added = after.length - before.length;
  if (added <= 0) return null;
  let at = 0;
  while (at < before.length && before[at] === after[at]) at++;
  const end = at + added;
  return end >= 2 && after.slice(end - 2, end) === '[[' ? end : null;
}
