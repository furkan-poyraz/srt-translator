// History panel: load + render jobs, folders, drag-drop, sort menu, folder CRUD, issue retry.
import { state, DEFAULT_FOLDER, selectedJobs } from './state.js';
import { esc } from './utils.js';
import { isSelectMode, exitSelectMode, applySelectionToDOM, applyFolderSelectionToDOM } from './selection.js';
import { showHistoryStatus } from './progress.js';

const container = document.getElementById('history-list');

export async function loadHistory() {
  try {
    const [jobsRes, foldersRes] = await Promise.all([
      fetch('/api/jobs'),
      fetch('/api/folders'),
    ]);
    const items = await jobsRes.json();
    const folders = await foldersRes.json();
    state.lastHistory = items;
    renderHistory(items, folders);
  } catch (e) {
    console.error('history load failed', e);
  }
}

function renderHistoryItem(item) {
  const hasIssues = item.issues && item.issues.length > 0;
  const cleanComplete = item.isComplete && !hasIssues;
  const statusClass = cleanComplete ? 'hist-complete' : 'hist-incomplete';
  const statusIcon = cleanComplete ? '✓' : (item.isComplete ? '' : '⏳');
  const linkSet = item.isComplete ? ['v5', 'v3', 'v1'] : item.versions.filter(v => v !== 'v2');
  const links = linkSet.map(v => {
    const cls = v === 'v5' ? 'v5' : '';
    return `<a class="${cls}" href="/api/download/${item.jobId}/${v}" data-view="1" data-name="${esc(item.baseName)}.${v}">${v}</a>`;
  }).join('');
  const progressEl = !item.isComplete && item.progress
    ? `<span class="hist-progress">${item.progress.done}/${item.progress.total}</span>`
    : '';
  const statusBadge = `<span class="hist-status ${statusClass}">${statusIcon}</span>`;
  const issuesHtml = hasIssues
    ? `<div class="hist-issues">${item.issues.map(iss => `
        <div class="hist-issue" data-batch="${iss.batchIndex}">
          <div class="hist-issue-header">
            <span class="hist-issue-icon">⚠️</span> batch ${iss.batchIndex + 1}
          </div>
          <div class="hist-issue-details">
            ${iss.reason ? `<div class="hist-issue-reason">${esc(iss.reason)}</div>` : ''}
            <button class="hist-issue-retry">Kontrol et</button>
          </div>
        </div>
      `).join('')}</div>`
    : '';
  return `
    <div class="history-item" draggable="true" data-job-id="${item.jobId}" title="${esc(item.baseName)}.${item.format}">
      <div class="hist-row">
        <span class="hist-check"></span>
        ${statusBadge}
        <span class="hist-name">${esc(item.baseName)}.${item.format}</span>
        ${progressEl}
        <span class="hist-links">${links}</span>
      </div>
      ${issuesHtml}
    </div>
  `;
}

function sortFolders(folders) {
  const sorted = [...folders];
  const defaultIdx = sorted.indexOf(DEFAULT_FOLDER);
  if (defaultIdx > 0) {
    sorted.splice(defaultIdx, 1);
    sorted.unshift(DEFAULT_FOLDER);
  }
  return sorted;
}

function renderHistory(items, folders) {
  if ((!items || items.length === 0) && (!folders || folders.length <= 1)) {
    container.innerHTML = '<div class="hist-empty">Henüz çeviri yok</div>';
    return;
  }

  const byFolder = {};
  for (const f of folders) byFolder[f] = [];
  for (const item of items) {
    const f = folders.includes(item.folder) ? item.folder : DEFAULT_FOLDER;
    if (!byFolder[f]) byFolder[f] = [];
    byFolder[f].push(item);
  }
  const itemCmp = (() => {
    switch (state.currentSort) {
      case 'alpha-asc': return (a, b) => a.baseName.localeCompare(b.baseName, 'tr');
      case 'alpha-desc': return (a, b) => b.baseName.localeCompare(a.baseName, 'tr');
      case 'modified-asc': return (a, b) => a.modifiedAt - b.modifiedAt;
      case 'modified-desc':
      default: return (a, b) => b.modifiedAt - a.modifiedAt;
    }
  })();
  for (const k in byFolder) byFolder[k].sort(itemCmp);

  const sortedFolders = sortFolders(folders);

  container.innerHTML = sortedFolders.map(folderName => {
    const folderItems = byFolder[folderName] || [];
    const isCollapsed = state.collapsedFolders.includes(folderName);
    const isDefault = folderName === DEFAULT_FOLDER;
    const controls = isDefault ? '' :
      `<button class="folder-rename" data-folder="${esc(folderName)}" title="Yeniden adlandır">✎</button>`;
    const inner = folderItems.length > 0
      ? folderItems.map(renderHistoryItem).join('')
      : '<div class="hist-empty-folder">— boş, sürükleyip bırakabilirsiniz —</div>';
    return `
      <div class="folder-section${isCollapsed ? ' collapsed' : ''}" data-folder="${esc(folderName)}">
        <div class="folder-header" data-folder="${esc(folderName)}"${isDefault ? '' : ' draggable="true"'}>
          <span class="folder-toggle">${isCollapsed ? '▶' : '▼'}</span>
          <span class="folder-name">${esc(folderName)}</span>
          <span class="folder-count">${folderItems.length}</span>
          <span class="folder-controls">${controls}</span>
        </div>
        <div class="folder-content">${inner}</div>
      </div>
    `;
  }).join('');

  setupDragDrop();
  applySelectionToDOM();
  applyFolderSelectionToDOM();
}

function setupDragDrop() {
  let draggingItemIds = [];
  let draggingFolderName = null;

  document.querySelectorAll('.history-item').forEach(el => {
    el.addEventListener('dragstart', e => {
      const thisId = el.dataset.jobId;
      if (isSelectMode() && selectedJobs.has(thisId) && selectedJobs.size > 1) {
        draggingItemIds = [...selectedJobs];
      } else {
        draggingItemIds = [thisId];
      }
      draggingFolderName = null;
      e.dataTransfer.setData('text/plain', draggingItemIds.join(','));
      e.dataTransfer.effectAllowed = 'move';
      for (const id of draggingItemIds) {
        document.querySelector(`.history-item[data-job-id="${id}"]`)?.classList.add('dragging');
      }
      e.stopPropagation();
    });
    el.addEventListener('dragend', () => {
      for (const id of draggingItemIds) {
        document.querySelector(`.history-item[data-job-id="${id}"]`)?.classList.remove('dragging');
      }
      draggingItemIds = [];
    });
  });

  document.querySelectorAll('.folder-header[draggable="true"]').forEach(header => {
    const section = header.closest('.folder-section');
    header.addEventListener('dragstart', e => {
      draggingFolderName = header.dataset.folder;
      e.dataTransfer.setData('text/plain', draggingFolderName);
      e.dataTransfer.effectAllowed = 'move';
      section.classList.add('folder-dragging');
    });
    header.addEventListener('dragend', () => {
      section.classList.remove('folder-dragging');
      draggingFolderName = null;
    });
  });

  document.querySelectorAll('.folder-section').forEach(section => {
    section.addEventListener('dragover', e => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (draggingFolderName) {
        if (section.dataset.folder !== draggingFolderName && section.dataset.folder !== DEFAULT_FOLDER) {
          section.classList.add('folder-drop-target');
        }
      } else if (draggingItemIds.length > 0) {
        section.classList.add('drag-over');
      }
    });
    section.addEventListener('dragleave', e => {
      if (!section.contains(e.relatedTarget)) {
        section.classList.remove('drag-over');
        section.classList.remove('folder-drop-target');
      }
    });
    section.addEventListener('drop', async e => {
      e.preventDefault();
      section.classList.remove('drag-over');
      section.classList.remove('folder-drop-target');

      if (draggingFolderName) {
        const target = section.dataset.folder;
        if (target === draggingFolderName || target === DEFAULT_FOLDER) return;
        const allSections = [...document.querySelectorAll('.folder-section')];
        const order = allSections
          .map(s => s.dataset.folder)
          .filter(n => n !== DEFAULT_FOLDER && n !== draggingFolderName);
        const targetIdx = order.indexOf(target);
        if (targetIdx === -1) return;
        order.splice(targetIdx, 0, draggingFolderName);
        try {
          await fetch('/api/folders/reorder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ order }),
          });
          loadHistory();
        } catch (err) { console.error('reorder failed', err); }
        return;
      }

      if (draggingItemIds.length > 0) {
        const folder = section.dataset.folder;
        const idsToMove = [...draggingItemIds];
        try {
          await Promise.all(idsToMove.map(id =>
            fetch(`/api/jobs/${id}/folder`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ folder }),
            })
          ));
          if (idsToMove.length > 1 && isSelectMode()) exitSelectMode();
          loadHistory();
        } catch (err) { console.error('move failed', err); }
      }
    });
  });
}

export function initHistory() {
  // Folder header click → collapse/expand
  document.addEventListener('click', e => {
    if (e.target.closest('.folder-rename, .folder-del')) return;
    const header = e.target.closest('.folder-header');
    if (!header) return;
    const section = header.closest('.folder-section');
    const folderName = section.dataset.folder;
    section.classList.toggle('collapsed');
    const isCollapsed = section.classList.contains('collapsed');
    section.querySelector('.folder-toggle').textContent = isCollapsed ? '▶' : '▼';
    if (isCollapsed) {
      if (!state.collapsedFolders.includes(folderName)) state.collapsedFolders.push(folderName);
    } else {
      state.collapsedFolders = state.collapsedFolders.filter(n => n !== folderName);
    }
    localStorage.setItem('collapsed-folders', JSON.stringify(state.collapsedFolders));
  });

  // Folder rename
  document.addEventListener('click', async e => {
    const btn = e.target.closest('.folder-rename');
    if (!btn) return;
    e.stopPropagation();
    const oldName = btn.dataset.folder;
    const newName = prompt('Yeni isim:', oldName);
    if (!newName || newName === oldName) return;
    const res = await fetch(`/api/folders/${encodeURIComponent(oldName)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newName }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      alert('Hata: ' + (err.error || 'Bilinmiyor'));
    }
    loadHistory();
  });

  // Folder delete (kept for legacy; folder-del button is hidden in folder-select-mode)
  document.addEventListener('click', async e => {
    const btn = e.target.closest('.folder-del');
    if (!btn) return;
    e.stopPropagation();
    const folder = btn.dataset.folder;
    if (!confirm(`"${folder}" klasörünü silmek istediğinize emin misiniz?\nİçindeki dosyalar "${DEFAULT_FOLDER}"a taşınacak.`)) return;
    await fetch(`/api/folders/${encodeURIComponent(folder)}`, { method: 'DELETE' });
    loadHistory();
  });

  // Issue chip — click to expand/collapse
  document.addEventListener('click', e => {
    const header = e.target.closest('.hist-issue-header');
    if (!header) return;
    e.stopPropagation();
    header.parentElement.classList.toggle('open');
  });

  // History item click → open status card with log + corrections from files.
  // Skipped when click target is a download link, button, checkbox, or in select mode.
  document.addEventListener('click', e => {
    if (e.target.closest('a, button, input, .hist-check, .hist-issue, .hist-links')) return;
    if (isSelectMode()) return;
    const itemEl = e.target.closest('.history-item');
    if (!itemEl) return;
    const jobId = itemEl.dataset.jobId;
    const item = (state.lastHistory || []).find(it => it.jobId === jobId);
    if (!item) return;
    showHistoryStatus(jobId, item);
  });

  // Issue retry button
  document.addEventListener('click', async e => {
    const btn = e.target.closest('.hist-issue-retry');
    if (!btn) return;
    e.stopPropagation();
    const issue = btn.closest('.hist-issue');
    const itemEl = btn.closest('.history-item');
    const jobId = itemEl.dataset.jobId;
    const batchIdx = issue.dataset.batch;
    btn.disabled = true;
    const originalText = btn.textContent;
    btn.textContent = 'kontrol ediliyor...';
    try {
      const res = await fetch(`/api/jobs/${jobId}/batches/${batchIdx}/retry`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Hata');
      if (data.newStatus === 'ok') {
        btn.textContent = '✓ düzeldi';
        setTimeout(loadHistory, 600);
      } else {
        btn.textContent = 'tekrar dene';
        btn.disabled = false;
      }
    } catch (err) {
      btn.textContent = 'hata: ' + err.message.slice(0, 30);
      setTimeout(() => {
        btn.textContent = originalText;
        btn.disabled = false;
      }, 3000);
    }
  });

  initHamburgerMenu();
}

function initHamburgerMenu() {
  const menuBtn = document.getElementById('history-menu-btn');
  const menuEl = document.getElementById('history-menu');

  function positionMenu() {
    const rect = menuBtn.getBoundingClientRect();
    const menuWidth = 220;
    menuEl.style.top = (rect.bottom + 6) + 'px';
    menuEl.style.left = Math.max(8, rect.right - menuWidth) + 'px';
  }
  menuBtn.addEventListener('click', e => {
    e.stopPropagation();
    if (menuEl.classList.contains('open')) {
      menuEl.classList.remove('open');
      return;
    }
    positionMenu();
    menuEl.classList.add('open');
    menuEl.querySelectorAll('.history-submenu-item').forEach(s => {
      s.classList.toggle('active', s.dataset.sort === state.currentSort);
    });
  });
  window.addEventListener('resize', () => {
    if (menuEl.classList.contains('open')) positionMenu();
  });
  window.addEventListener('scroll', () => {
    if (menuEl.classList.contains('open')) positionMenu();
  }, true);
  document.addEventListener('click', e => {
    if (!menuEl.contains(e.target) && e.target !== menuBtn) {
      menuEl.classList.remove('open');
    }
  });

  // Sort selection
  menuEl.querySelectorAll('.history-submenu-item').forEach(item => {
    item.addEventListener('click', () => {
      state.currentSort = item.dataset.sort;
      localStorage.setItem('history-sort', state.currentSort);
      menuEl.classList.remove('open');
      loadHistory();
    });
  });

  // New folder
  document.getElementById('menu-new-folder').addEventListener('click', async () => {
    menuEl.classList.remove('open');
    const name = prompt('Yeni klasör adı:');
    if (!name) return;
    const res = await fetch('/api/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      alert('Hata: ' + (err.error || 'Bilinmiyor'));
      return;
    }
    loadHistory();
  });
}
