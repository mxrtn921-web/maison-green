// Fenêtre « commandes en pause » : affichée une fois par visite, fermable.
(() => {
  const pop = document.querySelector('[data-pause-pop]');
  if (!pop) return;
  try { if (sessionStorage.getItem('mg_pause_seen')) return; } catch { /* navigation privée */ }
  pop.hidden = false;
  document.documentElement.classList.add('pause-locked');
  const btn = pop.querySelector('[data-pause-close]');
  const close = () => {
    pop.hidden = true;
    document.documentElement.classList.remove('pause-locked');
    try { sessionStorage.setItem('mg_pause_seen', '1'); } catch { /* ignore */ }
  };
  btn.addEventListener('click', close);
  pop.addEventListener('click', (e) => { if (e.target === pop) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) close(); });
  btn.focus();
})();
