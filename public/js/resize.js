// History panel + queue panel resize handles.

export function initResize() {
  // History panel
  const layoutEl = document.querySelector('.layout');
  const resizeHandle = document.getElementById('resize-handle');
  const savedWidth = parseInt(localStorage.getItem('history-panel-width'), 10);
  if (savedWidth && savedWidth >= 180 && savedWidth <= 600) {
    layoutEl.style.gridTemplateColumns = `${savedWidth}px minmax(0, 1fr)`;
  }

  let isResizing = false;
  let startX = 0;
  let startWidth = 0;

  resizeHandle.addEventListener('mousedown', e => {
    isResizing = true;
    startX = e.clientX;
    startWidth = document.querySelector('.history-panel').offsetWidth;
    document.body.classList.add('resizing');
    resizeHandle.classList.add('active');
    e.preventDefault();
  });

  document.addEventListener('mousemove', e => {
    if (!isResizing) return;
    const dx = e.clientX - startX;
    const newWidth = Math.max(180, Math.min(600, startWidth + dx));
    layoutEl.style.gridTemplateColumns = `${newWidth}px minmax(0, 1fr)`;
  });

  document.addEventListener('mouseup', () => {
    if (!isResizing) return;
    isResizing = false;
    document.body.classList.remove('resizing');
    resizeHandle.classList.remove('active');
    const w = document.querySelector('.history-panel').offsetWidth;
    localStorage.setItem('history-panel-width', w);
  });

  // Queue panel (drag LEFT edge — leftward expands)
  const queuePanelEl = document.getElementById('queue-panel');
  const queueHandle = document.getElementById('queue-handle');
  const savedQueueWidth = parseInt(localStorage.getItem('queue-panel-width'), 10);
  if (savedQueueWidth && savedQueueWidth >= 180 && savedQueueWidth <= 600) {
    queuePanelEl.style.flex = `0 0 ${savedQueueWidth}px`;
  }

  let isQueueResizing = false;
  let qStartX = 0;
  let qStartWidth = 0;

  queueHandle.addEventListener('mousedown', e => {
    isQueueResizing = true;
    qStartX = e.clientX;
    qStartWidth = queuePanelEl.offsetWidth;
    document.body.classList.add('resizing');
    queueHandle.classList.add('active');
    e.preventDefault();
  });

  document.addEventListener('mousemove', e => {
    if (!isQueueResizing) return;
    const dx = e.clientX - qStartX;
    const newWidth = Math.max(180, Math.min(600, qStartWidth - dx));
    queuePanelEl.style.flex = `0 0 ${newWidth}px`;
  });

  document.addEventListener('mouseup', () => {
    if (!isQueueResizing) return;
    isQueueResizing = false;
    document.body.classList.remove('resizing');
    queueHandle.classList.remove('active');
    localStorage.setItem('queue-panel-width', queuePanelEl.offsetWidth);
  });
}
