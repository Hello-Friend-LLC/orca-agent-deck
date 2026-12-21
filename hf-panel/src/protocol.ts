import type { FilterQuery, FilterTab } from './filters.ts';

export interface PanelSession {
  key: string;
  title: string;
  agent: string;
  state: string;
}

export interface Item {
  id: string;
  title: string;
  detail?: string;
  state?: string;
}

export interface ItemGroup {
  id: string;
  label: string;
  items: Item[];
}

export interface OwnerOption {
  value: string;
  label: string;
}

interface SectionLabels {
  id: 'session' | FilterTab;
  label: string;
  empty: string;
  owners?: OwnerOption[];
}

export type Section = SectionLabels &
  ({ items: Item[]; groups?: never } | { groups: ItemGroup[]; items?: never });

export interface Snapshot {
  workspace: string;
  sessions: PanelSession[];
  selected: string | null;
  source: string;
  sections: Section[];
}

declare module 'orca' {
  interface PluginRequests {
    'hf.snapshot': { input: { selected?: string; filter?: FilterQuery }; output: Snapshot };
  }
}
