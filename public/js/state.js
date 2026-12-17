// Shared mutable state across modules.
// Primitives go on `state`; collections are exported directly (mutable).

export const DEFAULT_FOLDER = 'Sıralanmamış';

export const pendingEntries = new Map();   // jobId → {data, el}
export const sentenceItems = new Map();    // sentenceIndex → log DOM element
export const selectedJobs = new Set();
export const selectedFolders = new Set();

export const viewerState = {
  jobId: null,
  baseName: null,
  format: null,
  mode: 'single',
  singleUrl: null,
  singleName: null,
};

export const state = {
  currentJobId: null,
  currentEs: null,
  lastHistory: [],
  lastInfo: {},
  isPausedState: false,
  collapsedFolders: JSON.parse(localStorage.getItem('collapsed-folders') || '[]'),
  currentSort: localStorage.getItem('history-sort') || 'modified-desc',
  firstAnchorJobId: null,
  selectClickCount: 0,
};
