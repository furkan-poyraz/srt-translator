// Viewer card: single-file viewer + side-by-side (v2↔v3, v1↔v5, v2↔v2c).
import { state, viewerState } from './state.js';
import { esc, shortenTagRange } from './utils.js';

const viewerCard = document.getElementById('viewer-card');
const viewerTitle = document.getElementById('viewer-title');
const viewerContent = document.getElementById('viewer-content');
const viewerSxs = document.getElementById('viewer-sxs');
const viewerModeRow = document.getElementById('viewer-mode-row');

function setViewerMode(mode) {
  viewerState.mode = mode;
  for (const btn of viewerModeRow.querySelectorAll('.viewer-mode-btn')) {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  }
  if (mode === 'single') {
    viewerSxs.classList.add('hidden');
    viewerContent.classList.remove('hidden');
    if (viewerState.singleUrl) loadSingle(viewerState.singleUrl, viewerState.singleName);
  } else {
    viewerContent.classList.add('hidden');
    viewerSxs.classList.remove('hidden');
    loadSxs(mode);
  }
}

async function loadSingle(url, name) {
  viewerTitle.textContent = name;
  viewerContent.textContent = 'Yükleniyor...';
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    viewerContent.textContent = await res.text();
  } catch (err) {
    viewerContent.textContent = 'Hata: ' + err.message;
  }
}

function parseTagged(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^\[([0-9][0-9\-]*)\]\s*(.*)$/);
    if (m) out.push({ tag: m[1], text: m[2] });
  }
  return out;
}

function parseSubtitle(text, format) {
  text = text.replace(/\r\n/g, '\n').replace(/^﻿/, '');
  const rawBlocks = text.trim().split(/\n\n+/);
  if (format === 'vtt' && rawBlocks[0] && rawBlocks[0].startsWith('WEBVTT')) rawBlocks.shift();
  const blocks = [];
  let autoId = 1;
  for (const rb of rawBlocks) {
    const lines = rb.split('\n');
    let i = 0;
    let id;
    if (lines[i] && !lines[i].includes('-->')) { id = lines[i].trim(); i++; } else { id = String(autoId); }
    if (i >= lines.length || !lines[i].includes('-->')) continue;
    i++;
    const body = lines.slice(i).join('\n').trim();
    blocks.push({ id, text: body });
    autoId++;
  }
  return blocks;
}

async function loadSxs(mode) {
  const { jobId, baseName, format } = viewerState;
  let leftVer, rightVer, leftLabel, rightLabel, diffOnly = false;
  if (mode === 'v2v2c') { leftVer = 'v2'; rightVer = 'v2c'; leftLabel = 'EN (orijinal)'; rightLabel = 'EN (düzeltilmiş)'; diffOnly = true; }
  else if (mode === 'v2v3') { leftVer = 'v2'; rightVer = 'v3'; leftLabel = 'EN'; rightLabel = 'TR'; }
  else { leftVer = 'v1'; rightVer = 'v5'; leftLabel = 'EN'; rightLabel = 'TR'; }

  viewerTitle.textContent = `${baseName} — ${leftVer.toUpperCase()} ↔ ${rightVer.toUpperCase()}`;
  viewerSxs.innerHTML = '<div class="sxs-error">Yükleniyor...</div>';

  try {
    const [leftRes, rightRes] = await Promise.all([
      fetch(`/api/download/${jobId}/${leftVer}`),
      fetch(`/api/download/${jobId}/${rightVer}`),
    ]);
    if (!leftRes.ok) throw new Error(`${leftVer.toUpperCase()} bulunamadı (${leftRes.status})`);
    if (!rightRes.ok) throw new Error(`${rightVer.toUpperCase()} bulunamadı (${rightRes.status})`);
    const leftText = await leftRes.text();
    const rightText = await rightRes.text();

    let rows;
    if (mode === 'v1v5') {
      const leftBlocks = parseSubtitle(leftText, format);
      const rightBlocks = parseSubtitle(rightText, format);
      const rightMap = new Map(rightBlocks.map(b => [b.id, b.text]));
      rows = leftBlocks.map(b => ({
        key: b.id,
        en: b.text,
        tr: rightMap.get(b.id) || '',
      }));
    } else {
      // v2v3 or v2v2c — both tagged format
      const leftItems = parseTagged(leftText);
      const rightMap = new Map(parseTagged(rightText).map(it => [it.tag, it.text]));
      rows = leftItems.map(it => ({
        key: it.tag,
        en: it.text,
        tr: rightMap.get(it.tag) || '',
      }));
    }

    if (diffOnly) {
      // Show only rows where right side exists AND differs from left
      const filtered = rows.filter(r => r.tr && r.tr !== r.en);
      if (filtered.length === 0) {
        viewerSxs.innerHTML = `<div class="sxs-error" style="color:var(--text-muted)">✓ Hiçbir düzeltme yapılmadı — v2 ile v2c aynı.</div>`;
        return;
      }
      renderSxs(filtered, leftLabel, rightLabel, /*diff=*/true);
    } else {
      renderSxs(rows, leftLabel, rightLabel, /*diff=*/false);
    }
  } catch (err) {
    viewerSxs.innerHTML = `<div class="sxs-error">Hata: ${esc(err.message)}</div>`;
  }
}

function renderSxs(rows, leftLabel = 'EN', rightLabel = 'TR', diff = false) {
  const html = [
    `<div class="sxs-row sxs-header"><div>tag</div><div>${esc(leftLabel)}</div><div>${esc(rightLabel)}</div></div>`,
  ];
  for (const r of rows) {
    const pending = !diff && (r.tr.includes('çeviri bekleniyor') || r.tr.length === 0);
    const cls = pending ? 'sxs-row pending' : 'sxs-row';
    let enHtml = esc(r.en);
    let trHtml = esc(r.tr);
    if (diff) {
      // word-level diff highlight for EN→corrected pair
      [enHtml, trHtml] = highlightDiff(r.en, r.tr);
    }
    html.push(`<div class="${cls}">
      <div class="sxs-tag">${esc(shortenTagRange(r.key))}</div>
      <div class="sxs-en">${enHtml}</div>
      <div class="sxs-tr">${trHtml}</div>
    </div>`);
  }
  viewerSxs.innerHTML = html.join('');
}

// Simple word-level diff: marks tokens that differ between left and right.
function highlightDiff(left, right) {
  const lw = left.split(/(\s+)/);
  const rw = right.split(/(\s+)/);
  const max = Math.max(lw.length, rw.length);
  const leftOut = [];
  const rightOut = [];
  for (let i = 0; i < max; i++) {
    const a = lw[i] ?? '';
    const b = rw[i] ?? '';
    if (a === b) {
      leftOut.push(esc(a));
      rightOut.push(esc(b));
    } else {
      leftOut.push(`<span style="background:rgba(244,135,113,0.25); text-decoration:line-through; color:var(--log-err);">${esc(a)}</span>`);
      rightOut.push(`<span style="background:rgba(181,206,168,0.25); color:var(--log-tgt); font-weight:bold;">${esc(b)}</span>`);
    }
  }
  return [leftOut.join(''), rightOut.join('')];
}

export function initViewer() {
  document.getElementById('viewer-close').addEventListener('click', () => {
    viewerCard.classList.add('hidden');
  });

  viewerModeRow.addEventListener('click', e => {
    const btn = e.target.closest('.viewer-mode-btn');
    if (!btn) return;
    const mode = btn.dataset.mode;
    if (mode === viewerState.mode) return;
    if ((mode === 'v2v3' || mode === 'v1v5' || mode === 'v2v2c') && !viewerState.jobId) {
      alert('Karşılaştırma modu için bir dosyayı geçmişten aç.');
      return;
    }
    setViewerMode(mode);
  });

  document.addEventListener('click', async e => {
    const link = e.target.closest('a[data-view="1"]');
    if (!link) return;
    e.preventDefault();
    const url = link.getAttribute('href');
    const name = link.getAttribute('data-name') || 'içerik';
    const m = url.match(/\/api\/download\/([^/]+)\/(v[12345])/);
    if (m) {
      viewerState.jobId = m[1];
      viewerState.baseName = name.replace(/\.(v[12345])$/, '');
      const item = (state.lastHistory || []).find(it => it.jobId === viewerState.jobId);
      viewerState.format = item?.format || 'srt';
    }
    viewerState.singleUrl = url;
    viewerState.singleName = name;
    viewerCard.classList.remove('hidden');
    viewerCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setViewerMode('single');
  });

}
