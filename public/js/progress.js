// SSE subscription + live log + progress bar + info-grid.
import { state, sentenceItems, pendingEntries } from './state.js';
import { esc, shortenTagRange, inlineDiff } from './utils.js';
import { updatePendingStatus, refreshQueueEmpty } from './queue.js';
import { loadHistory } from './history.js';

const statusCard = document.getElementById('status');
const infoGrid = document.getElementById('info-grid');
const bar = document.getElementById('bar');
const counter = document.getElementById('counter');
const log = document.getElementById('log');
const correctionsLog = document.getElementById('corrections-log');
const downloads = document.getElementById('downloads');
const links = document.getElementById('links');

export function initProgress() {
  document.getElementById('status-close').addEventListener('click', () => {
    statusCard.classList.add('hidden');
    // EventSource stays open in background; translation continues
  });
}

export function setInfo(obj) {
  state.lastInfo = { ...obj };
  infoGrid.innerHTML = '';
  for (const [k, v] of Object.entries(obj)) {
    const a = document.createElement('div'); a.textContent = k;
    const b = document.createElement('div'); b.textContent = v;
    infoGrid.appendChild(a); infoGrid.appendChild(b);
  }
}

// Open the status card for a completed/historic job by reconstructing log +
// corrections from v2 / v2c / v3 files. No SSE — purely static read-back.
export async function showHistoryStatus(jobId, item) {
  if (state.currentEs) { try { state.currentEs.close(); } catch {} state.currentEs = null; }
  state.currentJobId = jobId;
  statusCard.classList.remove('hidden');
  downloads.classList.add('hidden');
  links.innerHTML = '';
  log.innerHTML = '<div class="batch-head" style="opacity:0.7">Yükleniyor...</div>';
  correctionsLog.classList.add('hidden');
  correctionsLog.innerHTML = '<div class="head">🔍 Whisper Düzeltmeleri (v2 → v2c)</div>';
  sentenceItems.clear();
  bar.classList.add('hidden');
  counter.textContent = '';
  setInfo({
    'Dosya': `${item.baseName}.${item.format}`,
    'Format': item.format.toUpperCase(),
    'Durum': item.isComplete ? '✓ Tamamlandı' : `⏳ ${item.progress?.done || 0}/${item.progress?.total || 0} cümle`,
  });
  statusCard.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const hasV2c = item.versions && item.versions.includes('v2c');
  try {
    const fetches = [fetch(`/api/download/${jobId}/v2`), fetch(`/api/download/${jobId}/v3`)];
    if (hasV2c) fetches.push(fetch(`/api/download/${jobId}/v2c`));
    const responses = await Promise.all(fetches);
    const [v2Text, v3Text, v2cText] = await Promise.all(responses.map(r => r.ok ? r.text() : ''));

    const v2Map = parseTagMap(v2Text);
    const v3Map = parseTagMap(v3Text);
    const v2cMap = v2cText ? parseTagMap(v2cText) : new Map();

    // Render log: each tag with EN (from v2c if exists, else v2) and TR
    log.innerHTML = '';
    for (const [tag, en] of v2Map.entries()) {
      const tr = v3Map.get(tag) || '';
      const enFinal = v2cMap.get(tag) || en;
      const isWaiting = tr.includes('çeviri bekleniyor') || !tr;
      const div = document.createElement('div');
      div.className = 'item';
      div.innerHTML =
        `<div class="head">[${esc(shortenTagRange(tag))}]</div>` +
        `<div class="src">EN: ${esc(enFinal)}</div>` +
        `<div class="tgt${isWaiting ? ' pending' : ''}">TR: ${esc(tr || 'çeviri bekleniyor')}</div>`;
      log.appendChild(div);
    }

    // Render corrections: tags where v2c differs from v2
    if (v2cMap.size > 0) {
      correctionsLog.classList.remove('hidden');
      let diffCount = 0;
      for (const [tag, v2en] of v2Map.entries()) {
        const v2cen = v2cMap.get(tag);
        if (!v2cen || v2cen === v2en) continue;
        diffCount++;
        const wrap = document.createElement('div');
        wrap.className = 'change';
        wrap.innerHTML = `<div class="change-line">[${esc(shortenTagRange(tag))}] ${inlineDiff(v2en, v2cen)}</div>`;
        correctionsLog.appendChild(wrap);
      }
      if (diffCount === 0) {
        const note = document.createElement('div');
        note.className = 'no-change';
        note.textContent = '✓ Hiçbir düzeltme yapılmamış.';
        correctionsLog.appendChild(note);
      }
    }
  } catch (err) {
    log.innerHTML = `<div style="color:var(--log-err)">Yüklenemedi: ${esc(err.message)}</div>`;
  }
}

function parseTagMap(text) {
  const map = new Map();
  for (const line of (text || '').split('\n')) {
    const m = line.match(/^\[([0-9][0-9\-]*)\]\s*(.+)$/);
    if (m) map.set(m[1], m[2]);
  }
  return map;
}

export function showProgressFor(jobId, data) {
  bar.classList.remove('hidden');
  if (state.currentEs) { try { state.currentEs.close(); } catch {} state.currentEs = null; }
  state.currentJobId = jobId;
  statusCard.classList.remove('hidden');
  downloads.classList.add('hidden');
  log.innerHTML = '';
  links.innerHTML = '';
  correctionsLog.classList.add('hidden');
  correctionsLog.innerHTML = '<div class="head">🔍 Whisper Düzeltmeleri (v2 → v2c)</div>';
  sentenceItems.clear();
  bar.value = 0;
  counter.textContent = '';
  setInfo({
    'Dosya': `${data.baseName}.${data.format}`,
    'Format': data.format.toUpperCase(),
    'Toplam blok': data.blocks,
    'Toplam cümle': data.sentences,
    'Limit': `${data.maxTokens} token / ${data.maxSentences} cümle`,
    'Durum': 'Sırada…',
  });
  subscribe(jobId);
}

function subscribe(jobId) {
  const es = new EventSource('/api/progress/' + jobId);
  state.currentEs = es;
  es.onmessage = e => {
    const ev = JSON.parse(e.data);
    if (ev.type === 'queued') {
      if (state.currentJobId === jobId) setInfo({ ...state.lastInfo, 'Durum': `Sırada #${ev.position}` });
      updatePendingStatus(jobId, `Sırada #${ev.position}`);
    } else if (ev.type === 'queueUpdate') {
      if (state.currentJobId === jobId) setInfo({ ...state.lastInfo, 'Durum': `Sırada #${ev.position}` });
      updatePendingStatus(jobId, `Sırada #${ev.position}`);
    } else if (ev.type === 'started') {
      if (state.currentJobId === jobId) setInfo({ ...state.lastInfo, 'Durum': 'Çeviriliyor...' });
      updatePendingStatus(jobId, 'Çalışıyor');
      loadHistory();
    } else if (ev.type === 'filesReady') {
      downloads.classList.remove('hidden');
      const labels = {
        v1: 'v1 (orijinal)',
        v2: 'v2 (gruplanmış EN)',
        v3: 'v3 (gruplanmış TR)',
        v4: 'v4 (blok-blok TR)',
        v5: 'v5 (final TR + damga)',
      };
      links.innerHTML = ev.files.map(f =>
        `<a class="${f.v}" href="/api/download/${state.currentJobId}/${f.v}" download>${labels[f.v] || f.label}</a>`
      ).join('');
      const note = document.createElement('div');
      note.style.cssText = 'font-size:12px; color:var(--text-muted); margin-top:0.5rem';
      note.innerHTML = '⏳ <strong>İş sürerken</strong> v3/v4/v5 indirilebilir — çevrilmemiş bloklar <code>⏳ çeviri bekleniyor</code> olarak görünür.';
      links.parentElement.appendChild(note);
    } else if (ev.type === 'v2cResumed') {
      correctionsLog.classList.remove('hidden');
      const div = document.createElement('div');
      div.className = 'no-change';
      div.textContent = `↻ ${ev.corrected}/${ev.total} cümle önceki çalıştırmada düzeltilmişti, atlanıyor.`;
      correctionsLog.appendChild(div);
    } else if (ev.type === 'batchCorrected') {
      correctionsLog.classList.remove('hidden');
      const head = document.createElement('div');
      head.className = 'batch-head';
      head.textContent = `Batch ${ev.batchIndex + 1}`;
      correctionsLog.appendChild(head);
      if (ev.fullyFromExisting) {
        const note = document.createElement('div');
        note.className = 'no-change';
        note.textContent = '(önceki çalıştırmadan, düzeltme atlandı)';
        correctionsLog.appendChild(note);
      } else if (ev.correctionFailed) {
        // correctionError event already shown above; skip the misleading "no change" line
      } else if (!ev.changes || ev.changes.length === 0) {
        const note = document.createElement('div');
        note.className = 'no-change';
        note.textContent = '✓ düzeltme gerekmedi';
        correctionsLog.appendChild(note);
      } else {
        for (const c of ev.changes) {
          const wrap = document.createElement('div');
          wrap.className = 'change';
          const line = document.createElement('div');
          line.className = 'change-line';
          line.innerHTML = `[${esc(shortenTagRange(c.tag))}] ${inlineDiff(c.original, c.corrected)}`;
          wrap.appendChild(line);
          if (c.reason) {
            const r = document.createElement('div');
            r.className = 'change-reason';
            r.textContent = c.reason;
            wrap.appendChild(r);
          }
          correctionsLog.appendChild(wrap);
        }
      }
      correctionsLog.scrollTop = correctionsLog.scrollHeight;
    } else if (ev.type === 'correctionError') {
      correctionsLog.classList.remove('hidden');
      const div = document.createElement('div');
      div.className = 'err';
      div.textContent = `⚠ Batch ${ev.batchIndex + 1} düzeltme başarısız (${ev.error}). Orijinal metin kullanılacak.`;
      correctionsLog.appendChild(div);
    } else if (ev.type === 'batchStart') {
      const h = document.createElement('div');
      h.className = 'batch-head';
      const parts = [];
      if (ev.dictionaryHits > 0) parts.push(`<span class="dict-note">${ev.dictionaryHits} sözlük</span>`);
      if (ev.cacheHits > 0) parts.push(`<span class="cache-note">${ev.cacheHits} cache</span>`);
      if (ev.llmNeeded > 0) parts.push(`${ev.llmNeeded} LLM`);
      const breakdown = parts.length > 0 ? ` (${parts.join(', ')})` : '';
      const tokenNote = ev.batchTokens ? ` ~${ev.batchTokens}t` : '';
      h.innerHTML = `══ Batch ${ev.batchIndex + 1}/${ev.totalBatches} — ${ev.items.length} cümle${tokenNote}${breakdown} ══`;
      log.appendChild(h);
      for (let i = 0; i < ev.items.length; i++) {
        const item = ev.items[i];
        const sentenceIndex = ev.startSentenceIndex + i;
        const div = document.createElement('div');
        div.className = 'item';
        div.id = 'sent-' + sentenceIndex;
        div.innerHTML =
          `<div class="head">[${esc(shortenTagRange(item.tag))}]</div>` +
          `<div class="src">EN: ${esc(item.text)}</div>` +
          `<div class="tgt pending">TR: çevriliyor...</div>`;
        log.appendChild(div);
        sentenceItems.set(sentenceIndex, div);
      }
      log.scrollTop = log.scrollHeight;
    } else if (ev.type === 'batchRetry') {
      const div = document.createElement('div');
      div.className = 'retry';
      div.textContent = `↻ Batch ${ev.batchIndex + 1} parse hatası — 1 retry deneniyor...`;
      log.appendChild(div);
      log.scrollTop = log.scrollHeight;
    } else if (ev.type === 'batchFallback') {
      const div = document.createElement('div');
      div.className = 'fallback';
      div.textContent = `⚠ Batch ${ev.batchIndex + 1} parse başarısız (${ev.reason}). Tek tek çeviriye düşülüyor...`;
      log.appendChild(div);
      log.scrollTop = log.scrollHeight;
    } else if (ev.type === 'sentenceDone') {
      const div = sentenceItems.get(ev.sentenceIndex);
      if (div) {
        const tgt = div.querySelector('.tgt');
        tgt.classList.remove('pending');
        if (ev.method === 'dictionary') {
          tgt.classList.add('from-dict');
          tgt.classList.remove('tgt');
          tgt.innerHTML = `📖 TR: ${esc(ev.translation)} <span class="dict-note">(sözlükten)</span>`;
        } else if (ev.method === 'cache') {
          tgt.classList.add('from-cache');
          tgt.classList.remove('tgt');
          tgt.innerHTML = `♻️ TR: ${esc(ev.translation)} <span class="cache-note">(önceden çevrilmiş)</span>`;
        } else {
          tgt.innerHTML = `TR: ${esc(ev.translation)}`;
        }
      }
      bar.value = (ev.sentenceIndex + 1) / ev.total * 100;
      counter.textContent = `${ev.sentenceIndex + 1} / ${ev.total} cümle`;
      log.scrollTop = log.scrollHeight;
    } else if (ev.type === 'batchComplete') {
      const u = ev.usage;
      if (u) {
        const div = document.createElement('div');
        div.className = 'batch-tokens';
        const totalIn = (u.inputTokens || 0) + (u.cacheReadTokens || 0) + (u.cacheCreationTokens || 0);
        if (totalIn === 0 && (u.outputTokens || 0) === 0) {
          div.textContent = `🎫 Batch ${ev.batchIndex + 1}: LLM kullanılmadı (sözlük/cache)`;
        } else {
          const fmt = n => (n || 0).toLocaleString('tr-TR');
          const parts = [
            `↑ ${fmt(u.inputTokens)} giriş`,
            `↓ ${fmt(u.outputTokens)} çıkış`,
          ];
          if (u.cacheReadTokens) parts.push(`♻️ ${fmt(u.cacheReadTokens)} cache`);
          const cost = u.costUsd ? ` · $${u.costUsd.toFixed(4)}` : '';
          div.textContent = `🎫 Batch ${ev.batchIndex + 1}: ${parts.join(' · ')}${cost}`;
        }
        log.appendChild(div);
      }
      log.scrollTop = log.scrollHeight;
    } else if (ev.type === 'done') {
      es.close();
      if (state.currentEs === es) state.currentEs = null;
      setInfo({ 'Durum': '✓ Tamamlandı — tüm dosyalar hazır' });
      const entry = pendingEntries.get(jobId);
      if (entry) {
        entry.el.remove();
        pendingEntries.delete(jobId);
        refreshQueueEmpty();
      }
      loadHistory();
    } else if (ev.type === 'error') {
      setInfo({ 'Hata': ev.message });
      es.close();
    }
  };
  es.onerror = () => { /* auto-retry; server ends stream when done */ };
}
