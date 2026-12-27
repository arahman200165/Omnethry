// Searching and saved views, as the web and the phone both ask for them.
import type { components } from './schema';

export type FilterNode = components['schemas']['FilterNode'];
export type SearchRequest = components['schemas']['SearchRequest'];
export type SearchPage = components['schemas']['SearchPage'];
export type SearchItem = components['schemas']['SearchItem'];
export type SearchExcerpt = components['schemas']['SearchExcerpt'];
export type SearchSort = components['schemas']['SearchSort'];
export type SearchGroup = components['schemas']['SearchGroup'];
export type SearchIndexStatus = components['schemas']['SearchIndexStatus'];
export type SavedView = components['schemas']['SavedView'];
export type ViewDefinition = components['schemas']['ViewDefinition'];
export type ViewColumn = components['schemas']['ViewColumn'];

export const sorts: SearchSort[] = [
  'relevance',
  'updated',
  'created',
  'title',
  'priority',
  'due',
  'planned',
  'estimate',
];
export const groupings: SearchGroup[] = ['none', 'kind', 'tag', 'state', 'month', 'status', 'priority', 'project'];
export const columnNames: ViewColumn[] = [
  'kind',
  'tags',
  'state',
  'source',
  'status',
  'priority',
  'estimate',
  'due',
  'planned',
  'project',
  'created',
  'updated',
];

/**
 * The filters as the builder shows them: a list that must all hold, or any of which may. The host
 * accepts deeper trees; one made elsewhere that does not fit this shape is kept as it is.
 */
export interface FilterRow {
  field: FilterFieldName;
  values: string[];
  negate: boolean;
}

export interface FilterForm {
  match: 'all' | 'any';
  rows: FilterRow[];
}

/** The fields, and what each can be. Tags are the owner's own, and dates are two days. */
export const filterFields = {
  kind: ['capture', 'note', 'task', 'project'],
  state: ['active', 'archived', 'trashed'],
  inbox: ['inbox', 'deferred', 'filed'],
  tag: [],
  lens: ['work', 'personal'],
  source: ['web', 'android', 'androidshare'],
  file: ['any', 'image', 'pdf'],
  created: [],
  updated: [],
  // Tasks and projects.
  status: ['open', 'doing', 'waiting', 'done', 'cancelled'],
  priority: ['p1', 'p2', 'p3', 'p4', 'none'],
  // The owner's projects, and `none`.
  project: ['none'],
  projectStatus: ['active', 'onHold', 'completed', 'cancelled'],
  onHold: ['yes', 'no'],
  due: [],
  planned: [],
} as const satisfies Record<string, readonly string[]>;

export type FilterFieldName = keyof typeof filterFields;

export const fieldNames = Object.keys(filterFields) as FilterFieldName[];

const dateFields: readonly FilterFieldName[] = ['due', 'planned', 'created', 'updated'];
export const isDateField = (field: FilterFieldName): boolean => dateFields.includes(field);

export const emptyForm = (): FilterForm => ({ match: 'all', rows: [] });

export const newRow = (field: FilterFieldName): FilterRow => ({
  field,
  values: isDateField(field) ? ['', ''] : [],
  negate: false,
});

/** A row still being filled in asks for nothing yet. */
const complete = (row: FilterRow): boolean => row.values.some((value) => value !== '');

export function toNode(form: FilterForm): FilterNode | null {
  const nodes = form.rows.filter(complete).map((row): FilterNode => {
    const leaf = { field: row.field, values: [...row.values] };
    return row.negate ? { not: leaf } : leaf;
  });
  if (nodes.length === 0) return null;
  return nodes.length === 1 ? nodes[0]! : { [form.match]: nodes };
}

export function fromNode(node: FilterNode | null | undefined): FilterForm | null {
  if (!node) return emptyForm();
  const match = node.any ? 'any' : 'all';
  const nodes = node.all ?? node.any ?? [node];
  const rows = nodes.map(toRow);
  return rows.every((row) => row !== null) ? { match, rows } : null;
}

function toRow(node: FilterNode): FilterRow | null {
  const leaf = node.not ?? node;
  const field = leaf.field as FilterFieldName | null | undefined;
  if (!field || !Object.hasOwn(filterFields, field) || !leaf.values) return null;
  return { field, values: [...leaf.values], negate: !!node.not };
}

export const defaultColumns: ViewColumn[] = ['kind', 'tags', 'updated'];

/** Everything that decides what a search shows. */
export interface Criteria {
  query: string;
  literal: boolean;
  filters: FilterForm;
  /** A filter the builder cannot show, kept as the view holds it. */
  custom: FilterNode | null;
  sort: SearchSort;
  group: SearchGroup;
  columns: ViewColumn[];
  pinned: string[];
}

export const emptyCriteria = (): Criteria => ({
  query: '',
  literal: false,
  filters: emptyForm(),
  custom: null,
  sort: 'relevance',
  group: 'none',
  columns: [...defaultColumns],
  pinned: [],
});

export function definitionOf(criteria: Criteria): ViewDefinition {
  return {
    query: criteria.query.trim() || null,
    literal: criteria.literal,
    filter: criteria.custom ?? toNode(criteria.filters),
    sort: criteria.sort,
    group: criteria.group,
    columns: criteria.columns,
    pinned: criteria.pinned,
  };
}

export function criteriaOf(definition: ViewDefinition): Criteria {
  const filters = fromNode(definition.filter);
  return {
    query: definition.query ?? '',
    literal: definition.literal,
    filters: filters ?? emptyForm(),
    custom: filters ? null : (definition.filter ?? null),
    sort: definition.sort ?? 'relevance',
    group: definition.group ?? 'none',
    columns: definition.columns ?? [...defaultColumns],
    pinned: definition.pinned ?? [],
  };
}

export function requestOf(criteria: Criteria, includeRestricted: boolean, cursor?: string): SearchRequest {
  const definition = definitionOf(criteria);
  return {
    query: definition.query,
    literal: criteria.literal,
    filter: definition.filter,
    sort: criteria.sort,
    group: criteria.group,
    includeRestricted,
    pinned: criteria.pinned.length ? criteria.pinned : null,
    cursor: cursor ?? null,
  };
}

/** Text cut into the parts that matched and those between them. */
export function excerptParts({ text, highlights }: SearchExcerpt): { text: string; matched: boolean }[] {
  const parts: { text: string; matched: boolean }[] = [];
  let end = 0;
  for (const highlight of highlights) {
    const start = Math.max(Number(highlight.start), end);
    const stop = Number(highlight.start) + Number(highlight.length);
    if (stop <= start) continue;
    if (start > end) parts.push({ text: text.slice(end, start), matched: false });
    parts.push({ text: text.slice(start, stop), matched: true });
    end = stop;
  }

  if (end < text.length) parts.push({ text: text.slice(end), matched: false });
  return parts;
}

/** The message naming where a result was captured. The index spells sources in lower case. */
export const sourceMessage = (source: string) =>
  source === 'androidshare' ? ('source.androidShare' as const) : (`source.${source}` as const);
