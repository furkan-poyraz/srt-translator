// Entry point: initialize every module on page load.
// <script type="module"> runs deferred, so DOM is ready.

import { initTheme } from './theme.js';
import { initPause } from './pause.js';
import { initResize } from './resize.js';
import { initUpload } from './upload.js';
import { initProgress } from './progress.js';
import { initHistory, loadHistory } from './history.js';
import { initSelection } from './selection.js';
import { initGlobalMenu } from './global-menu.js';
import { initViewer } from './viewer.js';
import { loadPendingFromServer, syncQueueFromServer, refreshQueueEmpty } from './queue.js';

initTheme();
initResize();
initPause();
initGlobalMenu();
initHistory();
initSelection(loadHistory);
initUpload();
initProgress();
initViewer();

loadHistory();
setInterval(loadHistory, 30000);
loadPendingFromServer();
setInterval(syncQueueFromServer, 3000);
refreshQueueEmpty();
