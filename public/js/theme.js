// Theme cycle: light → dark → blue → light
const THEMES = ['light', 'dark', 'blue'];

function applyTheme(name) {
  const root = document.documentElement;
  const body = document.body;
  root.classList.remove('dark', 'blue');
  body.classList.remove('dark', 'blue');
  if (name === 'dark') { root.classList.add('dark'); body.classList.add('dark'); }
  else if (name === 'blue') { root.classList.add('blue'); body.classList.add('blue'); }
  localStorage.setItem('theme', name);
}

export function initTheme() {
  const savedTheme = localStorage.getItem('theme');
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const initial = THEMES.includes(savedTheme) ? savedTheme : (prefersDark ? 'dark' : 'light');
  applyTheme(initial);

  document.getElementById('theme-toggle').addEventListener('click', () => {
    const current = localStorage.getItem('theme') || 'light';
    const next = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
    applyTheme(next);
  });
}
