import { state } from './state.js';

const pauseBtn = document.getElementById('pause-btn');

function setPauseButtonUI(paused, running) {
  state.isPausedState = paused;
  pauseBtn.classList.toggle('paused', paused);
  if (running === 0) {
    pauseBtn.textContent = '⏸';
    pauseBtn.title = 'Çalışan iş yok';
    pauseBtn.style.opacity = '0.5';
  } else {
    pauseBtn.style.opacity = '1';
    pauseBtn.textContent = paused ? '▶' : '⏸';
    pauseBtn.title = paused
      ? `${running} iş duraklatıldı — devam ettirmek için tıkla`
      : `${running} iş çalışıyor — duraklatmak için tıkla`;
  }
}

async function refreshPauseState() {
  try {
    const res = await fetch('/api/jobs/running-state');
    if (!res.ok) return;
    const data = await res.json();
    setPauseButtonUI(data.allPaused, data.running);
  } catch {}
}

export function initPause() {
  pauseBtn.addEventListener('click', async () => {
    const endpoint = state.isPausedState ? '/api/jobs/resume-all' : '/api/jobs/pause-all';
    try {
      await fetch(endpoint, { method: 'POST' });
      await refreshPauseState();
    } catch (err) {
      alert('İşlem başarısız: ' + err.message);
    }
  });

  refreshPauseState();
  setInterval(refreshPauseState, 2500);
}
