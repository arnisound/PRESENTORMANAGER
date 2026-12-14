// Saisie de texte dans la page (remplace window.prompt, absent de l'app Mac / PC).
// Renvoie une promesse : le texte saisi, ou null si l'on annule.
export function askText(message, value = '', { ok = 'OK', cancel = 'Annuler', type = 'text' } = {}) {
  return new Promise((resolve) => {
    const root = document.createElement('div');
    root.className = 'ask-modal';
    root.style.cssText = 'position:fixed;inset:0;z-index:1000;background:rgba(2,6,15,.7);display:flex;align-items:center;justify-content:center;padding:16px;font:14px system-ui,sans-serif';
    root.innerHTML = `<form style="background:#17171a;color:#eee;border:1px solid #333;border-radius:12px;padding:18px;width:min(420px,100%);display:flex;flex-direction:column;gap:12px;box-shadow:0 20px 60px rgba(0,0,0,.5)">
      <label style="font-weight:600"></label>
      <input style="font:inherit;padding:9px 10px;border-radius:7px;border:1px solid #444;background:#0c0c0e;color:#fff">
      <div style="display:flex;gap:8px;justify-content:flex-end">
        <button type="button" data-no style="font:inherit;padding:7px 14px;border-radius:7px;border:1px solid #444;background:#222;color:#eee;cursor:pointer"></button>
        <button type="submit" style="font:inherit;font-weight:600;padding:7px 16px;border-radius:7px;border:0;background:#c48626;color:#111;cursor:pointer"></button></div></form>`;
    root.querySelector('label').textContent = message;
    const input = root.querySelector('input');
    input.type = type; input.value = value ?? '';
    root.querySelector('[data-no]').textContent = cancel;
    root.querySelector('[type=submit]').textContent = ok;
    const done = (v) => { root.remove(); resolve(v); };
    root.querySelector('form').onsubmit = (e) => { e.preventDefault(); done(input.value); };
    root.querySelector('[data-no]').onclick = () => done(null);
    root.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
    root.addEventListener('mousedown', (e) => { if (e.target === root) done(null); });
    document.body.append(root);
    input.focus(); input.select();
  });
}
