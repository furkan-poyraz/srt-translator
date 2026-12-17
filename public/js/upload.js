// Drag-drop upload + file input handling.
import { esc } from './utils.js';
import { addPendingEntry, refreshQueueEmpty } from './queue.js';
import { loadHistory } from './history.js';

const drop = document.getElementById('drop');
const fileInput = document.getElementById('file');
const maxTokensInput = document.getElementById('maxTokens');
const maxSentencesInput = document.getElementById('maxSentences');
const correctFirstInput = document.getElementById('correctFirst');
const pendingList = document.getElementById('pending-list');

const CORRECT_FIRST_KEY = 'correct-first';
correctFirstInput.checked = localStorage.getItem(CORRECT_FIRST_KEY) === '1';
correctFirstInput.addEventListener('change', () => {
  localStorage.setItem(CORRECT_FIRST_KEY, correctFirstInput.checked ? '1' : '0');
});

async function upload(file) {
  const tempEl = document.createElement('div');
  tempEl.className = 'pending-item';
  tempEl.innerHTML = `
    <div class="pending-info">
      <div class="pending-name">${esc(file.name)}</div>
      <div class="pending-meta">Yükleniyor…</div>
    </div>
  `;
  pendingList.appendChild(tempEl);
  refreshQueueEmpty();

  const fd = new FormData();
  fd.append('file', file);
  fd.append('maxTokens', maxTokensInput.value);
  fd.append('maxSentences', maxSentencesInput.value);
  fd.append('correctFirst', correctFirstInput.checked ? '1' : '0');

  let data;
  try {
    const res = await fetch('/api/upload', { method: 'POST', body: fd });
    data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Yükleme hatası');
  } catch (err) {
    tempEl.querySelector('.pending-meta').textContent = 'Hata: ' + err.message;
    tempEl.style.borderColor = 'var(--danger)';
    return;
  }

  tempEl.remove();
  addPendingEntry(data);
  loadHistory();
}

export function initUpload() {
  drop.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', e => {
    const files = [...e.target.files];
    for (const f of files) upload(f);
    fileInput.value = '';
  });
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('hover'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('hover'));
  drop.addEventListener('drop', e => {
    e.preventDefault();
    drop.classList.remove('hover');
    const files = [...(e.dataTransfer.files || [])];
    for (const f of files) upload(f);
  });
}
