// Top-right kebab menu: download-all / delete-all.
import { readErr } from './utils.js';
import { loadHistory } from './history.js';

export function initGlobalMenu() {
  const btn = document.getElementById('global-menu-btn');
  const el = document.getElementById('global-menu');

  function position() {
    const rect = btn.getBoundingClientRect();
    el.style.top = (rect.bottom + 8) + 'px';
    el.style.left = Math.max(8, rect.right - 220) + 'px';
  }

  btn.addEventListener('click', e => {
    e.stopPropagation();
    if (el.classList.contains('open')) { el.classList.remove('open'); return; }
    position();
    el.classList.add('open');
  });
  window.addEventListener('resize', () => {
    if (el.classList.contains('open')) position();
  });
  document.addEventListener('click', e => {
    if (!el.contains(e.target) && e.target !== btn) {
      el.classList.remove('open');
    }
  });

  document.getElementById('gmenu-download-all').addEventListener('click', async () => {
    el.classList.remove('open');
    try {
      const res = await fetch('/api/jobs/download-all', { method: 'POST' });
      if (!res.ok) { alert('Hata: ' + await readErr(res)); return; }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tum-v5-${Date.now()}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert('İndirme başarısız: ' + err.message);
    }
  });

  document.getElementById('gmenu-delete-all').addEventListener('click', async () => {
    el.classList.remove('open');
    if (!confirm('TÜM geçmişi (v1-v5 dahil tüm dosyalar ve klasör atamaları) kalıcı olarak silmek istediğinize emin misiniz?\n\nÇalışan işler atlanır.')) return;
    if (!confirm('Bu işlem GERİ ALINAMAZ. Onaylıyor musunuz?')) return;
    try {
      const res = await fetch('/api/jobs/delete-all', { method: 'POST' });
      if (!res.ok) { alert('Hata: ' + await readErr(res)); return; }
      const data = await res.json();
      let msg = `${data.deleted} iş silindi.`;
      if (data.skipped > 0) msg += `\n${data.skipped} iş çalıştığı için atlandı.`;
      alert(msg);
      loadHistory();
    } catch (err) {
      alert('Silme başarısız: ' + err.message);
    }
  });
}
