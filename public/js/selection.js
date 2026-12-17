// Multi-select modes for jobs and folders, with floating action FABs.
import { state, selectedJobs, selectedFolders, DEFAULT_FOLDER } from './state.js';
import { readErr } from './utils.js';

const fabEl = document.getElementById('select-fab');
const fabMenuEl = document.getElementById('select-fab-menu');
const folderFabEl = document.getElementById('folder-fab');
const folderFabMenuEl = document.getElementById('folder-fab-menu');
const menuEl = document.getElementById('history-menu');

export function isSelectMode() { return document.body.classList.contains('select-mode'); }
export function isFolderSelectMode() { return document.body.classList.contains('folder-select-mode'); }

function updateFabBadge() {
  const count = selectedJobs.size;
  fabEl.innerHTML = '⋮' + (count > 0 ? `<span class="badge">${count}</span>` : '');
  fabEl.classList.toggle('visible', isSelectMode());
}

export function applySelectionToDOM() {
  document.querySelectorAll('.history-item').forEach(el => {
    const id = el.dataset.jobId;
    el.querySelector('.hist-row')?.classList.toggle('selected', selectedJobs.has(id));
  });
  updateFabBadge();
}

export function enterSelectMode() {
  document.body.classList.add('select-mode');
  fabEl.classList.add('visible');
  state.firstAnchorJobId = null;
  state.selectClickCount = 0;
  updateFabBadge();
}

export function exitSelectMode() {
  document.body.classList.remove('select-mode');
  fabEl.classList.remove('visible');
  fabMenuEl.classList.remove('open');
  selectedJobs.clear();
  state.firstAnchorJobId = null;
  state.selectClickCount = 0;
  document.querySelectorAll('.hist-row.selected').forEach(r => r.classList.remove('selected'));
}

function updateFolderFabBadge() {
  const count = selectedFolders.size;
  folderFabEl.innerHTML = '⋮' + (count > 0 ? `<span class="badge">${count}</span>` : '');
  folderFabEl.classList.toggle('visible', isFolderSelectMode() && count > 0);
}

export function applyFolderSelectionToDOM() {
  document.querySelectorAll('.folder-section').forEach(el => {
    const name = el.dataset.folder;
    el.classList.toggle('folder-selected', selectedFolders.has(name));
  });
  updateFolderFabBadge();
}

export function enterFolderSelectMode() {
  if (isSelectMode()) exitSelectMode();
  document.body.classList.add('folder-select-mode');
  updateFolderFabBadge();
}

export function exitFolderSelectMode() {
  document.body.classList.remove('folder-select-mode');
  folderFabEl.classList.remove('visible');
  folderFabMenuEl.classList.remove('open');
  selectedFolders.clear();
  document.querySelectorAll('.folder-section.folder-selected').forEach(s => s.classList.remove('folder-selected'));
}

export function initSelection(loadHistory) {
  document.getElementById('menu-select').addEventListener('click', () => {
    menuEl.classList.remove('open');
    if (isSelectMode()) exitSelectMode();
    else enterSelectMode();
  });

  // ESC → exit modes
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (isSelectMode()) exitSelectMode();
    if (isFolderSelectMode()) exitFolderSelectMode();
  });

  // Row click in select mode → toggle (with shift-range on 2nd click)
  document.addEventListener('click', e => {
    if (!isSelectMode()) return;
    const row = e.target.closest('.hist-row');
    if (!row) return;
    if (e.target.closest('.hist-links a, .hist-issue-retry')) return;
    const item = row.closest('.history-item');
    const id = item.dataset.jobId;
    state.selectClickCount++;

    if (state.selectClickCount === 2 && e.shiftKey && state.firstAnchorJobId && state.firstAnchorJobId !== id) {
      const allItems = [...document.querySelectorAll('.history-item')];
      const idxA = allItems.findIndex(el => el.dataset.jobId === state.firstAnchorJobId);
      const idxB = allItems.findIndex(el => el.dataset.jobId === id);
      if (idxA !== -1 && idxB !== -1) {
        const [lo, hi] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        for (let k = lo; k <= hi; k++) {
          const jid = allItems[k].dataset.jobId;
          selectedJobs.add(jid);
          allItems[k].querySelector('.hist-row')?.classList.add('selected');
        }
        updateFabBadge();
        e.stopPropagation();
        return;
      }
    }

    if (selectedJobs.has(id)) selectedJobs.delete(id);
    else selectedJobs.add(id);
    row.classList.toggle('selected', selectedJobs.has(id));
    if (state.selectClickCount === 1) state.firstAnchorJobId = id;
    updateFabBadge();
    e.stopPropagation();
  }, true);

  // Select FAB
  fabEl.addEventListener('click', e => {
    e.stopPropagation();
    fabMenuEl.classList.toggle('open');
  });
  document.addEventListener('click', e => {
    if (!fabMenuEl.contains(e.target) && e.target !== fabEl) {
      fabMenuEl.classList.remove('open');
    }
  });

  document.getElementById('fab-cancel').addEventListener('click', exitSelectMode);

  document.getElementById('fab-delete').addEventListener('click', async () => {
    fabMenuEl.classList.remove('open');
    if (selectedJobs.size === 0) { alert('Önce satır seçin.'); return; }
    if (!confirm(`${selectedJobs.size} dosyayı kalıcı olarak silmek istediğinize emin misiniz?`)) return;
    const jobIds = [...selectedJobs];
    try {
      const res = await fetch('/api/jobs/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobIds }),
      });
      if (!res.ok) { alert('Hata: ' + await readErr(res)); return; }
      exitSelectMode();
      loadHistory();
    } catch (err) {
      alert('Silme başarısız: ' + err.message);
    }
  });

  document.getElementById('fab-download').addEventListener('click', async () => {
    fabMenuEl.classList.remove('open');
    if (selectedJobs.size === 0) { alert('Önce satır seçin.'); return; }
    const jobIds = [...selectedJobs];
    try {
      const res = await fetch('/api/jobs/bulk-download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobIds, version: 'v5' }),
      });
      if (!res.ok) { alert('Hata: ' + await readErr(res)); return; }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `altyazi-v5-${Date.now()}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert('İndirme başarısız: ' + err.message);
    }
  });

  // Folder selection mode
  document.getElementById('menu-folder-select').addEventListener('click', () => {
    menuEl.classList.remove('open');
    if (isFolderSelectMode()) exitFolderSelectMode();
    else enterFolderSelectMode();
  });

  // Folder header click in folder-select mode → toggle (non-default only)
  document.addEventListener('click', e => {
    if (!isFolderSelectMode()) return;
    const header = e.target.closest('.folder-header');
    if (!header) return;
    if (e.target.closest('.folder-rename')) return;
    const section = header.closest('.folder-section');
    const name = section.dataset.folder;
    if (name === DEFAULT_FOLDER) return;
    e.stopPropagation();
    if (selectedFolders.has(name)) selectedFolders.delete(name);
    else selectedFolders.add(name);
    section.classList.toggle('folder-selected', selectedFolders.has(name));
    updateFolderFabBadge();
  }, true);

  folderFabEl.addEventListener('click', e => {
    e.stopPropagation();
    folderFabMenuEl.classList.toggle('open');
  });
  document.addEventListener('click', e => {
    if (!folderFabMenuEl.contains(e.target) && e.target !== folderFabEl) {
      folderFabMenuEl.classList.remove('open');
    }
  });

  document.getElementById('folder-fab-cancel').addEventListener('click', exitFolderSelectMode);

  document.getElementById('folder-fab-delete').addEventListener('click', async () => {
    folderFabMenuEl.classList.remove('open');
    if (selectedFolders.size === 0) return;
    const list = [...selectedFolders];
    const msg = `${list.length} klasör ve İÇERİKLERİNDEKİ TÜM DOSYALAR (v1-v5) kalıcı silinecek:\n\n${list.join('\n')}\n\nDevam etmek istiyor musunuz?`;
    if (!confirm(msg)) return;
    if (!confirm('Bu işlem GERİ ALINAMAZ. Onaylıyor musunuz?')) return;
    try {
      const res = await fetch('/api/folders/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folders: list }),
      });
      if (!res.ok) { alert('Hata: ' + await readErr(res)); return; }
      const data = await res.json();
      let summary = `${data.deletedFolders} klasör, ${data.deletedJobs} dosya silindi.`;
      if (data.skippedRunning > 0) summary += `\n${data.skippedRunning} iş çalıştığı için atlandı (klasörü silinmedi).`;
      alert(summary);
      exitFolderSelectMode();
      loadHistory();
    } catch (err) {
      alert('Silme başarısız: ' + err.message);
    }
  });
}
