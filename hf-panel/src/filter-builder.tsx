import { Box, Button, Collapsible, IconButton, Input, Row, Select, Stack, Text } from 'orca';
import {
  FIELDS,
  MAX_CONDITIONS,
  MAX_VALUE_LENGTH,
  OPERATORS,
  defaultConditions,
  sameConditions,
} from './filters.ts';
import type { Condition, Conditions, Field, FilterTab, Operator } from './filters.ts';
import type { OwnerOption } from './protocol.ts';

const activity = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];

const todoStates = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'done', label: 'Done' },
  { value: 'dropped', label: 'Dropped' },
  { value: 'promoted', label: 'Promoted' },
];
const reportStates = [
  { value: 'captured', label: 'Captured' },
  { value: 'needs owner', label: 'Needs owner' },
  ...todoStates.filter(({ value }) => value !== 'in_progress' && value !== 'blocked'),
];

function choices(section: FilterTab, field: Field, owners: OwnerOption[]) {
  if (field === 'activity') return activity;
  if (field === 'owner') return owners;
  if (field === 'state' && section === 'todos') return todoStates;
  if (field === 'state' && section === 'reports') return reportStates;
  if (field === 'state' && section === 'memory')
    return [
      { value: 'active', label: 'Active' },
      { value: 'done', label: 'Done' },
    ];
}

const equality = OPERATORS.filter(({ value }) => value === 'is' || value === 'isNot');
const start = (section: FilterTab, field: Field): Condition => ({
  field,
  operator: choices(section, field, []) ? 'is' : 'contains',
  value: field === 'activity' ? 'active' : '',
});

interface Props {
  section: FilterTab;
  applied: Conditions;
  draft: Conditions;
  owners: OwnerOption[];
  busy: boolean;
  onDraft: (draft: Conditions) => void;
  onApply: (groups: Conditions) => void;
  onReset: () => void;
}

export function FilterBuilder({
  section,
  applied,
  draft,
  owners,
  busy,
  onDraft,
  onApply,
  onReset,
}: Props) {
  const fields = FIELDS[section];
  const count = applied.flat().length;
  const initial = defaultConditions(section);
  const isDefault = sameConditions(applied, initial);
  const defaultLabel = section === 'agents' ? 'Active only' : 'Done hidden';
  const room = draft.flat().length < MAX_CONDITIONS;
  const changed = !sameConditions(draft, applied);
  const canReset = changed || !isDefault;
  const update = (gi: number, ci: number, rule: Condition) =>
    onDraft(
      draft.map((group, g) => (g === gi ? group.map((row, c) => (c === ci ? rule : row)) : group)),
    );
  const remove = (gi: number, ci: number) =>
    onDraft(
      draft
        .map((group, g) => (g === gi ? group.filter((_, c) => c !== ci) : group))
        .filter((g) => g.length),
    );
  const add = (gi?: number) => {
    const rule = start(section, fields[0]!.value);
    onDraft(
      gi === undefined ? [...draft, [rule]] : draft.map((g, i) => (i === gi ? [...g, rule] : g)),
    );
  };

  return (
    <Collapsible
      title="Filters"
      description={isDefault ? defaultLabel : count ? `${count} applied` : undefined}
    >
      <Stack gap="sm">
        {draft.map((group, gi) => (
          <Stack key={gi} gap="xs">
            {gi > 0 && (
              <Text size="sm" weight="semibold">
                OR
              </Text>
            )}
            <Box direction="column" gap="sm" padding="sm" border radius="md">
              {group.map((rule, ci) => {
                const options = choices(section, rule.field, owners);
                const values =
                  options && rule.value && !options.some(({ value }) => value === rule.value)
                    ? [...options, { value: rule.value, label: rule.value }]
                    : options;
                return (
                  <Stack key={ci} gap="xs">
                    <Row align="center" justify="between">
                      <Text size="sm" muted>
                        {ci > 0 ? 'AND' : 'Condition'}
                      </Text>
                      <IconButton
                        icon="close"
                        label="Remove condition"
                        size="sm"
                        variant="ghost"
                        onPress={() => remove(gi, ci)}
                      />
                    </Row>
                    <Row gap="xs">
                      <Box grow minWidth={0}>
                        <Select
                          label="Field"
                          labelHidden
                          options={fields}
                          value={rule.field}
                          onChange={(field) => update(gi, ci, start(section, field as Field))}
                        />
                      </Box>
                      <Box grow minWidth={0}>
                        <Select
                          label="Operator"
                          labelHidden
                          options={options ? equality : OPERATORS}
                          value={rule.operator}
                          onChange={(operator) =>
                            update(gi, ci, { ...rule, operator: operator as Operator })
                          }
                        />
                      </Box>
                    </Row>
                    {values ? (
                      <Select
                        label="Value"
                        labelHidden
                        placeholder="Choose a value"
                        options={values}
                        value={rule.value}
                        onChange={(value) => update(gi, ci, { ...rule, value })}
                      />
                    ) : (
                      <Input
                        label="Value"
                        labelHidden
                        placeholder="Enter a value"
                        maxLength={MAX_VALUE_LENGTH}
                        value={rule.value}
                        onChange={(value) => update(gi, ci, { ...rule, value })}
                      />
                    )}
                  </Stack>
                );
              })}
              <Button size="sm" variant="ghost" icon="add" disabled={!room} onPress={() => add(gi)}>
                Add AND condition
              </Button>
            </Box>
          </Stack>
        ))}
        <Button size="sm" variant="ghost" icon="add" disabled={!room} onPress={() => add()}>
          {draft.length ? 'Add OR group' : 'Add condition'}
        </Button>
        <Row gap="xs" wrap>
          <Button
            size="sm"
            variant="solid"
            disabled={busy || !changed || draft.flat().some(({ value }) => !value.trim())}
            onPress={() => onApply(draft)}
          >
            Apply
          </Button>
          <Button size="sm" variant="ghost" disabled={busy || !canReset} onPress={onReset}>
            Reset
          </Button>
        </Row>
      </Stack>
    </Collapsible>
  );
}
