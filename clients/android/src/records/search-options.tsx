import type { ProjectSummary } from '@omnethry/contracts/planning';
import type { TagInfo } from './api';
import {
  fieldNames,
  filterFields,
  isDateField,
  newRow,
  columnNames,
  groupings,
  sorts,
  type Criteria,
  type FilterFieldName,
  type FilterForm,
  type FilterRow,
  type SearchGroup,
  type SearchSort,
} from '@omnethry/contracts/search';
import type { MessageKey } from '@omnethry/design';
import { View } from 'react-native';
import { t } from '../i18n';
import { Body, Button, Checkbox, Field, Panel, Segments, Select, Sheet, styles } from '../ui';

const fieldLabel = (field: FilterFieldName) => t(`filter.field.${field}` as MessageKey);

/** The filters and the layout of a search: each filter is one thing a record must be, or must not. */
export function SearchOptions({
  criteria,
  tags,
  projects,
  change,
  onClose,
}: {
  criteria: Criteria;
  tags: TagInfo[];
  projects: ProjectSummary[];
  change: (patch: Partial<Criteria>) => void;
  onClose: () => void;
}) {
  return (
    <Sheet title={t('search.filtersAndLayout')} onClose={onClose}>
      {criteria.custom ? (
        <>
          <Body muted>{t('filter.custom')}</Body>
          <Button label={t('filter.replace')} onPress={() => change({ custom: null })} />
        </>
      ) : (
        <Filters form={criteria.filters} tags={tags} projects={projects} changed={(filters) => change({ filters })} />
      )}
      <Select
        label={t('search.sort')}
        value={criteria.sort ?? 'relevance'}
        options={sorts.map((value) => ({ value, label: t(`search.sort.${value}` as MessageKey) }))}
        onChange={(sort) => change({ sort: sort as SearchSort })}
      />
      <Select
        label={t('search.group')}
        value={criteria.group ?? 'none'}
        options={groupings.map((value) => ({ value, label: t(`search.group.${value}` as MessageKey) }))}
        onChange={(group) => change({ group: group as SearchGroup })}
      />
      <Body muted>{t('search.columns')}</Body>
      <View>
        {columnNames.map((name) => (
          <Checkbox
            key={name}
            label={t(`search.column.${name}` as MessageKey)}
            checked={criteria.columns.includes(name)}
            onChange={(on) =>
              change({
                columns: columnNames.filter((other) => (other === name ? on : criteria.columns.includes(other))),
              })
            }
          />
        ))}
      </View>
      <Button label={t('common.close')} primary onPress={onClose} />
    </Sheet>
  );
}

function Filters({
  form,
  tags,
  projects,
  changed,
}: {
  form: FilterForm;
  tags: TagInfo[];
  projects: ProjectSummary[];
  changed: (form: FilterForm) => void;
}) {
  const patch = (index: number, row: Partial<FilterRow>) =>
    changed({ ...form, rows: form.rows.map((old, at) => (at === index ? { ...old, ...row } : old)) });

  const options = (field: FilterFieldName) => {
    if (field === 'tag') return tags.map((tag) => ({ value: tag.id, label: tag.path }));
    const fixed = filterFields[field].map((value) => ({
      value: value as string,
      label: t(`filter.value.${field}.${value}` as MessageKey),
    }));
    if (field !== 'project') return fixed;
    return [...projects.map((project) => ({ value: project.id, label: project.title })), ...fixed];
  };

  return (
    <>
      {form.rows.length > 1 && (
        <Segments<'all' | 'any'>
          label={t('filter.match')}
          value={form.match}
          onChange={(match) => changed({ ...form, match })}
          options={[
            { value: 'all', label: t('filter.all') },
            { value: 'any', label: t('filter.any') },
          ]}
        />
      )}
      {form.rows.map((row, index) => (
        <Panel key={index} title={fieldLabel(row.field)}>
          <Checkbox label={t('filter.not')} checked={row.negate} onChange={(negate) => patch(index, { negate })} />
          {isDateField(row.field) ? (
            (['activity.from', 'activity.to'] as const).map((label, end) => (
              <Field
                key={label}
                label={t(label)}
                value={row.values[end] ?? ''}
                placeholder="2026-01-31"
                keyboardType="numbers-and-punctuation"
                maxLength={10}
                onChangeText={(typed) => {
                  const values = [...row.values];
                  values[end] = typed;
                  patch(index, { values });
                }}
              />
            ))
          ) : (
            <View>
              {options(row.field).map((option) => (
                <Checkbox
                  key={option.value}
                  label={option.label}
                  checked={row.values.includes(option.value)}
                  onChange={(on) => {
                    const others = row.values.filter((value) => value !== option.value);
                    patch(index, { values: on ? [...others, option.value] : others });
                  }}
                />
              ))}
              {row.field === 'tag' && tags.length === 0 && <Body muted>{t('filter.noTags')}</Body>}
            </View>
          )}
          <Button
            label={t('filter.remove')}
            onPress={() => changed({ ...form, rows: form.rows.filter((_, at) => at !== index) })}
          />
        </Panel>
      ))}
      <View style={styles.field}>
        <Select
          label={t('filter.add')}
          value=""
          options={[
            { value: '', label: t('filter.choose') },
            ...fieldNames.map((field) => ({ value: field as string, label: fieldLabel(field) })),
          ]}
          onChange={(field) => {
            if (field) changed({ ...form, rows: [...form.rows, newRow(field as FilterFieldName)] });
          }}
        />
      </View>
    </>
  );
}
