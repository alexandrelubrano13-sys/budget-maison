/* =====================================================================
   BUDGET MAISON — l'appli (écrans)
   ===================================================================== */
(function () {
  'use strict';
  var VERSION_APPLI = '8.0.1';
  const NB_MOIS_CONSEILS = 3;     // mois complets analysés pour les conseils
  const NB_MOIS_GRAPHES = 12;     // mois affichés dans Évolution
  const SEUIL_ATTENTION = 0.8;    // jauge orange à partir de 80 % du budget
  const $ = id => document.getElementById(id);
  const D = window.Donnees;

  // Toute erreur JavaScript est affichée dans un bandeau rouge au lieu de figer la page
  function afficherErreur(texte) {
    const b = $('bandeauErreur');
    b.querySelector('span').textContent = '⚠️ ' + texte;
    b.hidden = false;
  }
  $('fermerBandeau').onclick = () => { $('bandeauErreur').hidden = true; };
  window.addEventListener('error', e => afficherErreur('Erreur : ' + (e.message || e.error)));
  window.addEventListener('unhandledrejection', e => afficherErreur('Erreur : ' + (e.reason && e.reason.message ? e.reason.message : e.reason)));

  let etat = null;
  let vueActive = 'vueSaisie';
  let ongletAnalyse = 'conseils';
  let typeSaisie = 'Dépense';
  let categorieSaisie = '';
  let moisAffiche = '';
  let catOuverte = '';
  let derniereSynchro = 0;

  const euros = n => (Number(n) || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const eurosRonds = n => (Number(n) || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const arrondi2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const lireMontant = s => parseFloat(String(s || '').replace(/\s/g, '').replace(',', '.'));
  const deux = n => (n < 10 ? '0' : '') + n;
  const isoDe = d => d.getFullYear() + '-' + deux(d.getMonth() + 1) + '-' + deux(d.getDate());
  const coul = nom => getComputedStyle(document.documentElement).getPropertyValue(nom).trim() || '#888';

  function el(tag, classe, texte) {
    const e = document.createElement(tag);
    if (classe) e.className = classe;
    if (texte !== undefined) e.textContent = texte;
    return e;
  }

  function moisDe(dateISO) { return String(dateISO).slice(0, 7); }
  function moisCourant() { return moisDe(etat.aujourdHui); }
  function decalerMois(mois, n) {
    const [a, m] = mois.split('-').map(Number);
    const d = new Date(a, m - 1 + n, 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }
  function nomMois(mois, court) {
    const [a, m] = mois.split('-').map(Number);
    const t = new Date(a, m - 1, 1).toLocaleDateString('fr-FR', court ? { month: 'short', year: '2-digit' } : { month: 'long', year: 'numeric' });
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  function dateCourte(dateISO) {
    const [a, m, j] = dateISO.split('-').map(Number);
    return new Date(a, m - 1, j).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  }
  function jourLong(dateISO) {
    if (dateISO === etat.aujourdHui) return 'Aujourd’hui';
    const [a, m, j] = dateISO.split('-').map(Number);
    const d = new Date(a, m - 1, j), hier = new Date(); hier.setDate(hier.getDate() - 1);
    if (isoDe(d) === isoDe(hier)) return 'Hier';
    return d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  }
  function moisDebut() { return moisDe(etat.dateSoldeInitial); }

  function categorie(nom) { return etat.categories.find(c => c.nom === nom); }
  function icone(nom) { const c = categorie(nom); return c && c.icone ? c.icone : '•'; }
  function categoriesActives(type) {
    return etat.categories.filter(c => c.type === type && c.active).sort((a, b) => a.ordre - b.ordre);
  }

  /** Budget d'une catégorie pour un mois (dernier budget en vigueur). */
  function budgetDe(nom, mois) {
    let b = null;
    etat.budgets.forEach(x => {
      if (x.categorie === nom && x.depuis <= mois && (!b || x.depuis >= b.depuis)) b = x;
    });
    return b ? b.montant : 0;
  }

  function operationsDuMois(mois) { return etat.transactions.filter(t => moisDe(t.date) === mois); }
  function total(ops, type, cat) {
    return arrondi2(ops.filter(t => t.type === type && (!cat || t.categorie === cat)).reduce((s, t) => s + t.montant, 0));
  }
  /** Charges fixes en cours d'une catégorie. permanentes = sans les paiements en plusieurs fois. */
  function totalCharges(cat, permanentes) {
    return arrondi2(etat.charges.filter(c => c.active && c.categorie === cat &&
      (!c.fin || c.fin >= moisCourant()) && (!permanentes || !c.fin)).reduce((s, c) => s + c.montant, 0));
  }
  function ecartMois(a, b) {
    const [ya, ma] = a.split('-').map(Number), [yb, mb] = b.split('-').map(Number);
    return (yb - ya) * 12 + (mb - ma);
  }
  /** Nombre d'échéances restant à prélever (y compris ce mois-ci si pas encore passée). */
  function echeancesRestantes(c) {
    if (!c.fin || c.fin < moisCourant()) return 0;
    return ecartMois(moisCourant(), c.fin) + (c.dernierMois >= moisCourant() ? 0 : 1);
  }
  const estAuto = t => t.origine === 'Charge fixe' || t.origine === 'Échéance';

  /** Solde au début d'un mois = solde initial + toutes les opérations depuis la date du solde initial. */
  function soldeDebut(mois) {
    const limite = mois + '-01';
    let s = etat.soldeInitial;
    etat.transactions.forEach(t => {
      if (t.date >= etat.dateSoldeInitial && t.date < limite) s += t.type === 'Revenu' ? t.montant : -t.montant;
    });
    return arrondi2(s);
  }
  function soldeFin(mois) {
    const ops = operationsDuMois(mois).filter(t => t.date >= etat.dateSoldeInitial);
    return arrondi2(soldeDebut(mois) + total(ops, 'Revenu') - total(ops, 'Dépense'));
  }

  // ============================================================
  //  DONNÉES (Google Sheet, via donnees.js)
  // ============================================================
  function preparerEtat(e) {
    e.aujourdHui = isoDe(new Date());   // le cache peut dater d'hier
    return e;
  }
  /** Même usage que l'ancien google.script.run : fait l'opération et recharge tout. */
  function appel(nom, ...args) {
    occupe(true);
    return D.executer(nom, args).then(e => {
      etat = preparerEtat(e);
      derniereSynchro = Date.now();
      occupe(false);
      majEntete();
      if (e.refusees) toast('⚠️ Saisie non enregistrée : ' + e.refusees.join(' · '), true);
      return { ok: true, etat };
    }, err => {
      occupe(false);
      majEntete();
      if (err.code === 'interdit') { D.Auth.seDeconnecter(); etat = null; ouvrirConnexion(err.message); }
      else if (err.code === 'connexion') { ouvrirConnexion(err.message); }
      throw err;
    });
  }
  let appelsEnCours = 0;
  function occupe(oui) {
    appelsEnCours = Math.max(0, appelsEnCours + (oui ? 1 : -1));
    $('btnActualiser').classList.toggle('tourne', appelsEnCours > 0);
  }

  let minuteurToast = null;
  function toast(texte, erreur) {
    const t = $('toast');
    t.textContent = texte;
    t.className = erreur ? 'erreur' : '';
    t.hidden = false;
    t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
    clearTimeout(minuteurToast);
    minuteurToast = setTimeout(() => { t.hidden = true; }, erreur ? 6000 : 3500);
  }

  // ============================================================
  //  NAVIGATION
  // ============================================================
  const VUES = ['vueSaisie', 'vueMois', 'vueAnalyse', 'vueFactures', 'vuePaies', 'vueReglages'];
  const TITRES = { vueSaisie: 'Budget maison', vueMois: 'Le mois', vueAnalyse: 'Analyse', vueFactures: 'Factures', vuePaies: 'Paies', vueReglages: 'Réglages' };
  document.querySelectorAll('nav.bas button').forEach(b => { b.onclick = () => afficherVue(b.dataset.vue); });
  $('btnReglages').onclick = () => afficherVue(vueActive === 'vueReglages' ? 'vueSaisie' : 'vueReglages');
  $('btnActualiser').onclick = () => actualiser(true);

  function afficherVue(vue) {
    vueActive = vue;
    try { localStorage.setItem('bm.vue', vue); } catch (e) {}   // on revient sur le même onglet à la prochaine ouverture
    VUES.forEach(v => { $(v).hidden = v !== vue; });
    document.querySelectorAll('nav.bas button').forEach(b => b.classList.toggle('actif', b.dataset.vue === vue));
    rendre();
    window.scrollTo(0, 0);
  }

  function majEntete() {
    if (!etat) return;
    $('titreVue').textContent = TITRES[vueActive];
    $('sousTitre').textContent = vueActive === 'vueSaisie' ? `Bonjour ${etat.utilisateur} · ${nomMois(moisCourant()).toLowerCase()}` : etat.utilisateur;
    const n = D.attente();
    $('pastilleAttente').hidden = !n;
    $('pastilleAttente').textContent = `📴 ${n} en attente`;
  }

  function rendre() {
    if (!etat) return;
    try {
      majEntete();
      if (vueActive === 'vueSaisie') rendreSaisie();
      if (vueActive === 'vueMois') rendreMois();
      if (vueActive === 'vueAnalyse') rendreAnalyse();
      if (vueActive === 'vueFactures') rendreFactures();
      if (vueActive === 'vuePaies') rendrePaies();
      if (vueActive === 'vueReglages') rendreReglages();
      majPastilleFactures();
    } catch (e) {
      console.error(e);
      afficherErreur(`Affichage de « ${TITRES[vueActive]} » : ${e.message}`);
    }
  }

  /** Relit le Google Sheet (bouton ↻, retour dans l'appli, retour du réseau). */
  function actualiser(manuel) {
    if (!etat || appelsEnCours) return Promise.resolve();
    return appel('chargerEtat').then(() => {
      if (!$('fondFeuille').hidden) return;   // ne pas redessiner sous une fenêtre ouverte
      rendre();
      if (manuel) toast('✅ À jour');
    }, e => { if (manuel) toast(e.reseau ? '📴 Pas de réseau : données du téléphone affichées.' : e.message, true); });
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && etat && Date.now() - derniereSynchro > 60000) actualiser(false);
  });
  window.addEventListener('online', () => { if (etat && D.attente()) actualiser(false); });

  // Clavier ouvert → on cache la barre du bas (seulement si l'écran visible a vraiment rétréci :
  // dès que le clavier se ferme, la barre revient, même si le champ garde le curseur)
  let hauteurPleine = window.innerHeight;
  const champTexte = () => { const a = document.activeElement; return !!(a && a.matches && a.matches('input:not([type=checkbox]):not([type=file]):not([type=date]):not([type=month]):not([type=number])')); };
  function surClavier() {
    const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    if (!champTexte()) hauteurPleine = Math.max(h, window.innerHeight);
    document.body.classList.toggle('clavier', champTexte() && h < hauteurPleine - 150);
  }
  if (window.visualViewport) window.visualViewport.addEventListener('resize', surClavier);
  window.addEventListener('resize', surClavier);
  window.addEventListener('orientationchange', () => setTimeout(() => { hauteurPleine = window.innerHeight; surClavier(); }, 400));
  document.addEventListener('focusin', () => setTimeout(surClavier, 350));
  document.addEventListener('focusout', () => setTimeout(surClavier, 50));

  // ============================================================
  //  1. SAISIR
  // ============================================================
  $('basculeType').querySelectorAll('button').forEach(b => {
    b.onclick = () => { typeSaisie = b.dataset.type; categorieSaisie = ''; rendreSaisie(); };
  });

  /** Catégories triées par usage récent (les plus utilisées en premier). */
  function categoriesTriees(type) {
    const depuis = decalerMois(moisCourant(), -3) + '-01';
    const usage = {};
    etat.transactions.forEach(t => {
      if (t.type === type && t.date >= depuis && !estAuto(t)) usage[t.categorie] = (usage[t.categorie] || 0) + 1;
    });
    return categoriesActives(type).sort((a, b) => (usage[b.nom] || 0) - (usage[a.nom] || 0) || a.ordre - b.ordre);
  }

  /** Charges fixes (et échéances) du mois en cours qui ne sont pas encore tombées. */
  function chargesAVenir(type) {
    const mois = moisCourant();
    return etat.charges.filter(c => c.active && c.type === type && (!c.fin || c.fin >= mois) && (c.dernierMois || '') < mois);
  }
  const totalAVenir = type => arrondi2(chargesAVenir(type).reduce((s, c) => s + c.montant, 0));
  /** Solde prévu en fin de mois en cours : solde à ce jour + revenus et charges fixes encore à venir. */
  function soldeFinPrevu() { return arrondi2(soldeFin(moisCourant()) + totalAVenir('Revenu') - totalAVenir('Dépense')); }

  /** Bandeau du haut : ce qui est vraiment libre ce mois-ci (budgets − dépensé − charges fixes à venir). */
  function rendreBandeau() {
    const mois = moisCourant(), ops = operationsDuMois(mois);
    const depenses = total(ops, 'Dépense');
    const budget = arrondi2(categoriesActives('Dépense').reduce((s, c) => s + budgetDe(c.nom, mois), 0));
    const aVenir = totalAVenir('Dépense');
    const libre = arrondi2(budget - depenses - aVenir);
    const [a, m] = mois.split('-').map(Number);
    const avancement = Number(etat.aujourdHui.slice(8, 10)) / new Date(a, m, 0).getDate();
    const nom = nomMois(mois).toLowerCase().replace(/ \d+$/, '');
    const b = $('bandeauMois');
    b.classList.toggle('alerte', libre < 0);
    b.innerHTML = '';
    b.append(el('div', 'lib', libre >= 0 ? `Vraiment libre en ${nom}` : `Budgets de ${nom} dépassés de`),
             el('div', 'gros', euros(Math.abs(libre))));
    const barre = el('div', 'barre'), plein = el('div', 'plein'), venir = el('div', 'avenir'), repere = el('div', 'repere');
    plein.style.width = '0%'; venir.style.width = '0%';
    repere.style.left = (avancement * 100) + '%';
    barre.append(venir, plein, repere);
    const l1 = el('div', 'ligne'), l2 = el('div', 'ligne');
    l1.append(el('span', '', `Dépensé ${eurosRonds(depenses)}` + (aVenir ? ` · à venir ${eurosRonds(aVenir)}` : '')), el('span', '', `Budgets ${eurosRonds(budget)}`));
    const prevu = soldeFinPrevu();
    const n = chargesAVenir('Dépense').length;
    l2.append(el('span', '', n ? `${n} charge${n > 1 ? 's' : ''} fixe${n > 1 ? 's' : ''} à venir` : 'Charges fixes passées'),
              el('span', '', `Solde fin de mois prévu ${eurosRonds(prevu)}`));
    b.append(barre, l1, l2);
    b.onclick = () => ouvrirDetailLibre(budget, depenses, aVenir, libre, prevu);
    requestAnimationFrame(() => {
      const pc = x => Math.max(0, Math.min(100, budget > 0 ? x / budget * 100 : 0));
      plein.style.width = pc(depenses) + '%';
      venir.style.width = pc(depenses + aVenir) + '%';
    });
  }
  /** Touche le bandeau → le détail du calcul et la liste des charges à venir. */
  function ouvrirDetailLibre(budget, depenses, aVenir, libre, prevu) {
    ouvrirModale(m => {
      m.append(el('h2', '', `${nomMois(moisCourant())} : le calcul`));
      const t = el('div', 'bilan-global');
      [[`Total des budgets de dépense`, euros(budget)], [`− Déjà dépensé`, euros(depenses)], [`− Charges fixes à venir`, euros(aVenir)],
       [`= Vraiment libre`, euros(libre)]].forEach(([lib, val], i) => {
        const d = el('div', 'cat-haut'); d.append(el('span', i === 3 ? 'cat-nom' : '', lib), el('span', i === 3 ? 'cat-nom' : 'cat-chiffres', val)); t.append(d);
      });
      m.append(t);
      const liste = chargesAVenir('Dépense').concat(chargesAVenir('Revenu')).sort((a, b) => a.jour - b.jour);
      m.append(el('h3', '', 'Encore à venir ce mois-ci'));
      if (!liste.length) m.append(el('p', 'vide', 'Rien : toutes les charges fixes et les revenus prévus sont passés.'));
      liste.forEach(c => {
        const l = el('div', 'op'), mil = el('div', 'milieu');
        mil.append(el('div', 'desc', c.description), el('div', 'info', `le ${c.jour} · ${c.categorie}` + (c.fin ? ' · échéance' : '')));
        l.append(el('span', 'ico', icone(c.categorie)), mil, el('span', 'mt ' + (c.type === 'Revenu' ? 'rev' : 'dep'), (c.type === 'Revenu' ? '+' : '−') + euros(c.montant)));
        m.append(l);
      });
      m.append(el('p', 'sous-titre', `Solde fin de mois prévu : ${euros(prevu)} (solde à ce jour ${euros(soldeFin(moisCourant()))}, plus les revenus et moins les charges ci-dessus).`));
      m.lastChild.style.marginTop = '12px';
      const f = el('button', 'btn secondaire', 'Fermer'); f.onclick = () => fermerModale(); m.append(f);
    });
  }

  function rendreSaisie() {
    rendreBandeau();
    $('basculeType').querySelectorAll('button').forEach(b => b.classList.toggle('actif', b.dataset.type === typeSaisie));
    if (!$('saisieDate').value) $('saisieDate').value = etat.aujourdHui;
    rendreJours();
    $('zonePlusieurs').hidden = typeSaisie !== 'Dépense';
    if (typeSaisie !== 'Dépense') $('saisiePlusieurs').checked = false;
    rendreFois();

    // Puces de catégories (avec le reste du budget du mois pour les dépenses)
    const opsMois = operationsDuMois(moisCourant());
    const grille = $('saisieCategories');
    grille.innerHTML = '';
    categoriesTriees(typeSaisie).forEach(c => {
      const b = el('button', 'puce' + (c.nom === categorieSaisie ? ' choisie' : ''));
      b.type = 'button';
      b.append(el('span', 'ico', c.icone || '•'), document.createTextNode(c.nom));
      if (typeSaisie === 'Dépense') {
        const budget = budgetDe(c.nom, moisCourant());
        if (budget > 0) {
          const reste = arrondi2(budget - total(opsMois, 'Dépense', c.nom));
          b.append(el('span', 'reste' + (reste < 0 ? ' neg' : ''), reste < 0 ? 'dépassé ' + eurosRonds(-reste) : 'reste ' + eurosRonds(reste)));
        }
      }
      b.onclick = () => {
        categorieSaisie = c.nom;
        grille.querySelectorAll('.puce').forEach(x => x.classList.toggle('choisie', x === b));
        remplirSuggestions();
      };
      grille.appendChild(b);
    });
    if (!grille.children.length) grille.append(el('p', 'vide', 'Aucune catégorie : ajoute-en dans Réglages ⚙️'));
    remplirSuggestions();

    // Dernières saisies
    const zone = $('dernieres');
    zone.innerHTML = '';
    const dernieres = etat.transactions.slice().sort((a, b) => b.date.localeCompare(a.date) || (b.enAttente ? 1 : 0) - (a.enAttente ? 1 : 0)).slice(0, 8);
    if (!dernieres.length) zone.appendChild(el('p', 'vide', 'Aucune opération pour le moment.'));
    dernieres.forEach(t => zone.appendChild(ligneOperation(t)));
  }

  /** Suggestions de description (les plus fréquentes, pour la catégorie choisie si elle l'est). */
  function remplirSuggestions() {
    const compte = {};
    etat.transactions.forEach(t => {
      if (t.type === typeSaisie && (!categorieSaisie || t.categorie === categorieSaisie)) compte[t.description] = (compte[t.description] || 0) + 1;
    });
    const dl = $('suggestions');
    dl.innerHTML = '';
    Object.keys(compte).sort((a, b) => compte[b] - compte[a]).slice(0, 20).forEach(d => {
      const o = document.createElement('option'); o.value = d; dl.appendChild(o);
    });
  }

  // ---------- Date : Aujourd'hui / Hier / autre ----------
  function rendreJours() {
    const v = $('saisieDate').value, hier = new Date(); hier.setDate(hier.getDate() - 1);
    $('choixJour').querySelectorAll('button').forEach(b => {
      b.classList.toggle('choisie', (b.dataset.jour === '0' && v === etat.aujourdHui) || (b.dataset.jour === '-1' && v === isoDe(hier)));
    });
  }
  $('choixJour').querySelectorAll('button').forEach(b => {
    b.onclick = () => {
      const d = new Date(); d.setDate(d.getDate() + Number(b.dataset.jour));
      $('saisieDate').value = isoDe(d);
      rendreJours();
      if ($('saisiePlusieurs').checked) rendreFois();
    };
  });

  // ---------- Paiement en plusieurs fois ----------
  const FOIS_PROPOSES = [2, 3, 4, 5, 6, 10, 12];
  let nbFois = 4;

  function jourDeLaDate() { return Number(($('saisieDate').value || etat.aujourdHui).slice(8, 10)) || 1; }

  function rendreFois() {
    const actif = $('saisiePlusieurs').checked;
    $('choixFois').hidden = !actif;
    if (!actif) return;
    const zone = $('boutonsFois');
    zone.innerHTML = '';
    FOIS_PROPOSES.forEach(n => {
      const b = el('button', n === nbFois ? 'choisie' : '', n + '×');
      b.type = 'button';
      b.onclick = () => { nbFois = n; rendreFois(); };
      zone.append(b);
    });
    const totalSaisi = lireMontant($('saisieMontant').value);
    const fin = decalerMois(moisCourant(), nbFois - 1);
    $('texteFois').textContent = totalSaisi > 0
      ? `Soit ${nbFois} × ${euros(arrondi2(totalSaisi / nbFois))} — de ${nomMois(moisCourant()).toLowerCase()} à ${nomMois(fin).toLowerCase()}, le ${jourDeLaDate()} de chaque mois.`
      : `Tape le montant TOTAL de l'achat : il sera divisé en ${nbFois} échéances, de ${nomMois(moisCourant()).toLowerCase()} à ${nomMois(fin).toLowerCase()}.`;
  }
  $('saisiePlusieurs').onchange = rendreFois;
  $('saisieMontant').addEventListener('input', () => { if ($('saisiePlusieurs').checked) rendreFois(); });
  $('saisieDate').addEventListener('change', () => { rendreJours(); if ($('saisiePlusieurs').checked) rendreFois(); });
  // « OK » du clavier → on ferme le clavier
  ['saisieMontant', 'saisieDescription'].forEach(id => $(id).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } }));

  // Une description déjà connue → sa catégorie habituelle est choisie automatiquement
  $('saisieDescription').addEventListener('change', () => {
    if (categorieSaisie) return;
    const d = $('saisieDescription').value.trim().toLowerCase();
    const compte = {};
    etat.transactions.forEach(t => {
      if (t.type === typeSaisie && t.description.toLowerCase() === d) compte[t.categorie] = (compte[t.categorie] || 0) + 1;
    });
    const meilleure = Object.keys(compte).sort((a, b) => compte[b] - compte[a])[0];
    if (meilleure && categorie(meilleure) && categorie(meilleure).active) { categorieSaisie = meilleure; rendreSaisie(); }
  });

  function viderSaisie() {
    $('saisieMontant').value = '';
    $('saisieDescription').value = '';
    $('saisiePlusieurs').checked = false;
    $('saisieDate').value = etat.aujourdHui;
    categorieSaisie = '';
  }

  $('btnEnregistrer').onclick = async () => {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    const montant = lireMontant($('saisieMontant').value);
    if (!(montant > 0)) { toast('Indique un montant 🙂', true); $('saisieMontant').focus(); return; }
    if (!categorieSaisie) { toast('Choisis une catégorie 🙂', true); return; }
    const cat = categorieSaisie, type = typeSaisie, date = $('saisieDate').value || etat.aujourdHui;
    const description = $('saisieDescription').value.trim();
    const b = $('btnEnregistrer');

    // Paiement en plusieurs fois → une « charge fixe » avec date de fin (réseau obligatoire)
    if (type === 'Dépense' && $('saisiePlusieurs').checked) {
      const parEcheance = arrondi2(montant / nbFois);
      const fin = decalerMois(moisCourant(), nbFois - 1);
      const libelle = (description || cat) + ` (${nbFois}x)`;
      b.disabled = true; b.textContent = 'Enregistrement…';
      try {
        await appel('sauverCharge', { description: libelle, type: 'Dépense', categorie: cat, montant: parEcheance,
                                      jour: jourDeLaDate(), active: true, ceMois: true, fin });
        toast(`✅ ${libelle} : ${nbFois} × ${euros(parEcheance)}, jusqu'à ${nomMois(fin).toLowerCase()}`);
        viderSaisie(); rendre();
      } catch (e) {
        toast(e.reseau ? '📴 Pas de réseau : le paiement en plusieurs fois demande une connexion.' : e.message, true);
      } finally {
        b.disabled = false; b.textContent = 'Enregistrer';
      }
      return;
    }

    // Opération simple : enregistrée tout de suite sur le téléphone, puis envoyée au Google Sheet
    const t = D.mettreEnAttente({ type, categorie: cat, montant: arrondi2(montant), description, date });
    etat.transactions.push({ id: t.id, date, type, categorie: cat, description: description || cat, montant: arrondi2(montant),
                             saisiPar: etat.utilisateur, origine: 'Saisie', enAttente: true });
    D.ecrireCache(etat);
    let message = `✅ ${euros(montant)} · ${cat}`;
    if (type === 'Dépense') {
      const mois = moisDe(date), budget = budgetDe(cat, mois);
      if (budget > 0) {
        const reste = arrondi2(budget - total(operationsDuMois(mois), 'Dépense', cat));
        message += reste >= 0 ? ` — reste ${euros(reste)}` : ` — ⚠️ dépassé de ${euros(-reste)}`;
      }
    }
    toast(message);
    viderSaisie();
    rendre();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    try {
      await appel('chargerEtat');
      if ($('fondFeuille').hidden) rendre();
    } catch (e) {
      if (e.reseau) toast('📴 Pas de réseau : la saisie est gardée sur le téléphone et partira toute seule.');
      else if (e.code !== 'connexion' && e.code !== 'interdit') toast('⚠️ Gardée sur le téléphone, envoi plus tard : ' + e.message, true);
      majEntete();
    }
  };

  /** Une ligne d'opération (touche → modification). */
  function ligneOperation(t, sansDate) {
    const l = el('div', 'op cliquable' + (t.enAttente ? ' attente' : ''));
    const milieu = el('div', 'milieu');
    milieu.append(el('div', 'desc', t.description));
    const infos = [sansDate ? null : dateCourte(t.date), t.categorie,
                   t.enAttente ? '📴 en attente d’envoi'
                   : t.origine === 'Charge fixe' ? '🔁 auto' : t.origine === 'Échéance' ? '💳 échéance'
                   : t.origine === 'Facture' ? '🧾 facture' + (t.saisiPar ? ' · ' + t.saisiPar : '')
                   : (t.saisiPar ? 'par ' + t.saisiPar : null)].filter(Boolean);
    milieu.append(el('div', 'info', infos.join(' · ')));
    l.append(el('span', 'ico', icone(t.categorie)), milieu,
             el('span', 'mt ' + (t.type === 'Revenu' ? 'rev' : 'dep'), (t.type === 'Revenu' ? '+' : '−') + euros(t.montant)));
    l.onclick = e => {
      e.stopPropagation();
      if (t.enAttente) { toast('📴 Cette saisie partira au retour du réseau ; tu pourras la modifier ensuite.'); return; }
      ouvrirModifOperation(t);
    };
    return l;
  }

  // ============================================================
  //  2. LE MOIS
  // ============================================================
  $('moisPrec').onclick = () => { moisAffiche = decalerMois(moisAffiche, -1); catOuverte = ''; rendreMois(); };
  $('moisSuiv').onclick = () => { moisAffiche = decalerMois(moisAffiche, 1); catOuverte = ''; rendreMois(); };

  function rendreMois() {
    if (!moisAffiche) moisAffiche = moisCourant();
    const mois = moisAffiche;
    $('moisTitre').textContent = nomMois(mois);
    const premier = etat.transactions.reduce((m, t) => t.date < m ? t.date : m, etat.dateSoldeInitial);
    $('moisPrec').disabled = mois <= moisDe(premier);
    $('moisSuiv').disabled = mois >= moisCourant();

    const ops = operationsDuMois(mois);
    const depenses = total(ops, 'Dépense'), revenus = total(ops, 'Revenu');
    const budgetDep = arrondi2(categoriesPourMois(mois, 'Dépense').reduce((s, c) => s + budgetDe(c, mois), 0));
    const prevuRev = arrondi2(categoriesPourMois(mois, 'Revenu').reduce((s, c) => s + budgetDe(c, mois), 0));
    const sD = soldeDebut(mois), sF = soldeFin(mois);
    const resteBudget = arrondi2(budgetDep - depenses);

    const r = $('moisResume');
    r.innerHTML = '';
    r.append(
      tuile('Dépenses', euros(depenses), `budget ${euros(budgetDep)}`, depenses > budgetDep ? 'neg' : ''),
      tuile('Revenus', euros(revenus), `prévu ${euros(prevuRev)}`, 'pos'),
      mois === moisCourant()
        ? tuile('Vraiment libre', euros(arrondi2(resteBudget - totalAVenir('Dépense'))), `après ${euros(totalAVenir('Dépense'))} de charges à venir`, resteBudget - totalAVenir('Dépense') < 0 ? 'neg' : 'pos')
        : tuile('Reste à dépenser', euros(resteBudget), 'sur l’ensemble des budgets', resteBudget < 0 ? 'neg' : 'pos'),
      mois === moisCourant()
        ? tuile('Solde fin de mois prévu', euros(soldeFinPrevu()), `à ce jour : ${euros(sF)}`, soldeFinPrevu() < 0 ? 'neg' : '')
        : tuile('Solde fin de mois', euros(sF), `début : ${euros(sD)}`, sF < 0 ? 'neg' : '')
    );

    let avancement = null;
    if (mois === moisCourant()) {
      const [a, m] = mois.split('-').map(Number);
      avancement = Number(etat.aujourdHui.slice(8, 10)) / new Date(a, m, 0).getDate();
      $('moisLegende').textContent = `Le petit trait indique où on en est du mois (${Math.round(avancement * 100)} %). Touche une catégorie pour le détail.`;
    } else {
      $('moisLegende').textContent = 'Touche une catégorie pour voir le détail.';
    }

    remplirCategories($('moisDepenses'), mois, 'Dépense', ops, avancement);
    remplirCategories($('moisRevenus'), mois, 'Revenu', ops, null);

    // Opérations regroupées par jour
    const zone = $('moisOperations');
    zone.innerHTML = '';
    const triees = ops.slice().sort((a, b) => b.date.localeCompare(a.date));
    if (!triees.length) zone.appendChild(el('p', 'vide', 'Aucune opération ce mois-ci.'));
    let jour = '';
    triees.forEach(t => {
      if (t.date !== jour) { jour = t.date; zone.append(el('div', 'jour-titre', jourLong(jour))); }
      zone.appendChild(ligneOperation(t, true));
    });
  }

  function tuile(lib, val, det, classe) {
    const t = el('div', 'tuile');
    t.append(el('div', 'lib', lib), el('div', 'val ' + (classe || ''), val), el('div', 'det', det));
    return t;
  }

  /** Catégories à afficher pour un mois : actives + celles qui ont des opérations ce mois-là. */
  function categoriesPourMois(mois, type) {
    const noms = new Set(categoriesActives(type).map(c => c.nom));
    operationsDuMois(mois).forEach(t => { if (t.type === type) noms.add(t.categorie); });
    return Array.from(noms);
  }

  function remplirCategories(zone, mois, type, ops, avancement) {
    zone.innerHTML = '';
    const lignes = categoriesPourMois(mois, type).map(nom => ({
      nom, budget: budgetDe(nom, mois), reel: total(ops, type, nom)
    })).filter(x => x.budget > 0 || x.reel > 0);

    lignes.sort((a, b) => (b.reel / (b.budget || 0.01)) - (a.reel / (a.budget || 0.01)));   // les plus « en danger » d'abord
    if (!lignes.length) zone.appendChild(el('p', 'vide', 'Rien pour ce mois.'));

    lignes.forEach(x => {
      const l = el('div', 'cat-ligne');
      const haut = el('div', 'cat-haut');
      haut.append(el('span', 'cat-nom', `${icone(x.nom)} ${x.nom}`),
                  el('span', 'cat-chiffres', `${euros(x.reel)} / ${euros(x.budget)}`));
      const ratio = x.budget > 0 ? x.reel / x.budget : (x.reel > 0 ? 2 : 0);
      const jauge = el('div', 'jauge');
      const barre = el('div');
      barre.style.width = Math.min(100, ratio * 100) + '%';
      let etatTexte, classe;
      const opsCat = ops.filter(t => t.type === type && t.categorie === x.nom);
      const queDesFixes = opsCat.length > 0 && opsCat.every(estAuto);
      if (type === 'Dépense') {
        if (ratio > 1.0001) { classe = 'depasse'; etatTexte = `Dépassé de ${euros(x.reel - x.budget)}`; barre.style.background = 'var(--rouge)'; }
        else if (queDesFixes) {
          classe = 'ok'; barre.style.background = 'var(--vert)';
          etatTexte = x.budget - x.reel < 0.01 ? '✔ Charges fixes passées' : `✔ Charges fixes passées · reste ${euros(x.budget - x.reel)}`;
        }
        else if (ratio >= SEUIL_ATTENTION || (avancement !== null && ratio > avancement + 0.15)) {
          classe = 'attention'; etatTexte = `Reste ${euros(x.budget - x.reel)}`; barre.style.background = 'var(--orange)';
        } else { classe = 'ok'; etatTexte = `Reste ${euros(x.budget - x.reel)}`; barre.style.background = 'var(--vert)'; }
      } else {
        classe = x.reel >= x.budget ? 'ok' : 'attention';
        etatTexte = x.reel >= x.budget ? 'Reçu ✔' : `En attente : ${euros(x.budget - x.reel)}`;
        barre.style.background = 'var(--vert)';
      }
      jauge.append(barre);
      if (avancement !== null) {
        const repere = el('div', 'repere');
        repere.style.left = (avancement * 100) + '%';
        jauge.append(repere);
      }
      l.append(haut, jauge, el('div', 'cat-etat ' + classe, etatTexte));

      if (catOuverte === type + ':' + x.nom) {
        const det = el('div', 'cat-detail');
        opsCat.sort((a, b) => b.date.localeCompare(a.date)).forEach(t => det.append(ligneOperation(t)));
        if (!det.children.length) det.append(el('p', 'vide', 'Aucune opération.'));
        l.append(det);
      }
      l.onclick = () => { catOuverte = catOuverte === type + ':' + x.nom ? '' : type + ':' + x.nom; rendreMois(); };
      zone.appendChild(l);
    });
  }

  // ============================================================
  //  3. CONSEILS D'AJUSTEMENT
  // ============================================================
  /** Derniers mois complets disponibles (depuis le début du suivi). */
  function moisComplets() {
    const liste = [];
    let m = decalerMois(moisCourant(), -1);
    // Garde-fou : jamais plus de 36 mois parcourus
    for (let i = 0; i < 36 && liste.length < NB_MOIS_CONSEILS && m >= moisDebut(); i++) {
      if (operationsDuMois(m).length) liste.push(m);
      m = decalerMois(m, -1);
    }
    return liste;
  }

  function arrondiConseil(x) { return Math.ceil(x / 5) * 5; }

  function rendreConseils() {
    const zone = $('conseilsContenu');
    zone.innerHTML = '';
    const mois = moisComplets();

    // --- Alerte immédiate : budget plus petit que les charges fixes de la catégorie ---
    const alertesFixes = categoriesActives('Dépense').map(c => ({
      nom: c.nom, budget: budgetDe(c.nom, moisCourant()), fixes: totalCharges(c.nom)
    })).filter(x => x.fixes > x.budget + 0.01);

    if (alertesFixes.length) {
      const carte = el('div', 'carte');
      carte.append(el('h2', '', '⚠️ Budgets plus petits que les charges fixes'));
      carte.append(el('p', 'sous-titre', 'Ces catégories dépasseront forcément chaque mois.'));
      alertesFixes.forEach(x => carte.append(carteConseil('info', x.nom,
        `Budget ${euros(x.budget)}, mais les charges fixes font déjà ${euros(x.fixes)}.`, x.fixes)));
      zone.append(carte);
    }

    // --- Pas encore d'historique : on montre le mois en cours ---
    if (!mois.length) {
      const carte = el('div', 'carte');
      carte.append(el('h2', '', '💡 Conseils d\'ajustement'));
      carte.append(el('p', '', `Les conseils arriveront après le premier mois complet (début ${nomMois(decalerMois(moisCourant(), 1))}). ` +
        `Ils compareront vos budgets à ce que vous dépensez vraiment sur les ${NB_MOIS_CONSEILS} derniers mois.`));
      const ops = operationsDuMois(moisCourant());
      const depasses = categoriesActives('Dépense').map(c => ({ nom: c.nom, budget: budgetDe(c.nom, moisCourant()), reel: total(ops, 'Dépense', c.nom) }))
        .filter(x => x.reel > x.budget);
      carte.append(el('h3', '', 'Déjà dépassés ce mois-ci'));
      if (!depasses.length) carte.append(el('p', 'vide', 'Aucun pour l\'instant 👍'));
      depasses.forEach(x => carte.append(carteConseil('haut', x.nom, `${euros(x.reel)} dépensés pour un budget de ${euros(x.budget)}.`)));
      zone.append(carte);
      return;
    }

    // --- Analyse sur les mois complets ---
    const noms = new Set(categoriesActives('Dépense').map(c => c.nom));
    mois.forEach(m => operationsDuMois(m).forEach(t => { if (t.type === 'Dépense') noms.add(t.categorie); }));

    const resultats = Array.from(noms).map(nom => {
      const reels = mois.map(m => total(operationsDuMois(m), 'Dépense', nom));
      const moyenne = arrondi2(reels.reduce((s, x) => s + x, 0) / mois.length);
      const budget = budgetDe(nom, moisCourant());
      const nbDepasse = mois.filter((m, i) => reels[i] > budgetDe(nom, m) + 0.01).length;
      const fixes = totalCharges(nom, true);   // charges permanentes seulement (pas les paiements en plusieurs fois)
      let suggestion = Math.abs(moyenne - fixes) < 1 && fixes > 0 ? fixes : arrondiConseil(moyenne);
      suggestion = arrondi2(Math.max(suggestion, fixes));
      const ecart = moyenne - budget;
      let sens = 'ok';
      if (ecart > Math.max(5, budget * 0.05)) sens = 'haut';
      else if (-ecart > Math.max(15, budget * 0.15) && suggestion < budget) sens = 'bas';
      return { nom, moyenne, budget, nbDepasse, suggestion, sens, reels };
    });

    // Bilan global
    const revenusMoy = arrondi2(mois.reduce((s, m) => s + total(operationsDuMois(m), 'Revenu'), 0) / mois.length);
    const totalBudgets = arrondi2(categoriesActives('Dépense').reduce((s, c) => s + budgetDe(c.nom, moisCourant()), 0));
    const depMoy = arrondi2(resultats.reduce((s, r) => s + r.moyenne, 0));
    const bilan = el('div', 'carte');
    bilan.append(el('h2', '', '⚖️ Bilan'));
    bilan.append(el('p', 'sous-titre', 'Moyenne sur : ' + mois.slice().reverse().map(m => nomMois(m)).join(', ')));
    const marge = arrondi2(revenusMoy - totalBudgets);
    const p = el('div', 'bilan-global');
    p.innerHTML = '';
    [
      `Revenus moyens : <b>${euros(revenusMoy)}</b>`,
      `Dépenses moyennes : <b>${euros(depMoy)}</b>`,
      `Total des budgets : <b>${euros(totalBudgets)}</b>`,
      marge >= 0
        ? `<span class="ok">✔ Vos budgets laissent une marge de <b>${euros(marge)}</b> par mois.</span>`
        : `<span class="depasse">✖ Vos budgets dépassent vos revenus moyens de <b>${euros(-marge)}</b> par mois.</span>`
    ].forEach(h => { const d = el('div'); d.innerHTML = h; p.append(d); });
    bilan.append(p);
    zone.append(bilan);

    const groupes = [
      ['haut', '🔴 Budgets à augmenter', 'Vous dépensez régulièrement plus que prévu.'],
      ['bas', '🟢 Budgets que vous pouvez réduire', 'Vous dépensez nettement moins que prévu : cet argent peut aller ailleurs.'],
      ['ok', '✅ Budgets bien calibrés', '']
    ];
    groupes.forEach(([sens, titre, aide]) => {
      const dejaSignalees = new Set(alertesFixes.map(x => x.nom));   // évite les doublons avec l'alerte du haut
      const liste = resultats.filter(r => r.sens === sens && !(sens === 'haut' && dejaSignalees.has(r.nom))).sort((a, b) => Math.abs(b.moyenne - b.budget) - Math.abs(a.moyenne - a.budget));
      if (!liste.length) return;
      const carte = el('div', 'carte');
      carte.append(el('h2', '', titre));
      if (aide) carte.append(el('p', 'sous-titre', aide));
      liste.forEach(r => {
        if (r.moyenne === 0) {
          carte.append(carteConseil(sens, r.nom,
            `Aucune dépense sur la période pour un budget de ${euros(r.budget)}. À réduire, sauf si c'est une réserve volontaire.`, null));
          return;
        }
        const detail = `Moyenne ${euros(r.moyenne)} pour un budget de ${euros(r.budget)}` +
                       (r.nbDepasse ? ` · dépassé ${r.nbDepasse} mois sur ${mois.length}` : '') + '.';
        carte.append(carteConseil(sens === 'ok' ? 'ok' : sens, r.nom, detail, sens === 'ok' ? null : r.suggestion));
      });
      zone.append(carte);
    });
  }

  /** Bloc de conseil avec bouton « Passer à X € » si une suggestion est fournie. */
  function carteConseil(sens, nom, texte, suggestion) {
    const b = el('div', 'conseil ' + (sens === 'ok' ? '' : sens));
    if (sens === 'ok') {  }
    const titre = el('div', 'titre');
    titre.append(el('span', '', `${icone(nom)} ${nom}`));
    if (suggestion !== null && suggestion !== undefined) {
      const bouton = el('button', 'btn-petit' + (sens === 'bas' ? ' vert' : ''), `Passer à ${euros(suggestion)}`);
      bouton.onclick = async () => {
        bouton.disabled = true;
        try {
          await appel('sauverBudget', nom, suggestion);
          toast(`✅ Budget ${nom} : ${euros(suggestion)}`);
          rendre();
        } catch (e) { toast(e.message, true); bouton.disabled = false; }
      };
      titre.append(bouton);
    }
    b.append(titre, el('div', 'texte', texte));
    return b;
  }

  // ============================================================
  //  4. ÉVOLUTION (graphiques)
  // ============================================================
  function moisGraphes() {
    const liste = [];
    let m = moisCourant();
    for (let i = 0; i < NB_MOIS_GRAPHES && m >= moisDebut(); i++) { liste.unshift(m); m = decalerMois(m, -1); }
    return liste;
  }

  /**
   * Petit graphique SVG fait maison (aucune bibliothèque externe).
   * series : [{ nom, couleur, valeurs:[…], forme:'barre'|'ligne', couleurs?:[…], pointille?:bool }]
   */
  function dessinerGraphe(conteneur, etiquettes, series) {
    const L = 360, H = 210, g = 52, d = 8, h = 10, b = 26;          // largeur, hauteur, marges
    const toutes = series.flatMap(s => s.valeurs).filter(v => isFinite(v));
    let min = Math.min(0, ...toutes), max = Math.max(0, ...toutes);
    if (max === min) max = min + 1;
    const marge = (max - min) * 0.08; max += marge; if (min < 0) min -= marge;
    const y = v => h + (H - h - b) * (1 - (v - min) / (max - min));
    const n = Math.max(1, etiquettes.length);
    const pas = (L - g - d) / n;
    const xc = i => g + pas * i + pas / 2;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${L} ${H}`);
    const ajout = (tag, attrs, texte) => {
      const e = document.createElementNS(ns, tag);
      Object.keys(attrs).forEach(k => e.setAttribute(k, attrs[k]));
      if (texte !== undefined) e.textContent = texte;
      svg.appendChild(e);
      return e;
    };

    // Grille + graduations
    for (let k = 0; k <= 4; k++) {
      const v = min + (max - min) * k / 4, yy = y(v);
      ajout('line', { x1: g, x2: L - d, y1: yy, y2: yy, stroke: coul('--ligne') });
      ajout('text', { x: g - 6, y: yy + 3, 'text-anchor': 'end' }, eurosRonds(v));
    }
    if (min < 0) ajout('line', { x1: g, x2: L - d, y1: y(0), y2: y(0), stroke: coul('--gris') });
    etiquettes.forEach((t, i) => ajout('text', { x: xc(i), y: H - 8, 'text-anchor': 'middle' }, t));

    // Barres (groupées)
    const barres = series.filter(s => s.forme === 'barre');
    const lb = Math.min(28, (pas * 0.7) / Math.max(1, barres.length));
    barres.forEach((s, j) => {
      s.valeurs.forEach((v, i) => {
        const x = xc(i) - (lb * barres.length) / 2 + j * lb;
        const y1 = y(Math.max(0, v)), y2 = y(Math.min(0, v));
        const r = ajout('rect', { x, y: y1, width: Math.max(1, lb - 2), height: Math.max(0.5, y2 - y1), rx: 3,
                                  fill: s.couleurs ? s.couleurs[i] : s.couleur });
        const t = document.createElementNS(ns, 'title'); t.textContent = `${s.nom} ${etiquettes[i]} : ${euros(v)}`; r.appendChild(t);
      });
    });

    // Lignes
    series.filter(s => s.forme === 'ligne').forEach(s => {
      const pts = s.valeurs.map((v, i) => `${xc(i)},${y(v)}`).join(' ');
      ajout('polyline', { points: pts, fill: 'none', stroke: s.couleur, 'stroke-width': 2.5,
                          'stroke-dasharray': s.pointille ? '6 4' : 'none' });
      if (!s.pointille) s.valeurs.forEach((v, i) => {
        const c = ajout('circle', { cx: xc(i), cy: y(v), r: 3.5, fill: s.couleur });
        const t = document.createElementNS(ns, 'title'); t.textContent = `${s.nom} ${etiquettes[i]} : ${euros(v)}`; c.appendChild(t);
      });
    });

    const leg = el('div', 'legende');
    series.forEach(s => { const sp = el('span'); const i = el('i'); i.style.background = s.couleur; sp.append(i, document.createTextNode(s.nom)); leg.append(sp); });
    conteneur.innerHTML = '';
    conteneur.append(svg, leg);
  }

  function rendreEvolution() {
    const sel = $('evoCategorie');
    const choix = sel.value;
    sel.innerHTML = '';
    categoriesActives('Dépense').forEach(c => { const o = el('option', '', `${c.icone} ${c.nom}`); o.value = c.nom; sel.append(o); });
    if (choix) sel.value = choix;
    sel.onchange = rendreEvolution;

    const mois = moisGraphes();
    $('evoInfo').textContent = mois.length < 2 ? 'Les graphiques deviendront intéressants au fil des mois 🙂' : '';
    const etiquettes = mois.map(m => nomMois(m, true));

    dessinerGraphe($('graphMois'), etiquettes, [
      { nom: 'Revenus', couleur: coul('--vert'), forme: 'barre', valeurs: mois.map(m => total(operationsDuMois(m), 'Revenu')) },
      { nom: 'Dépenses', couleur: coul('--rouge'), forme: 'barre', valeurs: mois.map(m => total(operationsDuMois(m), 'Dépense')) }
    ]);

    dessinerGraphe($('graphSolde'), etiquettes, [
      { nom: 'Solde fin de mois', couleur: coul('--bleu'), forme: 'ligne', valeurs: mois.map(soldeFin) }
    ]);

    const cat = sel.value;
    const reels = mois.map(m => total(operationsDuMois(m), 'Dépense', cat));
    const budgets = mois.map(m => budgetDe(cat, m));
    dessinerGraphe($('graphCategorie'), etiquettes, [
      { nom: 'Dépensé', couleur: coul('--marque'), forme: 'barre', valeurs: reels,
        couleurs: reels.map((v, i) => v > budgets[i] ? coul('--rouge') : coul('--marque')) },
      { nom: 'Budget', couleur: coul('--texte'), forme: 'ligne', pointille: true, valeurs: budgets }
    ]);
  }

  // ============================================================
  //  FACTURES
  // ============================================================
  let filtreFactures = 'apayer';
  const MODES = ['', 'prélèvement', 'carte', 'virement', 'chèque', 'espèces'];

  function joursAvant(dateISO) {
    const [a, m, j] = dateISO.split('-').map(Number);
    const [a0, m0, j0] = etat.aujourdHui.split('-').map(Number);
    return Math.round((new Date(a, m - 1, j) - new Date(a0, m0 - 1, j0)) / 86400000);
  }
  const factures = () => etat.factures || [];
  const estAPayer = f => f.statut === 'À payer';

  /** Badge d'état : retard / bientôt / payée / prélèvement. */
  function badgeFacture(f) {
    if (f.statut === 'Payée') return ['vert', 'Payée' + (f.payeeLe ? ' le ' + dateCourte(f.payeeLe) : '')];
    if (f.statut === 'Prélèvement') return ['bleu', 'Prélèvement' + (f.echeance ? ' le ' + dateCourte(f.echeance) : '')];
    if (!f.echeance) return ['gris', 'À payer · sans échéance'];
    const j = joursAvant(f.echeance);
    if (j < 0) return ['rouge', `En retard de ${-j} j`];
    if (j === 0) return ['orange', 'À payer aujourd\'hui'];
    if (j <= 7) return ['orange', `À payer dans ${j} j`];
    return ['gris', 'À payer avant le ' + dateCourte(f.echeance)];
  }

  function majPastilleFactures() {
    const n = factures().filter(f => estAPayer(f) && f.echeance && joursAvant(f.echeance) <= 3).length;
    $('pastilleFactures').hidden = !n;
    $('pastilleFactures').textContent = n;
  }

  function rendreFactures() {
    const liste = factures();
    const aPayer = liste.filter(estAPayer);
    const retard = aPayer.filter(f => f.echeance && joursAvant(f.echeance) < 0);
    const somme = l => l.reduce((s, f) => s + (f.montant || 0), 0);
    const r = $('factResume');
    r.innerHTML = '';
    r.append(tuile('À payer', euros(somme(aPayer)), `${aPayer.length} facture${aPayer.length > 1 ? 's' : ''}`, aPayer.length ? '' : 'pos'),
             tuile('En retard', euros(somme(retard)), `${retard.length} facture${retard.length > 1 ? 's' : ''}`, retard.length ? 'neg' : 'pos'));

    $('factInfo').textContent = etat.moteurFactures
      ? 'Les mails sont vérifiés automatiquement chaque dimanche matin. Bouton « Vérifier mes mails » pour le faire tout de suite.'
      : '⚠️ Envoi des factures pas encore configuré (adresse du serveur dans config.js).';

    const filtres = [
      ['apayer', `À payer (${aPayer.length})`],
      ['verifier', `À vérifier (${liste.filter(f => f.aVerifier).length})`],
      ['payees', 'Payées'],
      ['toutes', 'Toutes']
    ];
    const zf = $('factFiltres');
    zf.innerHTML = '';
    filtres.forEach(([cle, lib]) => {
      const b = el('button', cle === filtreFactures ? 'actif' : '', lib);
      b.onclick = () => { filtreFactures = cle; rendreFactures(); };
      zf.append(b);
    });

    let vue = liste.filter(f =>
      filtreFactures === 'apayer' ? estAPayer(f) :
      filtreFactures === 'verifier' ? !!f.aVerifier :
      filtreFactures === 'payees' ? !estAPayer(f) : true);
    // À payer : par échéance (retards d'abord). Sinon : les plus récentes d'abord.
    vue.sort((a, b) => filtreFactures === 'apayer'
      ? (a.echeance || '9999').localeCompare(b.echeance || '9999')
      : (b.date || b.ajouteeLe).localeCompare(a.date || a.ajouteeLe));

    const zl = $('factListe');
    zl.innerHTML = '';
    if (!vue.length) zl.append(el('p', 'vide', filtreFactures === 'apayer' ? 'Aucune facture à payer 🎉' : 'Aucune facture.'));
    vue.forEach(f => {
      const l = el('div', 'op cliquable');
      const milieu = el('div', 'milieu');
      milieu.append(el('div', 'desc', (f.aVerifier ? '⚠️ ' : '') + f.fournisseur));
      milieu.append(el('div', 'info', [f.numero ? 'n° ' + f.numero : null, f.date ? dateCourte(f.date) : null,
                                       f.categorie || 'sans catégorie'].filter(Boolean).join(' · ')));
      const [couleur, texte] = badgeFacture(f);
      milieu.append(el('span', 'badge ' + couleur, texte));
      const droite = el('div', 'droite');
      droite.append(el('div', 'mt dep', f.montant === null ? '? €' : euros(f.montant)));
      l.append(el('span', 'ico', f.categorie ? icone(f.categorie) : '🧾'), milieu, droite);
      l.onclick = () => ouvrirFacture(f);
      zl.append(l);
    });
  }

  /** Une charge fixe correspond-elle à ce fournisseur ? (évite de compter deux fois EDF, Free…) */
  function chargeFixeCorrespondante(f) {
    const n = t => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
    const nf = n(f.fournisseur);
    if (nf.length < 3) return null;
    return etat.charges.find(c => c.active && (!c.fin || c.fin >= moisCourant()) &&
      n(c.description).length >= 3 && (n(c.description).includes(nf) || nf.includes(n(c.description)))) || null;
  }

  function ouvrirFacture(f) {
    ouvrirModale(m => {
      m.append(el('h2', '', f.fournisseur));
      m.append(el('p', 'sous-titre', `Ajoutée le ${f.ajouteeLe ? dateCourte(f.ajouteeLe) : '?'} · ${f.source}${f.par ? ' · ' + f.par : ''}`));
      if (f.aVerifier) m.append(el('div', 'alerte-verif', '⚠️ À vérifier : ' + f.aVerifier + '. Corrige si besoin puis Enregistre.'));
      if (f.lien) {
        const a = el('a', 'btn secondaire', '📄 Ouvrir la facture');
        a.href = f.lien; a.target = '_blank'; a.style.textAlign = 'center'; a.style.textDecoration = 'none';
        m.append(a);
      }

      const fournisseur = input('text', f.fournisseur, { maxLength: 60 });
      const numero = input('text', f.numero, { maxLength: 40 });
      const date = input('date', f.date);
      const echeance = input('date', f.echeance);
      const montant = input('text', f.montant === null ? '' : String(f.montant).replace('.', ','), { inputMode: 'decimal' });
      const cat = el('select', 'champ');
      const vide = el('option', '', '— choisir —'); vide.value = ''; cat.append(vide);
      categoriesActives('Dépense').forEach(c => { const o = el('option', '', `${c.icone} ${c.nom}`); o.value = c.nom; cat.append(o); });
      cat.value = f.categorie;
      const mode = el('select', 'champ');
      MODES.forEach(x => { const o = el('option', '', x || '—'); o.value = x; mode.append(o); });
      mode.value = f.mode;

      m.append(champ('Fournisseur', fournisseur));
      const l1 = el('div', 'ligne-champs'); l1.append(champ('N° facture', numero), champ('Montant TTC (€)', montant)); m.append(l1);
      const l2 = el('div', 'ligne-champs'); l2.append(champ('Date facture', date), champ('Échéance', echeance)); m.append(l2);
      m.append(champ('Catégorie (retenue pour ce fournisseur)', cat), champ('Mode de paiement', mode));

      const valeurs = () => ({ id: f.id, fournisseur: fournisseur.value, numero: numero.value, date: date.value,
        echeance: echeance.value, montant: montant.value, categorie: cat.value, mode: mode.value,
        statut: mode.value === 'prélèvement' && f.statut !== 'Payée' ? 'Prélèvement' : (f.statut === 'Prélèvement' ? 'À payer' : f.statut) });

      const enreg = el('button', 'btn', 'Enregistrer');
      enreg.onclick = async () => {
        enreg.disabled = true;
        try { await appel('modifierFacture', valeurs()); toast('✅ Facture mise à jour'); fermerModale(); rendre(); }
        catch (e) { toast(e.message, true); enreg.disabled = false; }
      };
      m.append(enreg);

      // ---- Paiement ----
      if (f.statut !== 'Payée') {
        m.append(el('h3', '', '💶 Paiement'));
        const datePaie = input('date', etat.aujourdHui);
        m.append(champ('Payée le', datePaie));
        const cf = chargeFixeCorrespondante(f);
        const parDefaut = !(f.statut === 'Prélèvement' || f.mode === 'prélèvement' || cf || !(f.montant > 0));
        const caseDep = el('label', 'case');
        const creer = input('checkbox'); creer.className = ''; creer.checked = parDefaut;
        caseDep.append(creer, document.createTextNode('Créer la dépense dans le budget'));
        m.append(caseDep);
        if (cf) m.append(el('p', 'sous-titre', `Décoché : déjà comptée via la charge fixe « ${cf.description} ».`));
        else if (f.statut === 'Prélèvement' || f.mode === 'prélèvement') m.append(el('p', 'sous-titre', 'Prélèvement : coche si ce n\'est pas déjà une charge fixe.'));

        const payer = el('button', 'btn', '✅ Marquer comme payée');
        payer.style.background = 'var(--vert)';
        payer.onclick = async () => {
          payer.disabled = true;
          try {
            await appel('modifierFacture', valeurs());
            await appel('marquerPayee', f.id, datePaie.value, creer.checked);
            toast(creer.checked ? '✅ Payée — dépense ajoutée au budget' : '✅ Facture marquée payée');
            fermerModale(); rendre();
          } catch (e) { toast(e.message, true); payer.disabled = false; }
        };
        m.append(payer);
      } else {
        m.append(el('p', 'sous-titre', `Payée le ${f.payeeLe ? dateCourte(f.payeeLe) : '?'}` +
                 (f.transactionId ? ' · dépense ajoutée au budget.' : ' · sans dépense dans le budget.')));
        const annuler = el('button', 'btn secondaire', '↩️ Annuler le paiement');
        annuler.onclick = async () => {
          if (!confirm('Repasser cette facture « à payer » ?' + (f.transactionId ? ' La dépense liée sera supprimée du budget.' : ''))) return;
          annuler.disabled = true;
          try { await appel('annulerPaiement', f.id); toast('↩️ Paiement annulé'); fermerModale(); rendre(); }
          catch (e) { toast(e.message, true); annuler.disabled = false; }
        };
        m.append(annuler);
      }

      const suppr = el('button', 'btn danger', '🗑️ Retirer de la liste');
      suppr.onclick = async () => {
        if (!confirm('Retirer cette facture de la liste ?' + (f.transactionId ? ' La dépense liée sera aussi supprimée.' : '') + ' (Le PDF reste dans Drive.)')) return;
        suppr.disabled = true;
        try { await appel('supprimerFacture', f.id); toast('🗑️ Facture retirée'); fermerModale(); rendre(); }
        catch (e) { toast(e.message, true); suppr.disabled = false; }
      };
      const fermer = el('button', 'btn secondaire', 'Fermer');
      fermer.onclick = fermerModale;
      m.append(suppr, fermer);
    });
  }

  // ---- Ajout par photo / PDF ----
  function lireEnBase64(fichier) {
    return new Promise((ok, ko) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).split(',')[1]);
      r.onerror = () => ko(new Error('Lecture du fichier impossible.'));
      r.readAsDataURL(fichier);
    });
  }
  /** Photo → JPEG de 2000 px maxi (lisible et léger). */
  function compresserPhoto(fichier) {
    return new Promise((ok, ko) => {
      const img = new Image();
      const url = URL.createObjectURL(fichier);
      img.onload = () => {
        const ratio = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * ratio); c.height = Math.round(img.naturalHeight * ratio);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        ok({ mimeType: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.85).split(',')[1] });
      };
      img.onerror = () => { URL.revokeObjectURL(url); ko(new Error('Photo illisible.')); };
      img.src = url;
    });
  }

  let minuteurRafraichir = null;
  function rafraichirDans(secondes) {
    clearTimeout(minuteurRafraichir);
    minuteurRafraichir = setTimeout(async () => {
      try { await appel('chargerEtat'); rendre(); } catch (e) { /* silencieux */ }
    }, secondes * 1000);
  }

  /** Envoi d'un ou plusieurs fichiers (photos / PDF) au moteur, l'un après l'autre. */
  let envoiFichiersEnCours = false;
  async function envoyerFichiers(liste, op, mots) {
    const fichiers = Array.from(liste || []);
    if (!fichiers.length) return;
    if (envoiFichiersEnCours) { toast('⏳ Un envoi est déjà en cours, patiente un peu.', true); return; }
    envoiFichiersEnCours = true;
    let envoyes = 0;
    const refus = [];
    occupe(true);
    for (let i = 0; i < fichiers.length; i++) {
      const f = fichiers[i];
      const estPdf = f.type === 'application/pdf';
      if (!estPdf && !/^image\//.test(f.type)) { refus.push(`${f.name} : PDF ou photo uniquement`); continue; }
      if (estPdf && f.size > 10 * 1024 * 1024) { refus.push(`${f.name} : trop lourd (10 Mo maximum)`); continue; }
      toast(fichiers.length > 1 ? `⏳ Envoi ${i + 1}/${fichiers.length} · ${f.name}` : `⏳ Envoi ${mots.un}…`);
      try {
        const fichier = estPdf ? { mimeType: 'application/pdf', data: await lireEnBase64(f) } : await compresserPhoto(f);
        await D.envoyerFichier(op, fichier);
        envoyes++;
      } catch (err) {
        if (err.reseau || err.code === 'connexion') { refus.push(`arrêt : ${err.message}`); break; }
        refus.push(`${f.name} : ${err.message}`);
      }
    }
    occupe(false);
    envoiFichiersEnCours = false;
    const e = mots.fem ? 'e' : '';
    if (refus.length) {
      toast(`${envoyes} ${envoyes > 1 ? mots.plusieurs : mots.seul} envoyé${e}${envoyes > 1 ? 's' : ''} · ⚠️ ${refus.length} non envoyé${e}${refus.length > 1 ? 's' : ''} : ${refus.join(' · ')}`, true);
    } else {
      toast(envoyes > 1 ? `✅ ${envoyes} ${mots.plusieurs} envoyé${e}s : ${mots.fem ? 'elles' : 'ils'} apparaîtront ici au fil des minutes.`
                        : `✅ ${mots.Seul} envoyé${e} : ${mots.fem ? 'elle' : 'il'} apparaîtra ici d'ici une minute environ.`);
    }
    if (envoyes) rafraichirDans(envoyes > 1 ? 120 : 75);
  }
  $('factFichier').addEventListener('change', e => {
    const l = Array.from(e.target.files); e.target.value = '';
    envoyerFichiers(l, 'envoyerPhotoFacture', { un: 'de la facture', seul: 'facture', Seul: 'Facture', plusieurs: 'factures', fem: true });
  });

  $('btnSynchroFactures').onclick = async () => {
    const b = $('btnSynchroFactures');
    b.disabled = true;
    try {
      await appel('lancerSynchroFactures');
      toast('🔄 Vérification lancée : les nouvelles factures arrivent d\'ici 1 à 2 minutes.');
      rafraichirDans(90);
    } catch (e) { toast(e.message, true); }
    finally { setTimeout(() => b.disabled = false, 5000); }
  };

  // ============================================================
  //  PAIES (bulletins de salaire)
  // ============================================================
  let courbePaie = 'netPaye';
  let anneeImpots = '';
  const nb = (v, unite) => v === null || v === undefined ? '—' : v.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + (unite || '');
  const MOIS_LONGS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

  function paiesTriees() {
    return (etat.paies || []).slice().sort((a, b) => a.periode.localeCompare(b.periode) || a.employeur.localeCompare(b.employeur));
  }

  /** Contrôle : le cumul net imposable doit augmenter exactement du net imposable du mois. */
  function controlesPaies(liste) {
    const msg = {};
    liste.forEach(b => {
      if (b.cumulNetImposable === null || b.netImposable === null) return;
      const annee = b.periode.slice(0, 4);
      const precedents = liste.filter(p => p.employeur === b.employeur && p.periode.slice(0, 4) === annee && p.periode < b.periode);
      const prec = precedents[precedents.length - 1];
      let ecart = null;
      if (prec && prec.cumulNetImposable !== null) ecart = b.cumulNetImposable - prec.cumulNetImposable - b.netImposable;
      else if (!prec && b.periode.endsWith('-01')) ecart = b.cumulNetImposable - b.netImposable;
      if (ecart !== null && Math.abs(ecart) > 1) {
        msg[b.id] = `Le cumul net imposable ne colle pas avec le mois précédent (écart ${euros(ecart)}) : un bulletin manque ou une valeur est mal lue.`;
      }
    });
    return msg;
  }

  function chargeSalaire() {
    const actives = etat.charges.filter(c => c.active && c.type === 'Revenu' && (!c.fin || c.fin >= moisCourant()));
    return actives.find(c => /alexandre/i.test(c.description)) || actives.find(c => c.categorie === 'Salaire') || null;
  }

  function rendrePaies() {
    const liste = paiesTriees();
    const controles = controlesPaies(liste);
    const r = $('paieResume');
    r.innerHTML = '';

    if (!liste.length) {
      r.append(tuile('Bulletins', '0', 'lance la reprise ou ajoute un bulletin', ''));
      ['paieBudget'].forEach(id => $(id).hidden = true);
      $('graphPaie').innerHTML = ''; $('paieAugmentations').innerHTML = ''; $('paieImpots').innerHTML = '';
      $('paieConges').innerHTML = '<p class="vide">Pas encore de bulletin.</p>';
      $('paieListe').innerHTML = '<p class="vide">Aucun bulletin pour l\'instant.</p>';
      $('paieAnnee').innerHTML = '';
      return;
    }

    // ---- Dernier bulletin ----
    const dernier = liste[liste.length - 1];
    const memeMoisN1 = liste.filter(p => p.periode === (Number(dernier.periode.slice(0, 4)) - 1) + dernier.periode.slice(4));
    const n1 = memeMoisN1.reduce((s, p) => s + (p.netPaye || 0), 0);
    r.append(
      tuile('Dernier net payé', euros(dernier.netPaye), `${nomMois(dernier.periode)} · ${dernier.employeur}`, 'pos'),
      tuile('Brut', euros(dernier.brut), n1 ? `net payé N-1 : ${euros(n1)}` : 'même mois N-1 : —', ''),
      tuile('Taux horaire', nb(dernier.taux, ' €/h'), dernier.heures !== null ? `${nb(dernier.heures, ' h')}` + (dernier.heuresSup ? ` + ${nb(dernier.heuresSup, ' h sup')}` : '') : '', ''),
      tuile('Impôt à la source', euros(dernier.pasMontant), dernier.pasTaux !== null ? `taux ${nb(dernier.pasTaux, ' %')}` : '', '')
    );

    // ---- Lien avec le budget ----
    const zb = $('paieBudget');
    const cs = chargeSalaire();
    zb.innerHTML = '';
    if (cs && dernier.netPaye !== null) {
      zb.hidden = false;
      const ecart = arrondi2(dernier.netPaye - cs.montant);
      if (Math.abs(ecart) <= 1) {
        zb.append(el('div', 'ok', `✔ Le salaire prévu dans le budget (« ${cs.description} » : ${euros(cs.montant)}) correspond au dernier bulletin.`));
      } else {
        zb.append(el('h2', '', '💰 Salaire prévu dans le budget'));
        zb.append(el('p', '', `Dernier net payé : ${euros(dernier.netPaye)} (${nomMois(dernier.periode)}). ` +
          `Prévu dans le budget : ${euros(cs.montant)} (charge fixe « ${cs.description} »), soit un écart de ${ecart > 0 ? '+' : ''}${euros(ecart)}.`));
        const b = el('button', 'btn', `Mettre le salaire prévu à ${euros(dernier.netPaye)}`);
        b.onclick = async () => {
          b.disabled = true;
          try {
            await appel('sauverCharge', { id: cs.id, active: cs.active, jour: cs.jour, type: cs.type, categorie: cs.categorie,
                                          description: cs.description, montant: dernier.netPaye, fin: cs.fin || '' });
            toast('✅ Salaire prévu mis à jour (à partir du mois prochain)');
            rendre();
          } catch (e) { toast(e.message, true); b.disabled = false; }
        };
        zb.append(b, el('p', 'sous-titre', 'Change le montant de la charge fixe pour les prochains mois. Le mois en cours n\'est pas modifié.'));
      }
    } else {
      zb.hidden = true;
    }

    // ---- Graphique (24 derniers mois) ----
    const courbes = [['netPaye', 'Net payé'], ['brut', 'Brut'], ['netImposable', 'Net imposable'], ['taux', 'Taux horaire']];
    const zc = $('paieCourbes');
    zc.innerHTML = '';
    courbes.forEach(([cle, lib]) => {
      const b = el('button', cle === courbePaie ? 'actif' : '', lib);
      b.onclick = () => { courbePaie = cle; rendrePaies(); };
      zc.append(b);
    });
    const periodes = Array.from(new Set(liste.map(p => p.periode))).slice(-24);
    const valeurs = periodes.map(per => {
      const duMois = liste.filter(p => p.periode === per);
      if (courbePaie === 'taux') { const t = duMois.map(p => p.taux).filter(v => v !== null); return t.length ? Math.max(...t) : 0; }
      return arrondi2(duMois.reduce((s, p) => s + (p[courbePaie] || 0), 0));
    });
    dessinerGraphe($('graphPaie'), periodes.map(per => nomMois(per, true)), [{
      nom: courbes.find(c => c[0] === courbePaie)[1], couleur: courbePaie === 'taux' ? coul('--bleu') : coul('--vert'),
      forme: courbePaie === 'taux' ? 'ligne' : 'barre', valeurs
    }]);

    // ---- Augmentations et changements d'employeur ----
    const evenements = [];
    liste.forEach((p, i) => {
      const prec = liste.slice(0, i).reverse().find(x => x.employeur === p.employeur && x.taux !== null);
      if (i > 0 && !liste.slice(0, i).some(x => x.employeur === p.employeur)) evenements.push(`🏢 ${nomMois(p.periode)} : nouvel employeur, ${p.employeur}`);
      if (prec && p.taux !== null && Math.abs(p.taux / prec.taux - 1) >= 0.005) {
        const pct = (p.taux / prec.taux - 1) * 100;
        evenements.push(`${pct > 0 ? '📈' : '📉'} ${nomMois(p.periode)} : taux horaire ${nb(prec.taux)} → ${nb(p.taux, ' €/h')} (${pct > 0 ? '+' : ''}${nb(Math.round(pct * 10) / 10, ' %')})`);
      }
    });
    const za = $('paieAugmentations');
    za.innerHTML = '';
    if (evenements.length) {
      za.append(el('h3', '', 'Augmentations et changements'));
      evenements.slice(-8).reverse().forEach(t => za.append(el('div', 'info', t)));
    }

    // ---- Récap impôts ----
    const annees = Array.from(new Set(liste.map(p => p.periode.slice(0, 4)))).sort().reverse();
    const anneeCourante = etat.aujourdHui.slice(0, 4);
    if (!anneeImpots || annees.indexOf(anneeImpots) === -1) anneeImpots = annees.find(a => a < anneeCourante) || annees[0];
    const sel = $('paieAnnee');
    sel.innerHTML = '';
    annees.forEach(a => { const o = el('option', '', a === anneeCourante ? `${a} (en cours)` : `Revenus ${a}`); o.value = a; sel.append(o); });
    sel.value = anneeImpots;
    sel.onchange = () => { anneeImpots = sel.value; rendrePaies(); };
    rendreImpots(liste.filter(p => p.periode.startsWith(anneeImpots)), anneeImpots, anneeImpots === anneeCourante);

    // ---- Congés payés ----
    const zcp = $('paieConges');
    zcp.innerHTML = '';
    const avecCP = liste.filter(p => p.cpSolde !== null);
    if (dernier.cpSolde !== null) {
      zcp.append(el('div', 'bilan-global', `Solde au bulletin de ${nomMois(dernier.periode).toLowerCase()} : ${nb(dernier.cpSolde, ' jours')}`));
      zcp.append(el('div', 'info', `Acquis ${nb(dernier.cpAcquis, ' j')} · pris ${nb(dernier.cpPris, ' j')}`));
    } else {
      zcp.append(el('p', 'sous-titre', `Non indiqués sur le dernier bulletin (${dernier.employeur}) : congés gérés par une caisse (ex. CIBTP).`));
      if (avecCP.length) {
        const d = avecCP[avecCP.length - 1];
        zcp.append(el('div', 'info', `Dernier solde connu : ${nb(d.cpSolde, ' jours')} (${nomMois(d.periode).toLowerCase()}, ${d.employeur}).`));
      }
    }

    // ---- Liste des bulletins ----
    const zl = $('paieListe');
    zl.innerHTML = '';
    liste.slice().reverse().forEach(p => {
      const l = el('div', 'op cliquable');
      const milieu = el('div', 'milieu');
      milieu.append(el('div', 'desc', ((p.aVerifier || controles[p.id]) ? '⚠️ ' : '') + nomMois(p.periode)));
      milieu.append(el('div', 'info', `${p.employeur} · brut ${euros(p.brut)}`));
      const droite = el('div', 'droite');
      droite.append(el('div', 'mt rev', euros(p.netPaye)));
      l.append(el('span', 'ico', '💼'), milieu, droite);
      l.onclick = () => ouvrirPaie(p, controles[p.id]);
      zl.append(l);
    });
  }

  function rendreImpots(bulletins, annee, enCours) {
    const z = $('paieImpots');
    z.innerHTML = '';
    if (!bulletins.length) { z.append(el('p', 'vide', 'Aucun bulletin cette année-là.')); return; }
    const employeurs = Array.from(new Set(bulletins.map(p => p.employeur)));
    let total = 0;
    const lignes = employeurs.map(e => {
      const bs = bulletins.filter(p => p.employeur === e);
      const somme = arrondi2(bs.reduce((s, p) => s + (p.netImposable || 0), 0));
      const avecCumul = bs.filter(p => p.cumulNetImposable !== null);
      const cumul = avecCumul.length ? avecCumul[avecCumul.length - 1].cumulNetImposable : null;
      const retenu = cumul !== null ? cumul : somme;
      total += retenu;
      return { e, nbBulletins: bs.length, somme, cumul, retenu };
    });
    total = arrondi2(total);
    const pas = arrondi2(bulletins.reduce((s, p) => s + (p.pasMontant || 0), 0));

    z.append(el('div', 'tuile', ''));
    const t = z.lastChild;
    t.style.marginTop = '12px';
    t.append(el('div', 'lib', enCours ? `Net imposable ${annee} (depuis janvier)` : `Net imposable ${annee}`),
             el('div', 'val', euros(total)),
             el('div', 'det', enCours ? 'année en cours : chiffre provisoire' : 'à comparer à la case 1AJ (salaires) de ta déclaration'));
    z.append(el('div', 'info', `Impôt déjà prélevé à la source : ${euros(pas)}`));

    lignes.forEach(x => {
      let txt = `${x.e} : ${euros(x.retenu)} (${x.nbBulletins} bulletin${x.nbBulletins > 1 ? 's' : ''}`;
      txt += x.cumul !== null ? ', cumul du dernier bulletin)' : ', somme des mois)';
      z.append(el('div', 'info', txt));
      if (x.cumul !== null && Math.abs(x.cumul - x.somme) > 1) {
        z.append(el('div', 'alerte-verif', `⚠️ ${x.e} : la somme des mois (${euros(x.somme)}) ne correspond pas au cumul (${euros(x.cumul)}). Un bulletin manque ou a été mal lu.`));
      }
    });

    // Mois manquants
    const presents = new Set(bulletins.map(p => Number(p.periode.slice(5, 7))));
    const dernierMois = enCours ? Math.max(...presents) : 12;
    const premierMois = Math.min(...presents);
    const manquants = [];
    for (let m = premierMois; m <= dernierMois; m++) if (!presents.has(m)) manquants.push(MOIS_LONGS[m - 1]);
    if (manquants.length) z.append(el('div', 'alerte-verif', `Bulletins manquants : ${manquants.join(', ')}.`));
    if (!enCours) z.append(el('p', 'sous-titre', 'La case 1AJ est normalement préremplie par les impôts : ce chiffre te permet de la vérifier.'));
  }

  function ouvrirPaie(p, controle) {
    ouvrirModale(m => {
      m.append(el('h2', '', `${nomMois(p.periode)} · ${p.employeur}`));
      if (p.aVerifier) m.append(el('div', 'alerte-verif', '⚠️ À vérifier : ' + p.aVerifier + '. Corrige si besoin puis Enregistre.'));
      if (controle) m.append(el('div', 'alerte-verif', '⚠️ ' + controle));
      if (p.lien) {
        const a = el('a', 'btn secondaire', '📄 Ouvrir le bulletin');
        a.href = p.lien; a.target = '_blank'; a.style.textAlign = 'center'; a.style.textDecoration = 'none';
        m.append(a);
      }
      const periode = input('month', p.periode);
      const employeur = input('text', p.employeur, { maxLength: 60 });
      const l0 = el('div', 'ligne-champs'); l0.append(champ('Période', periode), champ('Employeur', employeur)); m.append(l0);

      const champs = [
        ['netPaye', 'Net payé (€)'], ['brut', 'Brut (€)'], ['netImposable', 'Net imposable (€)'], ['netSocial', 'Net social (€)'],
        ['taux', 'Taux horaire (€)'], ['heures', 'Heures'], ['heuresSup', 'Heures sup'], ['pasTaux', 'Taux PAS (%)'],
        ['pasMontant', 'Impôt prélevé (€)'], ['cumulNetImposable', 'Cumul net imposable (€)'], ['cumulBrut', 'Cumul brut (€)'],
        ['cpSolde', 'CP solde (j)'], ['cpAcquis', 'CP acquis (j)'], ['cpPris', 'CP pris (j)']
      ];
      const entrees = {};
      for (let i = 0; i < champs.length; i += 2) {
        const ligne = el('div', 'ligne-champs');
        champs.slice(i, i + 2).forEach(([cle, lib]) => {
          entrees[cle] = input('text', p[cle] === null ? '' : String(p[cle]).replace('.', ','), { inputMode: 'decimal' });
          ligne.append(champ(lib, entrees[cle]));
        });
        m.append(ligne);
      }

      const enreg = el('button', 'btn', 'Enregistrer');
      enreg.onclick = async () => {
        enreg.disabled = true;
        const donnees = { id: p.id, periode: periode.value, employeur: employeur.value };
        Object.keys(entrees).forEach(k => donnees[k] = entrees[k].value.trim());
        try { await appel('modifierPaie', donnees); toast('✅ Bulletin mis à jour'); fermerModale(); rendre(); }
        catch (e) { toast(e.message, true); enreg.disabled = false; }
      };
      const suppr = el('button', 'btn danger', '🗑️ Retirer de la liste');
      suppr.onclick = async () => {
        if (!confirm('Retirer ce bulletin de la liste ? (Le PDF reste dans Drive.)')) return;
        suppr.disabled = true;
        try { await appel('supprimerPaie', p.id); toast('🗑️ Bulletin retiré'); fermerModale(); rendre(); }
        catch (e) { toast(e.message, true); suppr.disabled = false; }
      };
      const fermer = el('button', 'btn secondaire', 'Fermer');
      fermer.onclick = fermerModale;
      m.append(enreg, suppr, fermer);
    });
  }

  $('paieFichier').addEventListener('change', e => {
    const l = Array.from(e.target.files); e.target.value = '';
    envoyerFichiers(l, 'envoyerBulletin', { un: 'du bulletin', seul: 'bulletin', Seul: 'Bulletin', plusieurs: 'bulletins' });
  });

  // ============================================================
  //  5. RÉGLAGES
  // ============================================================
  function rendreReglages() {
    ['Dépense', 'Revenu'].forEach(type => {
      const zone = $(type === 'Dépense' ? 'regCatDepenses' : 'regCatRevenus');
      zone.innerHTML = '';
      categoriesActives(type).forEach(c => {
        const l = el('div', 'reg-ligne');
        const milieu = el('div', 'milieu');
        milieu.append(el('div', '', `${c.icone} ${c.nom}`));
        const fixes = totalCharges(c.nom);
        milieu.append(el('div', 'info', `Budget ${euros(budgetDe(c.nom, moisCourant()))}` + (fixes ? ` · dont charges fixes ${euros(fixes)}` : '')));
        const b = el('button', 'btn-petit', '✏️');
        b.onclick = () => ouvrirModifCategorie(c);
        l.append(milieu, b);
        zone.append(l);
      });
    });

    // Charges fixes permanentes
    const zc = $('regCharges');
    zc.innerHTML = '';
    const permanentes = etat.charges.filter(c => !c.fin);
    permanentes.sort((a, b) => a.type.localeCompare(b.type) || a.jour - b.jour).forEach(c => {
      const l = el('div', 'reg-ligne' + (c.active ? '' : ' inactive'));
      const milieu = el('div', 'milieu');
      milieu.append(el('div', '', `${icone(c.categorie)} ${c.description}`));
      milieu.append(el('div', 'info', `le ${c.jour} · ${c.categorie} · ${c.type === 'Revenu' ? '+' : '−'}${euros(c.montant)}` + (c.active ? '' : ' · en pause')));
      const b = el('button', 'btn-petit', '✏️');
      b.onclick = () => ouvrirModifCharge(c);
      l.append(milieu, b);
      zc.append(l);
    });
    if (!permanentes.length) zc.append(el('p', 'vide', 'Aucune charge fixe.'));

    // Paiements en plusieurs fois (en cours d'abord, terminés ensuite)
    const ze = $('regEcheances');
    ze.innerHTML = '';
    const echeances = etat.charges.filter(c => c.fin)
      .sort((a, b) => (b.fin >= moisCourant()) - (a.fin >= moisCourant()) || a.fin.localeCompare(b.fin));
    echeances.forEach(c => {
      const termine = c.fin < moisCourant();
      const restantes = echeancesRestantes(c);
      const l = el('div', 'reg-ligne' + (termine || !c.active ? ' inactive' : ''));
      const milieu = el('div', 'milieu');
      milieu.append(el('div', '', `${icone(c.categorie)} ${c.description}`));
      milieu.append(el('div', 'info', `${euros(c.montant)} le ${c.jour} · ` +
        (termine ? `terminé (${nomMois(c.fin).toLowerCase()})`
                 : `jusqu'à ${nomMois(c.fin).toLowerCase()} · ${restantes} échéance${restantes > 1 ? 's' : ''} restante${restantes > 1 ? 's' : ''}`)));
      const b = el('button', 'btn-petit', '✏️');
      b.onclick = () => ouvrirModifCharge(c);
      l.append(milieu, b);
      ze.append(l);
    });
    if (!echeances.length) ze.append(el('p', 'vide', 'Aucun paiement en plusieurs fois.'));

    $('regSolde').value = String(etat.soldeInitial).replace('.', ',');
    $('regDateSolde').value = etat.dateSoldeInitial;
    $('lienSheet').href = etat.urlSheet;
    rendreCompte();
  }

  $('btnSauverSolde').onclick = async () => {
    try {
      await appel('sauverParametres', { soldeInitial: $('regSolde').value, dateSoldeInitial: $('regDateSolde').value });
      toast('✅ Solde de départ enregistré');
      rendre();
    } catch (e) { toast(e.message, true); }
  };
  $('btnNouvelleCat').onclick = () => ouvrirModifCategorie(null);
  $('btnNouvelleCharge').onclick = () => ouvrirModifCharge(null);

  // ============================================================
  //  FENÊTRES DE MODIFICATION

  // ============================================================
  //  ANALYSE = conseils + évolution
  // ============================================================
  $('basculeAnalyse').querySelectorAll('button').forEach(b => {
    b.onclick = () => { ongletAnalyse = b.dataset.onglet; try { localStorage.setItem('bm.analyse', ongletAnalyse); } catch (e) {} rendreAnalyse(); };
  });
  function rendreAnalyse() {
    $('basculeAnalyse').querySelectorAll('button').forEach(b => b.classList.toggle('actif', b.dataset.onglet === ongletAnalyse));
    $('conseilsContenu').hidden = ongletAnalyse !== 'conseils';
    $('evolutionContenu').hidden = ongletAnalyse !== 'evolution';
    if (ongletAnalyse === 'conseils') rendreConseils(); else rendreEvolution();
  }

  // ============================================================
  //  FENÊTRES (feuille qui monte du bas)
  //  - le bouton « retour » d'Android ferme la fenêtre
  //  - au-dessus du clavier : la feuille fait la hauteur visible
  // ============================================================
  let feuilleHistorique = false;
  function ouvrirModale(construire) {
    const f = $('feuille');
    f.innerHTML = '';
    f.append(el('div', 'poignee'));
    construire(f);
    const fond = $('fondFeuille');
    fond.classList.remove('ferme');
    fond.hidden = false;
    f.scrollTop = 0;
    document.body.classList.add('feuilleOuverte');
    if (!feuilleHistorique) { history.pushState({ feuille: 1 }, ''); feuilleHistorique = true; }
    ajusterFeuille();
  }
  function fermerModale(depuisRetour) {
    const fond = $('fondFeuille');
    if (fond.hidden) return;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    document.body.classList.remove('feuilleOuverte');
    fond.classList.add('ferme');
    setTimeout(() => { if (fond.classList.contains('ferme')) { fond.hidden = true; fond.classList.remove('ferme'); } }, 180);
    if (feuilleHistorique) { feuilleHistorique = false; if (!depuisRetour) history.back(); }
  }
  window.addEventListener('popstate', () => { if (feuilleHistorique) { feuilleHistorique = false; fermerModale(true); } });
  $('fondFeuille').addEventListener('click', e => { if (e.target === $('fondFeuille')) fermerModale(); });
  function ajusterFeuille() {
    const v = window.visualViewport, f = $('feuille');
    if (!v) return;
    f.style.maxHeight = Math.round(v.height * 0.92) + 'px';
    $('fondFeuille').style.bottom = Math.max(0, window.innerHeight - v.height - v.offsetTop) + 'px';
  }
  if (window.visualViewport) window.visualViewport.addEventListener('resize', ajusterFeuille);
  // Champ touché dans la feuille → il reste visible au-dessus du clavier
  $('feuille').addEventListener('focusin', e => setTimeout(() => { try { e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (x) {} }, 300));

  function champ(libelle, input) {
    const l = el('label', 'etiquette', libelle);
    l.append(input);
    return l;
  }
  function input(type, valeur, attrs) {
    const i = el('input', 'champ');
    i.type = type;
    if (valeur !== undefined && valeur !== null) i.value = valeur;
    Object.assign(i, attrs || {});
    return i;
  }
  function selectCategories(type, valeur) {
    const s = el('select', 'champ');
    categoriesActives(type).forEach(c => { const o = el('option', '', `${c.icone} ${c.nom}`); o.value = c.nom; s.append(o); });
    if (valeur) {
      if (!categoriesActives(type).some(c => c.nom === valeur)) { const o = el('option', '', valeur); o.value = valeur; s.append(o); }
      s.value = valeur;
    }
    return s;
  }
  function selectType(valeur) {
    const s = el('select', 'champ');
    ['Dépense', 'Revenu'].forEach(t => { const o = el('option', '', t); o.value = t; s.append(o); });
    s.value = valeur || 'Dépense';
    return s;
  }
  function boutons(m, enregistrer, supprimer) {
    const b = el('button', 'btn', 'Enregistrer');
    b.onclick = async () => {
      b.disabled = true;
      try { await enregistrer(); fermerModale(); rendre(); }
      catch (e) { toast(e.message, true); b.disabled = false; }
    };
    m.append(b);
    if (supprimer) {
      const s = el('button', 'btn danger', '🗑️ Supprimer');
      s.onclick = async () => {
        if (!confirm('Supprimer définitivement ?')) return;
        s.disabled = true;
        try { await supprimer(); fermerModale(); rendre(); }
        catch (e) { toast(e.message, true); s.disabled = false; }
      };
      m.append(s);
    }
    const a = el('button', 'btn secondaire', 'Annuler');
    a.onclick = fermerModale;
    m.append(a);
  }

  /** Modifier / supprimer une opération. */
  function ouvrirModifOperation(t) {
    ouvrirModale(m => {
      m.append(el('h2', '', 'Modifier l\'opération'));
      if (t.origine === 'Charge fixe') m.append(el('p', 'sous-titre', '🔁 Ajoutée automatiquement (charge fixe).'));
      const type = selectType(t.type);
      let cat = selectCategories(t.type, t.categorie);
      const zoneCat = champ('Catégorie', cat);
      type.onchange = () => { const n = selectCategories(type.value); zoneCat.replaceChild(n, cat); cat = n; };
      const montant = input('text', String(t.montant).replace('.', ','), { inputMode: 'decimal' });
      const desc = input('text', t.description, { maxLength: 100 });
      const date = input('date', t.date);
      m.append(champ('Type', type), champ('Montant (€)', montant), zoneCat, champ('Description', desc), champ('Date', date));
      boutons(m,
        () => appel('modifierTransaction', { id: t.id, type: type.value, categorie: cat.value, montant: montant.value, description: desc.value, date: date.value })
                .then(() => toast('✅ Opération modifiée')),
        () => appel('supprimerTransaction', t.id).then(() => toast('🗑️ Opération supprimée')));
    });
  }

  /** Créer / modifier une catégorie et son budget. */
  function ouvrirModifCategorie(c) {
    ouvrirModale(m => {
      m.append(el('h2', '', c ? 'Modifier la catégorie' : 'Nouvelle catégorie'));
      const nom = input('text', c ? c.nom : '', { maxLength: 40, placeholder: 'ex : Santé' });
      const type = selectType(c ? c.type : 'Dépense');
      const ico = input('text', c ? c.icone : '', { maxLength: 8, placeholder: 'ex : 💊' });
      const budget = input('text', c ? String(budgetDe(c.nom, moisCourant())).replace('.', ',') : '', { inputMode: 'decimal', placeholder: '0' });
      m.append(champ('Nom', nom), champ('Type', type), champ('Icône (un émoji)', ico),
               champ(type.value === 'Revenu' ? 'Montant prévu par mois (€)' : 'Budget par mois (€)', budget));
      if (c && totalCharges(c.nom)) m.append(el('p', 'sous-titre', `Charges fixes de cette catégorie : ${euros(totalCharges(c.nom))}.`));
      boutons(m,
        () => appel('sauverCategorie', { ancienNom: c ? c.nom : '', nom: nom.value, type: type.value, icone: ico.value, budget: budget.value })
                .then(() => toast('✅ Catégorie enregistrée')),
        c ? () => appel('supprimerCategorie', c.nom).then(() => toast('🗑️ Catégorie supprimée')) : null);
      if (c) m.append(el('p', 'sous-titre', 'Si la catégorie a déjà des opérations, elle est seulement masquée (l\'historique est gardé).'));
    });
  }

  /** Créer / modifier une charge fixe. */
  function ouvrirModifCharge(c) {
    ouvrirModale(m => {
      m.append(el('h2', '', c ? 'Modifier la charge fixe' : 'Nouvelle charge fixe'));
      const desc = input('text', c ? c.description : '', { maxLength: 100, placeholder: 'ex : Netflix' });
      const type = selectType(c ? c.type : 'Dépense');
      let cat = selectCategories(c ? c.type : 'Dépense', c ? c.categorie : '');
      const zoneCat = champ('Catégorie', cat);
      type.onchange = () => { const n = selectCategories(type.value); zoneCat.replaceChild(n, cat); cat = n; };
      const montant = input('text', c ? String(c.montant).replace('.', ',') : '', { inputMode: 'decimal' });
      const jour = input('number', c ? c.jour : 1, { min: 1, max: 31 });
      m.append(champ('Description', desc), champ('Type', type), zoneCat,
               el('div', 'ligne-champs'));
      const ligne = m.lastChild;
      ligne.append(champ('Montant (€)', montant), champ('Jour du mois', jour));
      const fin = input('month', c ? c.fin : '', { placeholder: 'aaaa-mm' });
      m.append(champ('Dernière échéance (mois inclus) — vide = sans fin', fin));

      const caseActive = el('label', 'case');
      const active = input('checkbox'); active.className = ''; active.checked = c ? c.active : true;
      caseActive.append(active, document.createTextNode('Active (sinon : en pause)'));
      m.append(caseActive);

      let ceMois = null;
      if (!c) {
        const caseMois = el('label', 'case');
        ceMois = input('checkbox'); ceMois.className = ''; ceMois.checked = true;
        caseMois.append(ceMois, document.createTextNode(`L'ajouter aussi pour ${nomMois(moisCourant()).toLowerCase()}`));
        m.append(caseMois);
      }
      boutons(m,
        () => appel('sauverCharge', { id: c ? c.id : '', description: desc.value, type: type.value, categorie: cat.value,
                                      montant: montant.value, jour: jour.value, active: active.checked, ceMois: ceMois ? ceMois.checked : false,
                                      fin: fin.value })
                .then(() => toast('✅ Charge fixe enregistrée')),
        c ? () => appel('supprimerCharge', c.id).then(() => toast('🗑️ Charge fixe supprimée')) : null);
    });
  }

  // ============================================================
  //  RÉGLAGES : compte
  // ============================================================
  function rendreCompte() {
    const c = D.Auth.compte() || {};
    $('regCompte').textContent = `Connecté : ${etat.utilisateur}${c.email ? ' (' + c.email + ')' : ''}`;
    $('btnInstallerReg').hidden = !invitationInstall || estInstallee();
    $('apropos').textContent = `Budget maison · version ${VERSION_APPLI}`;
  }
  $('btnDeconnexion').onclick = () => {
    if (!confirm('Se déconnecter de Google sur ce téléphone ?' + (D.attente() ? ' ⚠️ ' + D.attente() + ' saisie(s) pas encore envoyée(s) seront perdues.' : ''))) return;
    D.Auth.seDeconnecter();
    etat = null;
    ouvrirConnexion();
  };
  $('btnInstallerReg').onclick = () => lancerInstallation();

  // ============================================================
  //  INSTALLATION & CONNEXION
  // ============================================================
  let invitationInstall = null;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault(); invitationInstall = e;
    if (!$('ecranDepart').hidden && ecranCourant === 'installer') afficherInstallation();
    if (etat && vueActive === 'vueReglages') rendreCompte();
  });
  window.addEventListener('appinstalled', () => {
    invitationInstall = null;
    toast('✅ Appli installée : ouvre-la depuis ton écran d’accueil');
  });
  function estInstallee() { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }
  function plateforme() {
    const ua = navigator.userAgent;
    if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
    if (/Android/.test(ua)) return 'android';
    return 'autre';
  }
  function lancerInstallation() {
    if (!invitationInstall) return;
    invitationInstall.prompt();
    invitationInstall.userChoice.then(() => { invitationInstall = null; if (ecranCourant === 'installer') afficherInstallation(); }).catch(() => {});
  }
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const LOGO = '<img class="logo" src="icones/icone-192.png" alt="">';
  let ecranCourant = '';
  function montrerEcran(nom, html) {
    ecranCourant = nom;
    $('ecranContenu').innerHTML = html;
    $('ecranDepart').hidden = false;
    $('entete').hidden = true; $('navBas').hidden = true;
  }
  function cacherEcran() { ecranCourant = ''; $('ecranDepart').hidden = true; }

  function afficherInstallation() {
    let h = LOGO + '<h1>Budget maison</h1><p>Les dépenses de la maison, les budgets du mois, les factures et les paies.</p>';
    if (plateforme() === 'ios') {
      h += '<p><b>Installe-la sur ton écran d’accueil :</b></p><div class="etapes">' +
        '<div><b class="n">1</b><span>Touche le bouton <b>Partager</b> ⬆️ de Safari (sur les iPhone récents, il est dans le menu <b>···</b>).</span></div>' +
        '<div><b class="n">2</b><span>Touche <b>« Sur l’écran d’accueil »</b>, puis <b>« Ajouter »</b>.</span></div>' +
        '<div><b class="n">3</b><span>Ferme Safari et ouvre <b>Budget</b> depuis ton écran d’accueil.</span></div></div>';
    } else if (invitationInstall) {
      h += '<button class="btn" id="btnInstaller">📲 Installer l’appli</button><p class="info">Ensuite, ouvre <b>Budget</b> depuis ton écran d’accueil.</p>';
    } else {
      h += '<p><b>Installe-la sur ton écran d’accueil :</b></p><div class="etapes">' +
        '<div><b class="n">1</b><span>Touche le menu <b>⋮</b> de Chrome (en haut à droite).</span></div>' +
        '<div><b class="n">2</b><span>Touche <b>« Installer l’application »</b> (ou « Ajouter à l’écran d’accueil »).</span></div>' +
        '<div><b class="n">3</b><span>Ouvre <b>Budget</b> depuis ton écran d’accueil.</span></div></div>';
    }
    h += '<button class="lien" id="btnNavigateur">Continuer sans installer</button>';
    montrerEcran('installer', h);
  }
  function ouvrirConnexion(message) {
    const pret = D.pret;
    montrerEcran('connexion', LOGO + '<h1>Budget maison</h1>' +
      '<p>Connecte-toi avec le compte Google qui a accès au fichier « Budget maison ».</p>' +
      (message ? '<div class="encadre">⚠️ ' + esc(message) + '</div>' : '') +
      (pret ? '<button class="btn" id="btnGoogle">Se connecter avec Google</button>' :
        '<div class="encadre">⚙️ L’appli n’est pas encore configurée : il manque des réglages dans <b>config.js</b>.</div>') +
      '<div class="encadre"><b>Google va peut-être afficher « Google n’a pas validé cette application ».</b> C’est normal pour une appli familiale. Touche :<br>' +
      '1. « Paramètres avancés »<br>2. « Accéder à Budget maison (non sécurisé) »<br>3. coche <b>« Tout sélectionner »</b>, puis « Continuer ».</div>' +
      (plateforme() === 'ios' && estInstallee() ? '<p class="info">Sur iPhone, il faut retaper ton mot de passe Google une seule fois : l’appli ne partage pas la connexion de Safari.</p>' : ''));
  }
  $('ecranContenu').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'btnInstaller') lancerInstallation();
    if (b.id === 'btnNavigateur') { try { localStorage.setItem('bm.installPasse', '1'); } catch (x) {} suite(); }
    if (b.id === 'btnGoogle') {
      b.disabled = true; b.textContent = 'Ouverture de Google…';
      D.Auth.seConnecter().catch(er => { b.disabled = false; b.textContent = 'Se connecter avec Google'; toast('⚠️ ' + (er.message || er), true); });
    }
  });
  function installPasse() { try { return !!localStorage.getItem('bm.installPasse'); } catch (x) { return true; } }

  // ============================================================
  //  DÉMARRAGE
  // ============================================================
  function lancerAppli() {
    cacherEcran();
    $('chargement').hidden = true;
    $('entete').hidden = false;
    $('navBas').hidden = false;
    try {
      const v = localStorage.getItem('bm.vue'), a = localStorage.getItem('bm.analyse');
      if (VUES.indexOf(v) >= 0) vueActive = v;
      if (a === 'conseils' || a === 'evolution') ongletAnalyse = a;
    } catch (e) {}
    afficherVue(vueActive);
  }
  function suite() {
    cacherEcran();
    if (!estInstallee() && !D.Auth.connecte() && !installPasse() && plateforme() !== 'autre') { afficherInstallation(); return; }
    if (!D.Auth.connecte()) { ouvrirConnexion(); return; }
    // Affichage immédiat avec les données gardées sur le téléphone, puis mise à jour
    const cache = D.lireCache();
    if (cache) { etat = preparerEtat(cache); lancerAppli(); }
    else $('texteChargement').textContent = 'Lecture du Google Sheet…';
    appel('chargerEtat').then(() => {
      if (!$('fondFeuille').hidden) return;
      if (cache) rendre(); else lancerAppli();
    }, e => {
      if (e.code === 'connexion' || e.code === 'interdit') return;   // écran de connexion déjà affiché
      if (cache) { toast(e.reseau ? '📴 Pas de réseau : données du téléphone affichées.' : e.message, true); return; }
      $('chargement').innerHTML = '';
      const p = el('p', '', '😕 ' + e.message);
      p.style.color = 'var(--rouge)';
      const r = el('button', 'btn', 'Réessayer');
      r.onclick = () => location.reload();
      $('chargement').append(p, r);
    });
  }
  function demarrer() {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    const q = new URLSearchParams(location.search);
    const retourGoogle = q.get('code') || q.get('error');
    if (location.search) history.replaceState(null, '', location.pathname);
    (retourGoogle ? D.Auth.retourGoogle(q) : Promise.resolve()).then(suite, e => {
      ouvrirConnexion(e.code === 'cases' ?
        'Il faut autoriser l’accès aux feuilles de calcul : recommence et coche « Tout sélectionner » sur l’écran de Google.' : (e.message || String(e)));
    });
  }
  demarrer();
})();
