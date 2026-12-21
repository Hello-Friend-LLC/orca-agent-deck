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

interface SectionLabels {
  id: string;
  label: string;
  empty: string;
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
    'hf.snapshot': { input: { selected?: string }; output: Snapshot };
  }
}
