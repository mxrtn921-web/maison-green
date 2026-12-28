// Maison Green — contrôle d'âge obligatoire (CBD, alcool).
// S'affiche à l'ouverture d'un rayon ou d'une fiche réservés aux majeurs, et avant tout ajout au panier
// d'un produit réservé aux majeurs. Le client doit saisir sa date de naissance ; en dessous de 18 ans, l'accès est refusé.
(() => {
  const KEY = 'mg_age_ok';
  const DAYS = 30;
  let memoryOk = false;
  const isOk = () => {
    if (memoryOk) return true;
    try { const t = Number(localStorage.getItem(KEY)); return t > 0 && Date.now() - t < DAYS * 864e5; } catch { return false; }
  };
  const remember = () => { memoryOk = true; try { localStorage.setItem(KEY, String(Date.now())); } catch { /* navigation privée */ } };

  const ageFrom = (d, m, y) => {
    const birth = new Date(y, m - 1, d);
    if (birth.getFullYear() !== y || birth.getMonth() !== m - 1 || birth.getDate() !== d) return null;
    const now = new Date();
    let age = now.getFullYear() - y;
    if (now.getMonth() < m - 1 || (now.getMonth() === m - 1 && now.getDate() < d)) age -= 1;
    return age;
  };

  let open = null;
  function gate({ onPass, blocking }) {
    if (open) return;
    const wrap = document.createElement('div');
    wrap.className = 'age-gate';
    wrap.innerHTML = `
      <div class="age-gate-card" role="dialog" aria-modal="true" aria-labelledby="age-title" aria-describedby="age-desc">
        <span class="age-gate-badge">18+</span>
        <h2 id="age-title">Tu as 18 ans ?</h2>
        <p id="age-desc">Les produits à base de CBD et l’alcool sont réservés aux personnes majeures. Saisis ta date de naissance pour continuer.</p>
        <form class="age-gate-form" novalidate>
          <fieldset>
            <legend class="sr-only">Date de naissance</legend>
            <label><span>Jour</span><input name="d" inputmode="numeric" maxlength="2" placeholder="JJ" autocomplete="bday-day" required></label>
            <label><span>Mois</span><input name="m" inputmode="numeric" maxlength="2" placeholder="MM" autocomplete="bday-month" required></label>
            <label class="y"><span>Année</span><input name="y" inputmode="numeric" maxlength="4" placeholder="AAAA" autocomplete="bday-year" required></label>
          </fieldset>
          <p class="age-gate-error" role="alert" aria-live="assertive"></p>
          <button class="btn btn-primary btn-lg" type="submit">Valider</button>
        </form>
        <a class="age-gate-out" href="/">J’ai moins de 18 ans</a>
        <p class="age-gate-legal"><strong>L’abus d’alcool est dangereux pour la santé, à consommer avec modération.</strong><br>Vente interdite aux mineurs. Une pièce d’identité est demandée à la livraison.</p>
      </div>`;
    document.body.appendChild(wrap);
    document.documentElement.classList.add('age-locked');
    open = wrap;
    const form = wrap.querySelector('form');
    const err = wrap.querySelector('.age-gate-error');
    const inputs = [...form.querySelectorAll('input')];
    inputs[0].focus();
    inputs.forEach((inp, i) => inp.addEventListener('input', () => {
      inp.value = inp.value.replace(/\D/g, '');
      if (i < 2 && inp.value.length === 2) inputs[i + 1].focus();
    }));
    const close = () => { wrap.remove(); document.documentElement.classList.remove('age-locked'); open = null; };
    if (!blocking) wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    wrap.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !blocking) close();
      if (e.key === 'Tab') { // garde le focus dans la fenêtre
        const f = [...wrap.querySelectorAll('input, button, a')];
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const [d, m, y] = inputs.map((x) => Number(x.value));
      const age = d && m && y > 1900 ? ageFrom(d, m, y) : null;
      if (age === null || age > 120) { err.textContent = 'Date de naissance invalide.'; return; }
      if (age < 18) {
        form.remove();
        wrap.querySelector('#age-title').textContent = 'Désolé';
        wrap.querySelector('#age-desc').textContent = 'Ce rayon est réservé aux personnes majeures. Tu peux continuer sur le reste de la boutique.';
        wrap.querySelector('.age-gate-out').textContent = 'Retour à l’accueil';
        wrap.querySelector('.age-gate-out').focus();
        return;
      }
      remember();
      close();
      onPass?.();
    });
  }

  // 1. Rayon ou fiche réservés aux majeurs : la fenêtre s'ouvre tout de suite et ne se ferme pas sans réponse.
  if (document.querySelector('[data-age-gate]') && !isOk()) gate({ blocking: true });

  // 2. Ajout au panier d'un produit réservé aux majeurs depuis une autre page (recherche, accueil…).
  window.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-adult] [data-act="add"], [data-adult] [data-act="inc"]');
    if (!btn || isOk()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    gate({ blocking: false, onPass: () => btn.click() });
  }, true);
})();
