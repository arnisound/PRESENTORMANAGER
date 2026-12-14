// Préférences : tous les réglages du logiciel, rangés par thème. Chaque
// modification est enregistrée immédiatement et s'applique à tous les écrans.
import { esc, getPin } from '/shared/client.js';
import { audioOutputs } from '/shared/renderer.js';
import { extSectionHtml, bindExt } from './prefs-ext.js';

const SECTIONS = [
  ['license', 'Licence'], ['brand', 'Entreprise (logo)'], ['video', 'Vidéo et performances'], ['audio', 'Audio'], ['play', 'Lecture'], ['regie', 'Régie et télécommande'], ['outputs', 'Sorties et rendu'], ['lt', 'Bandeau et habillage'],
  ['public', 'Public et présentateur'], ['timer', 'Chronomètre'], ['network', 'Réseau'], ['visio', 'Visio (invités)'], ['ndi', 'NDI'], ['api', 'Commandes à distance'], ['ext', 'OSC, MIDI et timecode'], ['rec', 'Enregistrement et streaming'], ['system', 'Système et sauvegarde'],
];

export function openPrefs({ getState, send, info, toast, openBackups, ext }) {
  let section = getState().license?.status === 'trial' || getState().license?.status === 'expired' ? 'license' : 'brand';
  let sinks = [];
  const loadSinks = async (ask = false) => {
    // Les noms des cartes son ne sont visibles qu'après une autorisation micro (navigateur).
    if (ask) { try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); } catch {} }
    sinks = await audioOutputs(true);
    render();
  };
  loadSinks();
  const root = document.createElement('div');
  root.className = 'modal';
  root.innerHTML = `<div class="modal-box prefs">
    <header class="modal-head"><b>Préférences</b><span class="hint">Enregistrées automatiquement</span><div class="spacer"></div><button class="btn primary" data-close>Fermer</button></header>
    <div class="prefs-body"><nav class="prefs-nav">${SECTIONS.filter(([k]) => k !== 'license' || (getState().license?.status || 'off') !== 'off').map(([k, l]) => `<button data-sec="${k}">${l}</button>`).join('')}</nav><div class="prefs-main"></div></div></div>`;
  document.body.append(root);
  const main = root.querySelector('.prefs-main');
  let audioInputs = null;
  let net = null, netBusy = false;
  const loadNet = async () => {
    netBusy = true; if (section === 'network') render();
    net = await fetch('/api/network', { headers: { 'x-pin': getPin() } }).then((r) => r.json()).catch(() => ({ error: true }));
    netBusy = false;
    window.dispatchEvent(new Event('presenthor:network'));
    if (section === 'network') render();
  };
  const unbindExt = bindExt(root, { getState, send, ext, render: () => render(), toast });

  const S = () => getState();
  const st = () => S().settings;
  const opt = (list, v) => list.map(([k, l]) => `<option value="${esc(k)}"${String(k) === String(v) ? ' selected' : ''}>${esc(l)}</option>`).join('');
  const row = (label, input, hint = '') => `<div class="pref"><div><div class="pref-l">${label}</div>${hint ? `<div class="hint">${hint}</div>` : ''}</div><div class="pref-i">${input}</div></div>`;
  const chk = (k, v = st()[k]) => `<label class="switch"><input type="checkbox" data-pref="${k}"${v !== false && v ? ' checked' : ''}><span></span></label>`;
  const num = (k, min, max, step = 1, unit = '') => `<span class="row"><input type="number" data-pref="${k}" min="${min}" max="${max}" step="${step}" value="${esc(st()[k] ?? '')}" style="width:96px">${unit ? `<span class="hint">${unit}</span>` : ''}</span>`;
  const sel = (k, list) => `<select data-pref="${k}">${opt(list, st()[k])}</select>`;
  const txt = (k, ph = '', type = 'text') => `<input type="${type}" data-pref="${k}" value="${esc(st()[k] ?? '')}" placeholder="${esc(ph)}">`;
  const color = (k) => `<input type="color" data-pref="${k}" value="${esc(st()[k] || '#000000')}">`;

  function render() {
    for (const b of root.querySelectorAll('[data-sec]')) b.classList.toggle('active', b.dataset.sec === section);
    const s = st();
    const base = location.origin;
    let h = '';
    if (section === 'license') {
      const L = S().license || { status: 'off' };
      const d = (t) => new Date(t).toLocaleDateString();
      const head = { off: 'Toutes les fonctions sont disponibles.', licensed: `Licence ${esc(L.edition || 'pro')} — ${esc(L.name || '')}`, trial: `Version d'essai : ${L.daysLeft} jour${L.daysLeft > 1 ? 's' : ''} restant${L.daysLeft > 1 ? 's' : ''}`, expired: `Version d'essai — ${esc(L.reason || 'terminée')}` }[L.status];
      h = `<div class="lic lic-${L.status}"><b>${head}</b>${L.status === 'licensed' ? `<span class="hint">${L.expiresAt ? 'Valable jusqu\'au ' + d(L.expiresAt) : 'Licence permanente'}</span>` : L.status === 'expired' ? '<span class="hint">Tout fonctionne, mais un petit filigrane « version d\'essai » apparaît sur les sorties.</span>' : L.status === 'trial' ? '<span class="hint">Toutes les fonctions, sans filigrane, jusqu\'au ' + d(L.trialEnd) + '.</span>' : ''}</div>`;
      if (L.status !== 'off') {
        h += row('Clé de licence', `<div class="col"><textarea data-lic-key rows="3" placeholder="PT1-…" spellcheck="false"></textarea><div class="row"><button class="btn sm primary" data-lic-activate>Activer</button>${L.status === 'licensed' ? '<button class="btn sm" data-lic-remove>Retirer la licence de cet ordinateur</button>' : ''}</div></div>`, 'Collez la clé reçue par e-mail. Aucune connexion Internet n\'est nécessaire.')
          + row('Acheter une licence', '<a class="btn sm" href="https://arnisoundtools.com" target="_blank" rel="noopener">arnisoundtools.com</a>');
      }
    } else if (section === 'brand') {
      const imgs = S().media.filter((m) => m.kind === 'image' && m.status !== 'error');
      const logo = S().media.find((m) => m.id === s.companyLogoMediaId);
      h = `<div class="brand-preview">${logo ? `<img src="/media/${esc(logo.file)}" alt="">` : '<span class="hint">Aucun logo</span>'}<b>${esc(s.companyName || '')}</b></div>`
        + row('Nom de l\'entreprise / de l\'événement', txt('companyName', 'Ma société'))
        + row('Logo', `<div class="row wrap"><select data-pref="companyLogoMediaId">${opt([['', '— aucun —'], ...imgs.map((m) => [m.id, m.name])], s.companyLogoMediaId || '')}</select>
            <label class="btn sm">Importer un logo…<input type="file" accept="image/*,.svg" data-brand-upload hidden></label></div>`, 'PNG transparent ou SVG conseillé. Le logo est aussi ajouté à la bibliothèque des médias.')
        + row('Couleur de l\'entreprise', color('accent'), 'Boutons, barres de sondage, bandeau, QR code, télécommande…')
        + row('Dans la régie (à côté de l\'aperçu)', chk('brandOnRegie'))
        + row('Sur la télécommande smartphone / tablette', chk('brandOnRemote'))
        + row('Sur la page de vote du public', chk('brandOnVote'))
        + row('Sur le retour présentateur', chk('brandOnPresenter'))
        + row('Logo quand rien n\'est diffusé (sorties)', `<select data-pref="logoMediaId">${opt([['', '— écran noir —'], ...imgs.map((m) => [m.id, m.name])], s.logoMediaId || '')}</select>`, 'Affiché sur les écrans en mode « logo ».');
    } else if (section === 'video') {
      h = row('Lecture des vidéos', sel('videoSync', [['smooth', 'Fluide — recommandé (comme un lecteur classique)'], ['strict', 'Synchronisée de près entre plusieurs écrans']]),
          '« Fluide » : chaque sortie se cale au lancement puis lit librement (image et son parfaits). « Synchronisée » : recalage plus fréquent, utile seulement pour un mur d\'écrans sur plusieurs ordinateurs.')
        + row('Vidéos dans les écrans de contrôle', sel('monitorVideo', [['proxy', 'Animées (version légère)'], ['still', 'Image fixe (économise la machine)'], ['off', 'Désactivées']]),
          'Régie, aperçu, retour présentateur, multiview. Les sorties publiques lisent toujours le fichier original.')
        + row('Optimiser automatiquement les vidéos importées', chk('autoOptimize'), 'Les formats lourds ou mal lus (HEVC, ProRes…) sont réencodés en H.264 en arrière-plan.')
        + row('Accélération matérielle (carte graphique)', chk('gpuAcceleration'), 'À laisser activée. Désactivez seulement en cas d\'image noire ou de plantage (redémarrage nécessaire).')
        + row('Forcer la carte graphique', chk('gpuForce'), 'Si la vidéo reste saccadée sur un PC dont la carte graphique est ignorée par sécurité (redémarrage nécessaire).')
        + row('Qualité de rendu des présentations', sel('renderScale', [[1, 'Standard'], [1.5, 'Haute'], [2, 'Très haute'], [3, 'Maximale']]))
        + row('Diapositives préchargées en avance', num('preloadSlides', 0, 10))
        + `<p class="hint">Pour un grand écran : préférez des vidéos en H.264 (bouton ⚡ dans les médias), une seule sortie avec le son, et les aperçus en « version légère » ou « image fixe ».</p>`;
    } else if (section === 'audio') {
      const opts = [['', 'Sortie par défaut du système'], ...sinks.filter((d) => d.deviceId !== 'default').map((d) => [d.deviceId, d.label || 'Carte son'])];
      const sinkSel = (attr, cur) => `<select ${attr}>${opt(opts, cur?.id && sinks.some((d) => d.deviceId === cur.id) ? cur.id : sinks.find((d) => d.label === cur?.label)?.deviceId || '')}</select>`;
      h = row('Carte son des sorties (par défaut)', sinkSel('data-sink="default"', s.audioDevice), 'Utilisée par toute sortie qui a le son, sauf si une autre carte lui est attribuée ci-dessous.')
        + `<div class="box"><b>Son par sortie</b>${S().outputs.map((o) => `<div class="pref"><div><div class="pref-l">${esc(o.name)}</div><div class="hint">${o.audio ? 'Son activé' : 'Muette'}</div></div>
            <div class="pref-i" style="gap:8px"><label class="switch"><input type="checkbox" data-out-audio="${o.id}"${o.audio ? ' checked' : ''}><span></span></label>${sinkSel(`data-sink="out:${o.id}"`, o.audioDevice)}</div></div>`).join('')}
          <span class="hint">Plusieurs sorties peuvent avoir le son, chacune sur sa carte : par ex. la salle sur la console, un retour scène sur une autre carte. Le son d'un écran est celui de ses calques.</span></div>`
        + row('Pré-écoute dans la régie', chk('regieListen'), 'Le moniteur de sortie de la régie devient audible, par ex. sur un casque.')
        + row('Carte son de la pré-écoute', sinkSel('data-sink="regie"', s.regieAudioDevice))
        + row('Son général (dB)', `<span class="row"><input type="range" min="-60" max="12" step="0.5" data-pref="masterGainDb" value="${s.masterGainDb ?? 0}" style="width:160px"><output>${(s.masterGainDb ?? 0) > 0 ? '+' : ''}${s.masterGainDb ?? 0} dB</output></span>`)
        + `<div class="row"><button class="btn sm" data-sinks-ask>Afficher le nom des cartes son</button><span class="hint">${sinks.length} sortie(s) audio détectée(s)</span></div>`;
    } else if (section === 'play') {
      h = row('Transition des nouveaux calques', sel('defaultLayerTransitionMs', [[0, 'Cut'], [250, 'Fondu 0,25 s'], [500, 'Fondu 0,5 s'], [1000, 'Fondu 1 s'], [2000, 'Fondu 2 s']]), 'Chaque calque garde ensuite son propre réglage.')
        + row('Type de transition des nouveaux calques', sel('defaultLayerTransition', [['fade', 'Fondu enchaîné'], ['dip', 'Passage par le noir'], ['slide-left', 'Glissement'], ['zoom', 'Zoom'], ['wipe', 'Volet']]), 'Réglable ensuite calque par calque (onglet Calque).')
        + row('Fin des vidéos importées', sel('defaultLoopMode', [['loop', 'Boucle'], ['once', 'Une fois (reste sur la fin)'], ['next', 'Puis clip suivant du calque'], ['clear', 'Une fois puis vider le calque']]))
        + row('Lancer les vidéos dès le déclenchement', chk('defaultAutoplay'))
        + row('Son général (dB)', `<span class="row"><input type="range" min="-60" max="12" step="0.5" data-pref="masterGainDb" value="${s.masterGainDb ?? 0}" style="width:160px"><output>${(s.masterGainDb ?? 0) > 0 ? '+' : ''}${s.masterGainDb ?? 0} dB</output></span>`, 'Niveau de tous les calques sur les sorties audio : 0 dB = niveau d\'origine, −60 = coupé, jusqu\'à +12 dB. Aussi réglable en haut de la régie.');
        + row('Vumètres', chk('meters'), 'Niveaux mesurés sur la sortie qui diffuse le son, affichés sous chaque calque et à côté du son général.')
    } else if (section === 'regie') {
      h = row('Taille des vignettes de la grille', sel('cellSize', [[96, 'Petites'], [132, 'Moyennes'], [168, 'Grandes'], [210, 'Très grandes']]))
        + row('Demander confirmation avant suppression', chk('confirmDelete'))
        + row('Télécommande : colonne suivante après la dernière diapo', `<label class="switch"><input type="checkbox" data-comp-pref="clickerColumns"${S().comp.clickerColumns ? ' checked' : ''}><span></span></label>`, 'Sans présentation à l\'écran, la télécommande déclenche les colonnes une à une.')
        + row('Anti-rebond de la télécommande', num('clickerDebounceMs', 0, 1000, 10, 'ms'), 'Ignore les doubles appuis envoyés par certaines télécommandes.')
        + row('Touche B (ou point) = écran noir', chk('blackoutKey'), 'Beaucoup de télécommandes ont un bouton « écran noir » qui envoie cette touche.')
        + row('Barre d\'espace = suivant', chk('spaceNext'));
    } else if (section === 'outputs') {
      h = row('Masquer le curseur sur les sorties', chk('hideCursor'))
        + row('Bandeau « connexion perdue » sur les écrans de contrôle', chk('showOfflineBanner'), 'Jamais affiché sur la sortie principale : elle garde sa dernière image.')
        + row('Couleur de fond des sorties', color('outputBackground'))
        + row('Empêcher la mise en veille des écrans', chk('keepAwake'))
        + row('Qualité de rendu des présentations', sel('renderScale', [[1, 'Standard'], [1.5, 'Haute'], [2, 'Très haute (écrans Retina / 4K)'], [3, 'Maximale']]), 'Plus haut = plus net, mais plus de mémoire.')
        + row('Diapositives préchargées en avance', num('preloadSlides', 0, 10))
        + row('Rejouer les animations PowerPoint', chk('pptAnimations'), 'Apparitions au clic (fondu, entrée, balayage, zoom…) rejouées sans PowerPoint. Désactivé : l\'étape s\'affiche directement.')
        + row('Transitions entre diapositives de PowerPoint', chk('pptTransitions'), 'Fondu, poussée, balayage… définis dans le fichier. Désactivé : passage sec.');
    } else if (section === 'lt') {
      h = row('Couleur d\'accent', color('accent'), 'Barres de sondage, bandeau, QR code…')
        + row('Position du bandeau (lower-third)', sel('lowerThirdPosition', [['left', 'En bas à gauche'], ['center', 'En bas au centre'], ['right', 'En bas à droite']]))
        + row('Modèle de bandeau', sel('lowerThirdStyle', [['dark', 'Sombre (filet de couleur)'], ['news', 'Info TV (deux blocs)'], ['minimal', 'Minimal (texte seul)'], ['glass', 'Verre dépoli'], ['card', 'Carte claire arrondie'], ['band', 'Bande pleine largeur'], ['neon', 'Néon'], ['accent', 'Couleur d\'accent'], ['light', 'Clair']]))
        + row('Logo de l\'entreprise dans le bandeau', chk('lowerThirdLogo'), 'Logo choisi dans Préférences → Entreprise.')
        + `<div class="lt-preview-row">${['dark', 'news', 'minimal', 'glass', 'card', 'band', 'neon'].map((k) => `<button class="lt-prev${st().lowerThirdStyle === k ? ' on' : ''}" data-lt-style="${k}" title="${k}"><span class="stage-mini"><span class="lower-third lt-left lt-${k}"><span class="lt-body"><span class="lt-text">Marie Dupont</span><span class="lt-sub">Directrice générale</span></span></span></span></button>`).join('')}</div>`;
    } else if (section === 'public') {
      h = row('Le public peut modifier son vote', chk('voteChange'))
        + row('Résultats visibles par défaut', chk('voteResultsDefault'))
        + row('Adresse des QR codes', '<button class="btn sm" data-sec="network">Réglages réseau…</button>', 'Adresse réseau ou adresse publique utilisée pour le QR code de vote : Préférences → Réseau.')
        + row('Chrono : alerte (orange) avant la fin', num('timerWarnSec', 0, 3600, 10, 'secondes'));
    } else if (section === 'timer') {
      h = row('Affichage du chronomètre', sel('timerShow', [['always', 'Toujours affiché'], ['running', 'Seulement quand il tourne'], ['never', 'Jamais (désactivé)']]), '« Seulement quand il tourne » : rien ne s\'affiche tant que vous ne l\'avez pas lancé.')
        + row('Sur le retour présentateur', chk('timerOnPresenter'))
        + row('Sur la télécommande smartphone', chk('timerOnRemote'))
        + row('Dans la régie', chk('timerOnRegie'))
        + row('Alerte (orange) avant la fin', num('timerWarnSec', 0, 3600, 10, 'secondes'))
        + `<p class="hint">Durée, mode (compte à rebours / chronomètre), départ et remise à zéro : cliquez sur le chrono en haut de la régie, ou onglet Direct.</p>`;
    } else if (section === 'visio') {
      const link = `${(s.publicUrl || '').replace(/\/$/, '') || base}/guest/?k=${s.guestToken || ''}`;
      h = row('Lien à envoyer aux intervenants', `<div class="col"><div class="link">${esc(link)}</div><div class="row"><button class="btn sm" data-copy="${esc(link)}">Copier</button><button class="btn sm" data-regen="guestToken">Nouveau lien</button></div></div>`, 'L\'intervenant ouvre ce lien dans Chrome, Edge, Safari ou Firefox : caméra + micro, sans rien installer. « Nouveau lien » invalide l\'ancien.')
        + row('Débit vidéo maximal par invité', num('guestMaxKbps', 300, 8000, 100, 'kbit/s'))
        + row('Traversée des box et pare-feu (STUN / TURN)', '<button class="btn sm" data-sec="network">Réglages réseau…</button>')
        + `<p class="hint">Sur Internet, l'invité doit pouvoir joindre PresenThor : adresse publique (tunnel Cloudflare, serveur en ligne…). Sur le même réseau, rien à régler.</p>`;
    } else if (section === 'network') {
      if (!net && !netBusy) loadNet();
      const KIND = { wifi: ['📶', 'Wi-Fi'], ethernet: ['🔌', 'Ethernet (câble)'], vpn: ['🔒', 'VPN'], virtual: ['🧩', 'Virtuel'], other: ['🌐', 'Réseau'] };
      const ifs = net?.interfaces || [];
      const pref = s.lanPreferred || '';
      h = `<div class="net-head"><div><b>Réseaux accessibles</b><span class="hint">${net?.hostname ? 'Ordinateur « ' + esc(net.hostname) + ' » · port ' + esc(net.port) : ''}</span></div>
          <button class="btn sm primary" data-net-refresh ${netBusy ? 'disabled' : ''}>${netBusy ? 'Recherche…' : '↻ Rafraîchir'}</button></div>
        ${net?.error ? '<p class="hint">Informations réseau indisponibles.</p>' : !net ? '<p class="hint">Recherche des réseaux…</p>' : `
        <div class="net-status"><span class="${net.internet ? 'ok' : 'bad'}">${net.internet ? '● Internet accessible' : '● Pas d\'accès Internet'}</span>
          <span>${ifs.length} réseau${ifs.length > 1 ? 'x' : ''} local${ifs.length > 1 ? 'aux' : ''}</span>
          <span>${net.pinRequired ? 'Régie protégée par code PIN' : 'Régie libre sur le réseau local'}</span></div>
        ${ifs.length ? `<ul class="net-list">${ifs.map((i) => `<li class="${(pref ? i.address === pref : i === ifs.find((x) => x.kind !== 'virtual' && x.kind !== 'vpn') || i === ifs[0]) ? 'on' : ''}">
            <span class="net-ico">${KIND[i.kind][0]}</span>
            <div class="net-name"><b translate="no">${esc(i.label)}</b><small>${KIND[i.kind][1]}${i.label !== i.name ? ' · ' + esc(i.name) : ''} · masque ${esc(i.netmask)}</small></div>
            <code class="link" translate="no">${esc(i.url)}</code>
            <button class="btn sm" data-copy="${esc(i.url)}">Copier</button>
            <label class="check" title="Adresse mise dans les QR codes (iPad, télécommande, vote, invités)"><input type="radio" name="net-pref" data-net-pref="${esc(i.address)}"${i.address === pref ? ' checked' : ''}> QR codes</label></li>`).join('')}</ul>
          <div class="row"><label class="check"><input type="radio" name="net-pref" data-net-pref=""${!pref ? ' checked' : ''}> Choix automatique de l'adresse des QR codes</label></div>`
          : '<p class="hint">Aucun réseau : branchez un câble ou rejoignez un Wi-Fi, puis « Rafraîchir ».</p>'}`}
        <h4>Accès depuis Internet</h4>`
        + row('Adresse publique', txt('publicUrl', 'https://evenement.mondomaine.fr', 'url'), 'Serveur en ligne ou tunnel (Cloudflare…). Remplace l\'adresse locale dans les QR codes de vote et le lien des invités. Laissez vide sur un réseau local.')
        + `<h4>Visio (invités à distance)</h4>`
        + row('Serveurs STUN', txt('stunServers', 'stun:stun.l.google.com:19302'), 'Permettent de traverser les box Internet. Séparés par des virgules.')
        + row('Serveur TURN (relais)', txt('turnUrl', 'turn:turn.mondomaine.fr:3478'), 'Nécessaire si un invité est derrière un pare-feu d\'entreprise strict.')
        + row('TURN : identifiant', txt('turnUser')) + row('TURN : mot de passe', txt('turnPass', '', 'password'))
        + `<h4>NDI</h4>`
        + row('Adresses IP à interroger', txt('ndiExtraIps', '192.168.1.20, 192.168.1.21'), 'Si les sources n\'apparaissent pas (réseau qui filtre la découverte automatique). Séparées par des virgules.')
        + `<h4>Commandes réseau</h4>`
        + row('Recevoir l\'OSC (Companion, QLab…)', chk('oscEnabled'))
        + row('Port OSC (UDP)', num('oscPort', 1024, 65535))
        + row('API HTTP : exiger le jeton', chk('apiRequireToken'), 'Jeton, exemples de commandes : section « Commandes à distance ».')
        + row('Code PIN de la régie', `<span>${info.pinRequired ? 'Activé' : 'Non défini'}</span>`, 'Variable PRESENTHOR_PIN au lancement. Un réglage dans l\'app viendra avec l\'accès Internet sécurisé.');
    } else if (section === 'ndi') {
      h = row('Sources introuvables ?', '<button class="btn sm" data-sec="network">Adresses NDI à interroger…</button>', 'Préférences → Réseau.')
        + row('Images par seconde des sorties NDI', sel('ndiFps', [[25, '25'], [30, '30'], [50, '50'], [60, '60']]))
        + row('Résolution des sorties NDI virtuelles', `<span class="row">${num('ndiWidth', 320, 3840)}<span>×</span>${num('ndiHeight', 180, 2160)}</span>`, 'Pour les sorties publiées en NDI sans écran.');
    } else if (section === 'api') {
      const tok = s.apiToken || '';
      const ex = (path) => `${base}${path}?token=${tok}`;
      h = row('Exiger le jeton pour chaque commande', chk('apiRequireToken'), 'Recommandé dès que PresenThor est joignable depuis Internet. Sans code PIN ni cette option, les commandes sont libres sur le réseau local.')
        + row('Jeton d\'API', `<div class="col"><code class="link">${esc(tok)}</code><div class="row"><button class="btn sm" data-copy="${esc(tok)}">Copier</button><button class="btn sm" data-regen="apiToken">Nouveau jeton</button></div></div>`, 'À joindre à chaque commande (paramètre ?token=, ou en-tête X-Token).')
        + `<div class="box"><b>Exemples (ouvrir l'adresse déclenche l'action)</b>
          ${[['/api/go/column/1', 'Colonne 1'], ['/api/go/clip/2/3', 'Clip colonne 3 du calque 2'], ['/api/go/next', 'Suivant'], ['/api/go/prev', 'Précédent'], ['/api/go/blackout', 'Écran noir'], ['/api/go/clear', 'Tout vider'], ['/api/go/opacity/2/0.5', 'Calque 2 à 50 %'], ['/api/go/master/1', 'Master à 100 %'], ['/api/go/slide/4', 'Diapo 4'], ['/api/status', 'État (JSON)']].map(([p, l]) => `<div class="api-row"><span>${l}</span><code>${esc(ex(p))}</code></div>`).join('')}
          <span class="hint">Pour tout le reste : POST /api/action avec l'action en JSON, ex. {"type":"comp.column.trigger","col":0}. Compatible Stream Deck (Companion, requête HTTP), automates, scripts, et plus tard un relais Internet (Cloudflare).</span></div>`;
    } else if (section === 'ext') {
      h = extSectionHtml({ st: st(), row, chk, num, info, ext, audioInputs });
      if (!audioInputs && st().tcSource === 'ltc') navigator.mediaDevices?.enumerateDevices().then((d) => { audioInputs = d.filter((x) => x.kind === 'audioinput'); render(); }).catch(() => {});
    } else if (section === 'rec') {
      const desk = !!window.presenthor?.chooseRecFolder;
      const outs = S().outputs.filter((o) => !['presenter', 'multiview'].includes(o.source));
      const presets = [['', 'Choisir un service…'], ['rtmp://a.rtmp.youtube.com/live2', 'YouTube'], ['rtmps://live-api-s.facebook.com:443/rtmp', 'Facebook'], ['rtmps://rtmp-global.cloud.vimeo.com:443/live', 'Vimeo'], ['rtmp://live.twitch.tv/app', 'Twitch'], ['rtmps://www.linkedin.com/live', 'LinkedIn (adresse fournie par LinkedIn)']];
      h = `<p class="hint">Boutons <b>● REC</b> et <b>◉ LIVE</b> dans le bandeau de la régie. L'image et le son de la sortie choisie sont encodés par l'app Mac/PC (H.264 + AAC) ; l'enregistrement et la diffusion peuvent tourner en même temps. En cas de coupure réseau, la diffusion reprend toute seule.</p>`
        + row('Sortie enregistrée / diffusée', `<select data-pref="recOutput">${opt(outs.map((o) => [o.id, o.name]), s.recOutput || 'out_public')}</select>`, 'Son compris, même si cette sortie est muette dans la salle.')
        + row('Résolution', `<span class="row">${num('recWidth', 320, 3840)}<span>×</span>${num('recHeight', 180, 2160)}</span>`, 'Prise en compte au prochain démarrage.')
        + row('Images par seconde', sel('recFps', [[25, '25'], [30, '30'], [50, '50'], [60, '60']]))
        + `<h4>Enregistrement</h4>`
        + row('Dossier', desk ? `<div class="row wrap"><code class="link" data-rec-folder>${esc(s.recFolder || '…')}</code><button class="btn sm" data-rec-choose>Choisir…</button><button class="btn sm" data-rec-open>Ouvrir</button></div>` : txt('recFolder', 'Vidéos/PresenThor'), 'Un fichier MP4 par enregistrement, lisible même si l\'ordinateur s\'arrête brutalement.')
        + row('Débit vidéo', num('recBitrate', 1000, 50000, 500, 'kb/s'), '8 000 à 12 000 conseillé en 1080p.')
        + `<h4>Diffusion en direct (RTMP)</h4>`
        + row('Service', `<select data-rec-preset>${opt(presets, '')}</select>`)
        + row('Adresse du serveur', txt('streamUrl', 'rtmp://…'))
        + row('Clé de diffusion', `<input type="password" data-pref="streamKey" value="${esc(s.streamKey || '')}" placeholder="clé fournie par le service" autocomplete="off">`, 'Jamais affichée ailleurs ni incluse dans le rapport de diagnostic.')
        + row('Débit vidéo', num('streamBitrate', 1000, 20000, 500, 'kb/s'), '4 500 à 6 000 conseillé en 1080p ; vérifiez le débit montant de la connexion.');
      if (desk) window.presenthor.recFolder().then((f) => { const c = main.querySelector('[data-rec-folder]'); if (c) c.textContent = f; });
    } else if (section === 'system') {
      const conv = (info.converters || []).map((c) => ({ libreoffice: 'LibreOffice', powerpoint: 'PowerPoint', keynote: 'Keynote' }[c]));
      h = row('Langue de l\'interface', `<select data-pref="language">${opt([['fr', 'Français'], ['en', 'English']], s.language || 'fr')}</select>`, 'Régie, sorties, télécommande et page de vote du public.')
        + row('Conversion PowerPoint / Keynote', `<span>${conv.length ? conv.join(', ') : 'aucun logiciel — installez LibreOffice (gratuit)'}</span>`)
        + row('Adresses réseau', '<button class="btn sm" data-sec="network">Réseau…</button>')
        + row('Version', `<div class="row wrap"><span>PresenThor ${esc(S().appUpdate?.current || info.version || '')}</span><button class="btn sm" data-upd-check>Rechercher une mise à jour</button>${S().appUpdate?.state === 'none' ? '<span class="hint">à jour</span>' : S().appUpdate?.version ? `<span class="hint">version ${esc(S().appUpdate.version)} disponible</span>` : ''}</div>`)
        + row('Rechercher les mises à jour automatiquement', chk('autoUpdate'), 'Au lancement puis toutes les 6 heures. Sous Windows, la nouvelle version se télécharge en arrière-plan et s\'installe à la fermeture de l\'app (jamais pendant un spectacle). Sur Mac, un bouton ⬆ dans le bandeau mène au téléchargement.')
        + row('Sauvegardes horodatées et paquet de spectacle', '<button class="btn sm primary" data-backups>Ouvrir…</button>', 'Restaurer une version précédente, ou exporter / ouvrir un paquet .presenthor (show + tous les médias) pour changer de machine.')
        + row('Sauvegarde automatique toutes les', num('backupEveryMin', 1, 60, 1, 'minutes'), 'Seulement si le show a changé.')
        + row('Nombre de sauvegardes gardées', num('backupKeep', 5, 500))
        + row('Sauvegarde du show', `<div class="row"><a class="btn sm" href="/api/export${getPin() ? '?pin=' + encodeURIComponent(getPin()) : ''}">Exporter (.json)</a><label class="btn sm">Importer…<input type="file" accept=".json" data-import hidden></label></div>`, 'L\'export contient la grille, les réglages, les sondages ; les fichiers médias restent dans le dossier de l\'app.');
    }
    main.innerHTML = h;
  }

  const save = (key, value) => send({ type: 'settings.update', patch: { [key]: value } });
  root.addEventListener('change', async (e) => {
    const inp = e.target.closest('[data-brand-upload]');
    if (!inp?.files?.[0]) return;
    const fd = new FormData(); fd.append('files', inp.files[0]);
    const pin = getPin();
    const r = await fetch('/api/media' + (pin ? '?pin=' + encodeURIComponent(pin) : ''), { method: 'POST', body: fd }).then((x) => x.json()).catch(() => null);
    const m = Array.isArray(r) ? r[0] : r?.media?.[0] || r?.created?.[0];
    if (m?.id) { await save('companyLogoMediaId', m.id); toast?.('Logo importé'); setTimeout(render, 300); }
    else toast?.('Import du logo impossible');
  });
  root.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-close]') || t === root) return close();
    if (t.closest('[data-backups]')) return openBackups?.();
    const lts = t.closest('[data-lt-style]')?.dataset.ltStyle;
    if (lts) { await save('lowerThirdStyle', lts); return render(); }
    const sec = t.closest('[data-sec]');
    if (sec) { section = sec.dataset.sec; return render(); }
    if (t.closest('[data-sinks-ask]')) return loadSinks(true);
    if (t.closest('[data-net-refresh]')) return loadNet();
    if (t.matches('[data-net-pref]')) { await save('lanPreferred', t.dataset.netPref); window.dispatchEvent(new Event('presenthor:network')); return loadNet(); }
    if (t.closest('[data-lic-activate]')) { const r = await send({ type: 'license.activate', key: root.querySelector('[data-lic-key]').value }); toast(r?.error || 'Licence activée, merci !', 4000); return render(); }
    if (t.closest('[data-lic-remove]')) { if (!confirm('Retirer la licence de cet ordinateur ? (pour l\'installer sur un autre)')) return; await send({ type: 'license.remove' }); return render(); }
    if (t.closest('[data-upd-check]')) { const r = await send({ type: 'app.update.check' }); if (r?.error) toast(r.error, 5000); setTimeout(render, 1500); return; }
    if (t.closest('[data-rec-open]')) return window.presenthor?.openRecFolder();
    if (t.closest('[data-rec-choose]')) { const f = await window.presenthor?.chooseRecFolder(); if (f) { await save('recFolder', f); render(); } return; }
    if (t.dataset.copy) { navigator.clipboard.writeText(t.dataset.copy).then(() => toast('Copié')); return; }
    if (t.dataset.regen) {
      if (!confirm('Générer un nouveau ' + (t.dataset.regen === 'apiToken' ? 'jeton ? L\'ancien ne fonctionnera plus.' : 'lien ? L\'ancien ne fonctionnera plus.'))) return;
      await send({ type: 'settings.regenerate', key: t.dataset.regen });
      render();
    }
  });
  root.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.dataset.import !== undefined) {
      const file = el.files[0];
      if (!file || !confirm('Remplacer le show actuel par ce fichier ?')) return;
      const r = await fetch('/api/import', { method: 'POST', headers: { 'content-type': 'application/json', 'x-pin': getPin() }, body: await file.text() });
      toast(r.ok ? 'Show importé' : 'Import impossible');
      return;
    }
    if (el.dataset.recPreset !== undefined) { if (el.value) { await save('streamUrl', el.value); render(); } return; }
    if (el.dataset.compPref) return send({ type: 'comp.settings', [el.dataset.compPref]: el.checked });
    if (el.dataset.sink) {
      const d = sinks.find((x) => x.deviceId === el.value);
      const dev = d ? { id: d.deviceId, label: d.label } : null;
      const k = el.dataset.sink;
      if (k === 'default') return save('audioDevice', dev);
      if (k === 'regie') return save('regieAudioDevice', dev);
      return send({ type: 'output.update', id: k.slice(4), patch: { audioDevice: dev } });
    }
    if (el.dataset.outAudio) { await send({ type: 'output.update', id: el.dataset.outAudio, patch: { audio: el.checked } }); return render(); }
    const k = el.dataset.pref;
    if (!k) return;
    const v = el.type === 'checkbox' ? el.checked : el.type === 'number' || el.type === 'range' || /^-?\d+(\.\d+)?$/.test(el.value) && el.tagName === 'SELECT' ? Number(el.value) : el.value;
    await save(k, v);
  });
  root.addEventListener('input', (e) => {
    const el = e.target;
    if (el.type === 'range' && el.dataset.pref) {
      const v = Number(el.value);
      el.nextElementSibling.textContent = el.dataset.pref === 'masterGainDb' ? (v <= -60 ? '−∞' : (v > 0 ? '+' : '') + v + ' dB') : Math.round(v * 100) + ' %';
      save(el.dataset.pref, Number(el.value));
    }
  });
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  window.addEventListener('keydown', onKey, true);
  function close() { window.removeEventListener('keydown', onKey, true); unbindExt?.(); ext?.cancelLearn?.(); root.remove(); }
  render();
}
