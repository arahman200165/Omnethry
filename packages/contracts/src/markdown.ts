import MarkdownIt from 'markdown-it';

/**
 * A note's Markdown as a plain tree, which each client draws with its own elements. Nothing is
 * ever turned into HTML, so pasted markup stays text.
 */
export type Inline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'break' }
  | { type: 'emphasis' | 'strong' | 'strike'; children: Inline[] }
  | { type: 'link'; href: string; children: Inline[] }
  | { type: 'record'; id: string; label: string; follows: boolean }
  /** Images are never fetched. They are shown as links where the address allows one. */
  | { type: 'image'; href: string | null; alt: string };

export interface ListItem {
  /** Set for a task list item. */
  checked?: boolean;
  children: Block[];
}

export type Block =
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'heading'; level: number; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'quote'; children: Block[] }
  | { type: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { type: 'table'; header: Inline[][]; rows: Inline[][][] }
  | { type: 'rule' };

const parser = new MarkdownIt({ html: false, linkify: false, typographer: false });

/** Every scheme is let through here and judged below, so that a refused one keeps its label. */
parser.validateLink = () => true;

type Token = ReturnType<typeof parser.parse>[number];

const WEB = /^(https?:\/\/|mailto:)/i;
const RECORD = /^omn:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export function parseMarkdown(body: string): Block[] {
  const tokens = parser.parse(body, {});
  let at = 0;

  function blocks(until?: string): Block[] {
    const found: Block[] = [];
    while (at < tokens.length) {
      const token = tokens[at++]!;
      if (token.type === until) break;
      switch (token.type) {
        case 'paragraph_open':
          found.push({ type: 'paragraph', children: nextInline() });
          at++;
          break;
        case 'heading_open':
          found.push({ type: 'heading', level: Number(token.tag.slice(1)), children: nextInline() });
          at++;
          break;
        case 'inline':
          found.push({ type: 'paragraph', children: inlines(token.children ?? []) });
          break;
        case 'fence':
        case 'code_block':
          found.push({ type: 'code', text: token.content.replace(/\n$/, '') });
          break;
        case 'hr':
          found.push({ type: 'rule' });
          break;
        case 'blockquote_open':
          found.push({ type: 'quote', children: blocks('blockquote_close') });
          break;
        case 'bullet_list_open':
          found.push({ type: 'list', ordered: false, start: 1, items: items('bullet_list_close') });
          break;
        case 'ordered_list_open': {
          const start = Number(token.attrGet('start') ?? 1);
          found.push({ type: 'list', ordered: true, start, items: items('ordered_list_close') });
          break;
        }
        case 'table_open':
          found.push(table());
          break;
      }
    }

    return found;
  }

  function nextInline(): Inline[] {
    return inlines(tokens[at++]?.children ?? []);
  }

  function items(until: string): ListItem[] {
    const found: ListItem[] = [];
    while (at < tokens.length) {
      const token = tokens[at++]!;
      if (token.type === until) break;
      if (token.type === 'list_item_open') found.push(task(blocks('list_item_close')));
    }

    return found;
  }

  function table(): Block {
    const header: Inline[][] = [];
    const rows: Inline[][][] = [];
    let inHead = false;
    while (at < tokens.length) {
      const token = tokens[at++]!;
      if (token.type === 'table_close') break;
      if (token.type === 'thead_open') inHead = true;
      else if (token.type === 'thead_close') inHead = false;
      else if (token.type === 'tr_open' && !inHead) rows.push([]);
      else if (token.type === 'inline') {
        (inHead ? header : rows.at(-1)!).push(inlines(token.children ?? []));
      }
    }

    return { type: 'table', header, rows };
  }

  return blocks();
}

/** `- [ ] something` and `- [x] something`. */
function task(children: Block[]): ListItem {
  const first = children[0];
  if (first?.type !== 'paragraph') return { children };

  const [start, ...rest] = first.children;
  const mark = start?.type === 'text' ? /^\[([ xX])\](\s+|$)/.exec(start.text) : null;
  if (!mark || start?.type !== 'text') return { children };

  const text = start.text.slice(mark[0].length);
  const remaining: Inline[] = text ? [{ type: 'text', text }, ...rest] : rest;
  return {
    checked: mark[1] !== ' ',
    children: [{ type: 'paragraph', children: remaining }, ...children.slice(1)],
  };
}

function inlines(tokens: Token[]): Inline[] {
  let at = 0;

  function read(until?: string): Inline[] {
    const found: Inline[] = [];
    const text = (value: string) => {
      const last = found.at(-1);
      if (last?.type === 'text') last.text += value;
      else if (value) found.push({ type: 'text', text: value });
    };

    while (at < tokens.length) {
      const token = tokens[at++]!;
      if (token.type === until) break;
      switch (token.type) {
        case 'text':
        case 'text_special':
          text(token.content);
          break;
        case 'softbreak':
        case 'hardbreak':
          found.push({ type: 'break' });
          break;
        case 'code_inline':
          found.push({ type: 'code', text: token.content });
          break;
        case 'em_open':
          found.push({ type: 'emphasis', children: read('em_close') });
          break;
        case 'strong_open':
          found.push({ type: 'strong', children: read('strong_close') });
          break;
        case 's_open':
          found.push({ type: 'strike', children: read('s_close') });
          break;
        case 'link_open':
          found.push(...link(token, read('link_close')));
          break;
        case 'image': {
          const src = String(token.attrGet('src') ?? '');
          found.push({ type: 'image', href: WEB.test(src) ? src : null, alt: token.content });
          break;
        }
        default:
          text(token.content);
      }
    }

    return found;
  }

  return read();
}

function link(token: Token, children: Inline[]): Inline[] {
  const href = String(token.attrGet('href') ?? '');
  const record = RECORD.exec(href);
  if (record) {
    const label = plainText(children);
    const written = token.attrGet('title');

    // A label still as the picker wrote it follows the record's title. So does one the host
    // masked because its record is restricted, for whoever may read that title.
    const follows = written === label || (!written && label === 'Protected item');
    return [{ type: 'record', id: record[1]!.toLowerCase(), label, follows }];
  }

  return WEB.test(href) ? [{ type: 'link', href, children }] : children;
}

export function plainText(children: Inline[]): string {
  return children
    .map((child) => {
      if (child.type === 'text' || child.type === 'code') return child.text;
      if (child.type === 'record') return child.label;
      if (child.type === 'image') return child.alt;
      if (child.type === 'break') return ' ';
      return plainText(child.children);
    })
    .join('');
}

/** The Markdown for a link to a record, which will follow that record's title. */
export function recordLink(id: string, title: string): string {
  const clean = title.replace(/\s+/g, ' ').trim();
  const label = clean.replace(/[\\`*_[\]<>&~]/g, '\\$&');
  const marker = clean.replace(/[\\"&]/g, '\\$&');
  return `[${label}](omn:${id} "${marker}")`;
}

/** A title for a note that was given none: its first line that says anything. */
export function titleFrom(body: string, fallback: string): string {
  for (const block of parseMarkdown(body)) {
    const line =
      block.type === 'paragraph' || block.type === 'heading'
        ? plainText(block.children)
        : block.type === 'list'
          ? block.items
              .map((item) => item.children[0])
              .map((first) => (first?.type === 'paragraph' ? plainText(first.children) : ''))[0]
          : block.type === 'code'
            ? block.text.split('\n')[0]
            : '';
    const trimmed = line?.trim();
    // By characters, so that one made of two code units is never cut in half.
    if (trimmed) return Array.from(trimmed).slice(0, 200).join('');
  }

  return fallback;
}
