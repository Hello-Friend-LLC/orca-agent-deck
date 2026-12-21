export type RecordTab = 'todos' | 'reports' | 'memory';
export type FilterTab = RecordTab | 'agents';
export type Field = 'title' | 'detail' | 'state' | 'owner' | 'kind' | 'activity';
export type Operator = 'contains' | 'notContains' | 'is' | 'isNot';
export interface Condition {
  field: Field;
  operator: Operator;
  value: string;
}
export type Conditions = Condition[][];
export interface FilterQuery {
  section: FilterTab;
  groups: Conditions;
}

export const MAX_CONDITIONS = 6;
export const MAX_VALUE_LENGTH = 80;
export const FIELDS: Record<FilterTab, { value: Field; label: string }[]> = {
  todos: [
    { value: 'title', label: 'Goal' },
    { value: 'state', label: 'Status' },
    { value: 'owner', label: 'Owner' },
    { value: 'detail', label: 'Details' },
  ],
  reports: [
    { value: 'title', label: 'Title' },
    { value: 'state', label: 'Status' },
    { value: 'kind', label: 'Kind' },
    { value: 'owner', label: 'Owner' },
    { value: 'detail', label: 'Details' },
  ],
  memory: [
    { value: 'title', label: 'Key or note' },
    { value: 'state', label: 'Status' },
    { value: 'owner', label: 'Owner' },
    { value: 'detail', label: 'Details' },
  ],
  agents: [
    { value: 'activity', label: 'Activity' },
    { value: 'title', label: 'Name' },
    { value: 'state', label: 'Status' },
    { value: 'detail', label: 'Description' },
  ],
};
export const OPERATORS: { value: Operator; label: string }[] = [
  { value: 'contains', label: 'contains' },
  { value: 'notContains', label: 'does not contain' },
  { value: 'is', label: 'is' },
  { value: 'isNot', label: 'is not' },
];

export const DEFAULT_AGENT_CONDITIONS: Conditions = [
  [{ field: 'activity', operator: 'is', value: 'active' }],
];
export const NO_CONDITIONS: Conditions = [];
const HIDE_DONE: Conditions = [[{ field: 'state', operator: 'isNot', value: 'done' }]];

export function defaultConditions(section: FilterTab): Conditions {
  return section === 'agents' ? DEFAULT_AGENT_CONDITIONS : HIDE_DONE;
}

export function sameConditions(a: Conditions, b: Conditions): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const activeStates = new Set([
  'active',
  'blocked',
  'pending',
  'permission',
  'queued',
  'running',
  'starting',
  'waiting',
  'working',
]);

export function activityOf(state: string | undefined): 'active' | 'inactive' {
  return activeStates.has(state?.trim().toLowerCase() ?? '') ? 'active' : 'inactive';
}

export function matchesConditions(
  groups: Conditions,
  valueOf: (field: Field) => string | undefined,
): boolean {
  return (
    !groups.length ||
    groups.some((group) =>
      group.every(({ field, operator, value }) => {
        const actual = valueOf(field)?.trim().toLowerCase() ?? '';
        const expected = value.trim().toLowerCase();
        switch (operator) {
          case 'contains':
            return actual.includes(expected);
          case 'notContains':
            return !actual.includes(expected);
          case 'is':
            return actual === expected;
          case 'isNot':
            return actual !== expected;
        }
      }),
    )
  );
}
