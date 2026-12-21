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
import type { Item, Section, Snapshot } from './protocol.ts';

const data = atom<Snapshot | null>(null);
const busy = atom(false);
const failure = atom('');
const tab = atom('session');
const manual = atom('auto');
let generation = 0;
let scope: AbortSignal | undefined;

async function refresh(selected?: string) {
  const request = ++generation;
  set(busy, true);
  set(failure, '');
  try {
    const value = await plugin.request('hf.snapshot', selected ? { selected } : {}, {
      signal: scope,
      timeoutMs: 22_000,
    });
    if (request === generation) set(data, value);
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
    if (read(ctx.visible) && !read(busy))
      void refresh(read(manual) === 'auto' ? undefined : read(manual));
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

function SectionRows({ section }: { section: Section }) {
  const { groups, items } = section;
  if (groups?.length) {
    return (
      <Stack gap="xs">
        {groups.map((group) => {
          const open = group.items.filter((row) => row.state === 'open').length;
          return (
            <Collapsible
              key={encodeURIComponent(group.id)}
              title={group.label}
              description={`${open} open · ${group.items.length} shown`}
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
      {section.empty}
    </Text>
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
          onPress={() => refresh(read(manual) === 'auto' ? undefined : read(manual))}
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
            onChange={(value) => set(tab, value)}
          >
            {result.sections.map((section) => (
              <Tab key={section.id} value={section.id} label={section.label}>
                <SectionRows key={result.selected || undefined} section={section} />
              </Tab>
            ))}
          </Tabs>
        </Stack>
      )}
    </Stack>
  );
}
