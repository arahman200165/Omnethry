import { FilterNode } from './search';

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
  kind: ['capture', 'note', 'task'],
  state: ['active', 'archived', 'trashed'],
  inbox: ['inbox', 'deferred', 'filed'],
  tag: [],
  lens: ['work', 'personal'],
  source: ['web', 'android', 'androidshare'],
  created: [],
  updated: [],
} as const satisfies Record<string, readonly string[]>;

export type FilterFieldName = keyof typeof filterFields;

export const fieldNames = Object.keys(filterFields) as FilterFieldName[];

export const isDateField = (field: FilterFieldName): boolean => field === 'created' || field === 'updated';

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
