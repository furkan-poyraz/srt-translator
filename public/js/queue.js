// Pending list (queue panel): renders queued/pending jobs and wires their actions.
// Periodically syncs with /api/queue so completed jobs disappear and order
// reflects server state (processing → #1 → #2 → ... → pending).
import { pendingEntries } from './state.js';
import { esc, readErr } from './utils.js';
import { showProgressFor } from './progress.js';
import { loadHistory } from './history.js';

const pendingList = document.getElementById('pending-list');
const queueEmpty = document.getElementById('queue-empty');

export function refreshQueueEmpty() {
  queueEmpty.style.display = pendingList.children.length === 0 ? 'block' : 'none';
}

function buildEntryEl(data) {
  const el = document.createElement('div');
  el.className = 'pending-item';
  el.dataset.jobId = data.jobId;
  const btnLabel = data.resumed ? 'Devam et' : 'Çevir';
  const btnTitle = data.resumed ? `${data.doneSoFar}/${data.sentences} kaldığı yerden devam eder` : '';
  el.innerHTML = `
    <div class="pending-info">
      <div class="pending-name">${esc(data.baseName)}.${data.format}</div>
      <div class="pending-meta">${data.blocks} blok · ${data.sentences} cümle · ${data.maxTokens}t/${data.maxSentences}c</div>
    </div>
    <button class="pending-btn translate" data-act="translate" title="${btnTitle}">${btnLabel}</button>
    <button class="pending-btn cancel" data-act="cancel" title="İptal">İptal</button>
  `;
  el.querySelector('[data-act="translate"]').addEventListener('click', () => startTranslate(data.jobId));
  el.querySelector('[data-act="cancel"]').addEventListener('click', () => cancelPending(data.jobId));
  return el;
}

export function addPendingEntry(data) {
  if (pendingEntries.has(data.jobId)) return;
  const el = buildEntryEl(data);
  pendingList.appendChild(el);
  refreshQueueEmpty();
  pendingEntries.set(data.jobId, { data, el });
}

// Apply a server-side status to a local entry (queued / processing / pending).
// Replaces the action buttons with a status badge when not pending.
function applyStatusToEntry(entry, status, position) {
  const { el } = entry;
  const translateBtn = el.querySelector('[data-act="translate"]');
  const cancelBtn = el.querySelector('[data-act="cancel"]');
  let statusEl = el.querySelector('.pending-status');

  if (status === 'pending') {
    el.classList.remove('queued', 'processing');
    return;
  }

  // queued or processing — remove action buttons, show status badge
  if (translateBtn) translateBtn.remove();
  if (cancelBtn) cancelBtn.remove();

  const label = status === 'processing'
    ? '▶ Çalışıyor'
    : `Sırada #${position}`;

  if (!statusEl) {
    statusEl = document.createElement('span');
    statusEl.className = 'pending-status';
    el.appendChild(statusEl);
  }
  statusEl.textContent = label;
  el.classList.add('queued');
  el.classList.toggle('processing', status === 'processing');
}

// Single source of truth: server response. Removes entries no longer alive,
// adds new ones, updates statuses, reorders DOM to match server's sort order
// (processing first, queued in order, pending last).
export async function syncQueueFromServer() {
  let data;
  try {
    const res = await fetch('/api/queue');
    if (!res.ok) return;
    data = await res.json();
  } catch (err) {
    console.error('queue sync failed', err);
    return;
  }
  const jobsList = data.jobs || [];
  const alive = new Set(jobsList.map(j => j.jobId));

  // Remove entries no longer in server's active list
  for (const [jobId, entry] of [...pendingEntries.entries()]) {
    if (!alive.has(jobId)) {
      entry.el.remove();
      pendingEntries.delete(jobId);
    }
  }

  // Add missing entries
  for (const j of jobsList) {
    if (!pendingEntries.has(j.jobId)) {
      addPendingEntry(j);
    } else {
      // Refresh stored data (counts may have updated)
      pendingEntries.get(j.jobId).data = { ...pendingEntries.get(j.jobId).data, ...j };
    }
  }

  // Apply status + reorder according to server order
  for (const j of jobsList) {
    const entry = pendingEntries.get(j.jobId);
    if (!entry) continue;
    applyStatusToEntry(entry, j.status, j.position);
    pendingList.appendChild(entry.el); // appendChild moves DOM node to end
  }

  refreshQueueEmpty();
}

// Initial load on page open.
export const loadPendingFromServer = syncQueueFromServer;

export async function startTranslate(jobId) {
  const entry = pendingEntries.get(jobId);
  if (!entry) return;
  const btn = entry.el.querySelector('[data-act="translate"]');
  btn.disabled = true;
  btn.textContent = '…';
  try {
    const res = await fetch(`/api/jobs/${jobId}/start`, { method: 'POST' });
    if (!res.ok) {
      alert('Hata: ' + await readErr(res));
      btn.disabled = false;
      btn.textContent = 'Çevir';
      return;
    }
    const data = await res.json();
    showProgressFor(jobId, entry.data);
    loadHistory();
    // Sync brings the new queued status + reorder automatically
    syncQueueFromServer();
  } catch (err) {
    alert('Başlatma başarısız: ' + err.message);
    btn.disabled = false;
    btn.textContent = 'Çevir';
  }
}

export async function cancelPending(jobId) {
  const entry = pendingEntries.get(jobId);
  if (!entry) return;
  if (!confirm(`"${entry.data.baseName}.${entry.data.format}" iptal edilsin mi?`)) return;
  try {
    const res = await fetch(`/api/jobs/${jobId}/cancel-pending`, { method: 'POST' });
    if (!res.ok) {
      alert('Hata: ' + await readErr(res));
      return;
    }
    entry.el.remove();
    pendingEntries.delete(jobId);
    refreshQueueEmpty();
    loadHistory();
  } catch (err) {
    alert('İptal başarısız: ' + err.message);
  }
}

export function updatePendingStatus(jobId, statusText) {
  const entry = pendingEntries.get(jobId);
  if (!entry) return;
  const statusEl = entry.el.querySelector('.pending-status');
  if (statusEl) statusEl.textContent = statusText;
}
