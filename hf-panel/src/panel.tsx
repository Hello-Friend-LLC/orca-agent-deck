import {
  Badge,
  Box,
  Button,
  Callout,
  Collapsible,
  Row,
  Select,
  Spinner,
  Stack,
  Tab,
  Tabs,
  Text,
  atom,
  on,
  plugin,
  read,
  set,
} from 'orca';
import type { PanelContext } from 'orca';
import { FilterBuilder } from './filter-builder.tsx';
import { DEFAULT_AGENT_CONDITIONS, NO_CONDITIONS } from './filters.ts';
import type { Conditions, FilterQuery, FilterTab } from './filters.ts';
import type { Item, Section, Snapshot } from './protocol.ts';

const data = atom<Snapshot | null>(null);
const busy = atom(false);
const failure = atom('');
const tab = atom<Section['id']>('session');
const manual = atom('auto');
const filters = atom<Partial<Record<FilterTab, Conditions>>>({});
const drafts = atom<Partial<Record<FilterTab, Conditions>>>({});
const loadedFilter = atom<FilterQuery | null>(null);
let generation = 0;
let scope: AbortSignal | undefined;

const defaults = (section: FilterTab) =>
  section === 'agents' ? DEFAULT_AGENT_CONDITIONS : NO_CONDITIONS;
const applied = (section: FilterTab) => read(filters)[section] ?? defaults(section);
const selectedSession = () => (read(manual) === 'auto' ? undefined : read(manual));

function resultsMatch(section: FilterTab) {
  const loaded = read(loadedFilter);
  const actual = loaded?.section === section ? loaded.groups : defaults(section);
  return JSON.stringify(actual) === JSON.stringify(applied(section));
}

async function refresh(selected?: string, section = read(tab)) {
  const request = ++generation;
  const filter = section === 'session' ? undefined : { section, groups: applied(section) };
  set(busy, true);
  set(failure, '');
  try {
    const input = { ...(selected ? { selected } : {}), ...(filter ? { filter } : {}) };
    const value = await plugin.request('hf.snapshot', input, {
      signal: scope,
      timeoutMs: 22_000,
    });
    if (request === generation) {
      set(loadedFilter, filter ?? null);
      set(data, value);
    }
  } catch {
    if (request === generation && !scope?.aborted) set(failure, 'HF Workspace could not refresh.');
  } finally {
    if (request === generation) set(busy, false);
  }
}

export function setup(ctx: PanelContext) {
  scope = ctx.signal;
  let workspace: string | undefined;
  void refresh();
  ctx.subscriptions.push(
    on('workspace.changed', ({ context }) => {
      if (context?.workspaceId === workspace) return;
      workspace = context?.workspaceId;
      set(data, null);
      set(manual, 'auto');
      void refresh();
    }),
  );
  // HF memory and todo changes are external to Orca. Refresh the active view only.
  const timer = setInterval(() => {
    if (read(ctx.visible) && !read(busy)) void refresh(selectedSession());
  }, 15_000);
  return () => {
    generation++;
    clearInterval(timer);
  };
}

const tone = (state: string) => {
  if (state === 'working' || state === 'running' || state === 'active') return 'success';
  if (state === 'waiting' || state === 'blocked' || state === 'failed') return 'danger';
  if (state === 'open' || state === 'paused' || state === 'needs owner') return 'warning';
  return 'neutral';
};

function Entry({ row, compact }: { row: Item; compact: boolean }) {
  if (compact) {
    const title = Array.from(row.title);
    const clipped = title.length > 90;
    if (clipped || row.detail) {
      const preview = clipped ? title.slice(0, 89).join('').trimEnd() + '…' : row.title;
      return (
        <Collapsible title={preview} description={row.state}>
          {clipped && <Text weight="semibold">{row.title}</Text>}
          {row.detail && <Text muted>{row.detail}</Text>}
        </Collapsible>
      );
    }
  }
  return (
    <Box direction="column" gap="xs" padding="sm" border radius="md">
      <Row justify="between" align="start" gap="sm">
        <Text weight="semibold">{row.title}</Text>
        {row.state && <Badge tone={tone(row.state)}>{row.state}</Badge>}
      </Row>
      {row.detail && <Text muted>{row.detail}</Text>}
    </Box>
  );
}

function SectionRows({ section, filtered }: { section: Section; filtered: boolean }) {
  const { groups, items } = section;
  if (groups?.length) {
    return (
      <Stack gap="xs">
        {groups.map((group) => {
          const open = group.items.filter((row) =>
            ['open', 'in_progress', 'blocked'].includes(row.state ?? ''),
          ).length;
          return (
            <Collapsible
              key={encodeURIComponent(group.id)}
              title={group.label}
              description={
                section.id === 'todos'
                  ? `${open} open · ${group.items.length} shown`
                  : `${group.items.length} shown`
              }
              defaultOpen={groups.length === 1}
            >
              <Stack gap="xs">
                {group.items.map((row) => (
                  <Entry key={row.id} row={row} compact />
                ))}
              </Stack>
            </Collapsible>
          );
        })}
      </Stack>
    );
  }
  if (items?.length) {
    return (
      <Stack gap="sm">
        {items.map((row) => (
          <Entry key={row.id} row={row} compact={section.id === 'reports'} />
        ))}
      </Stack>
    );
  }
  return (
    <Text size="sm" muted>
      {filtered ? 'No records match these filters.' : section.empty}
    </Text>
  );
}

function FilteredSection({ section }: { section: Section & { id: FilterTab } }) {
  const id = section.id;
  const rules = applied(id);
  const draft = read(drafts)[id] ?? rules;
  const apply = (groups: Conditions) => {
    set(filters, { ...read(filters), [id]: groups });
    set(drafts, { ...read(drafts), [id]: groups });
    void refresh(selectedSession(), id);
  };
  return (
    <Stack gap="sm">
      <FilterBuilder
        section={id}
        applied={rules}
        draft={draft}
        owners={section.owners ?? []}
        busy={read(busy)}
        onDraft={(groups) => set(drafts, { ...read(drafts), [id]: groups })}
        onApply={apply}
        onReset={() => apply(defaults(id))}
      />
      {resultsMatch(id) ? (
        <SectionRows section={section} filtered={rules.length > 0} />
      ) : (
        <Text size="sm" muted>
          {read(failure) ? 'Could not load filtered results.' : 'Updating results…'}
        </Text>
      )}
    </Stack>
  );
}

export default function HfWorkspace() {
  const result = read(data);
  const loading = read(busy);
  const error = read(failure);
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        {result?.workspace ? (
          <Text truncate weight="semibold">
            {result.workspace}
          </Text>
        ) : (
          <Text>Session</Text>
        )}
        <Button
          icon="refresh"
          variant="ghost"
          size="sm"
          disabled={loading}
          onPress={() => refresh(selectedSession())}
        >
          Refresh
        </Button>
      </Row>
      {error && <Callout tone="warning">{error}</Callout>}
      {loading && !result && <Spinner label="Loading session" />}
      {result && (
        <Stack gap="sm">
          {result.sessions.length > 0 && (
            <Select
              label="Agent session"
              value={read(manual)}
              options={[
                { value: 'auto', label: 'Follow active session' },
                ...result.sessions.map((item) => ({ value: item.key, label: item.title })),
              ]}
              onChange={(selected) => {
                set(manual, selected);
                void refresh(selected === 'auto' ? undefined : selected);
              }}
            />
          )}
          <Text size="sm" muted>
            {result.source}
          </Text>
          <Tabs
            label="HF Workspace sections"
            value={read(tab)}
            onChange={(value) => {
              const next = value as Section['id'];
              set(tab, next);
              if (next !== 'session' && (!resultsMatch(next) || read(busy))) {
                void refresh(selectedSession(), next);
              }
            }}
          >
            {result.sections.map((section) => (
              <Tab key={section.id} value={section.id} label={section.label}>
                {section.id === 'session' ? (
                  <SectionRows
                    key={result.selected || undefined}
                    section={section}
                    filtered={false}
                  />
                ) : (
                  <FilteredSection
                    key={result.selected || undefined}
                    section={{ ...section, id: section.id }}
                  />
                )}
              </Tab>
            ))}
          </Tabs>
        </Stack>
      )}
    </Stack>
  );
}
