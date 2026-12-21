import { defineCheck } from 'orca/testing';
import { sample } from './fixture.ts';
export default defineCheck({
  workspace: { requests: { 'hf.snapshot': () => sample } },
  unlinked: {
    requests: {
      'hf.snapshot': () => ({
        ...sample,
        sessions: [],
        selected: null,
        source: 'Select a workspace in Orca.',
      }),
    },
  },
});
