/* =====================================================================
   BUDGET MAISON — couche données (appli installable)
   - Connexion Google (le « code secret » reste dans le script « Budget – serveur »)
   - Lecture / écriture directe du Google Sheet « Budget maison » (même structure qu'avant :
     l'ancienne version et le déclencheur des charges fixes continuent de fonctionner)
   - Saisies hors ligne gardées sur le téléphone et envoyées au retour du réseau
   ===================================================================== */
(function () {
  'use strict';
  var C = window.CONFIG;
  var SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
  var SCOPES = ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/spreadsheets'].join(' ');

  var ONGLETS = {
    TRANSACTIONS: 'Transactions', CATEGORIES: 'Catégories', BUDGETS: 'Budgets', FIXES: 'Charges fixes',
    PARAMS: 'Paramètres', UTILISATEURS: 'Utilisateurs', FACTURES: 'Factures', FOURNISSEURS: 'Fournisseurs', PAIES: 'Paies'
  };
  /* Colonnes de l'onglet Factures et Paies (identiques au moteur des factures) */
  var COLF = { ID: 1, AJOUTEE: 2, SOURCE: 3, FOURNISSEUR: 4, NUMERO: 5, DATE: 6, ECHEANCE: 7, MONTANT: 8, CATEGORIE: 9,
    STATUT: 10, PAYEE_LE: 11, MODE: 12, VERIF: 13, FICHIER: 14, LIEN: 15, EMAIL: 16, TRANSACTION: 17, PAR: 18 };
  var COLP = { ID: 1, AJOUTEE: 2, PERIODE: 3, EMPLOYEUR: 4, HEURES: 5, HEURES_SUP: 6, TAUX: 7, BRUT: 8,
    NET_IMPOSABLE: 9, NET_SOCIAL: 10, NET_PAYE: 11, PAS_TAUX: 12, PAS_MONTANT: 13, CP_ACQUIS: 14, CP_PRIS: 15,
    CP_SOLDE: 16, CUMUL_BRUT: 17, CUMUL_NET_IMPOSABLE: 18, VERIF: 19, FICHIER: 20, LIEN: 21, SOURCE: 22 };
  var CHAMPS_PAIE = {
    heures: COLP.HEURES, heuresSup: COLP.HEURES_SUP, taux: COLP.TAUX, brut: COLP.BRUT,
    netImposable: COLP.NET_IMPOSABLE, netSocial: COLP.NET_SOCIAL, netPaye: COLP.NET_PAYE,
    pasTaux: COLP.PAS_TAUX, pasMontant: COLP.PAS_MONTANT, cpAcquis: COLP.CP_ACQUIS, cpPris: COLP.CP_PRIS,
    cpSolde: COLP.CP_SOLDE, cumulBrut: COLP.CUMUL_BRUT, cumulNetImposable: COLP.CUMUL_NET_IMPOSABLE
  };
  var DATE_SOLDE_DEFAUT = '2026-11-01';

  /* ---------------------------------------------------------------- Script « Budget – serveur » */
  function serveur(donnees) {
    if (/A_REMPLACER/.test(C.SERVEUR)) return Promise.reject(erreur('L’appli n’est pas encore configurée (adresse du serveur dans config.js).'));
    return fetch(C.SERVEUR, { method: 'POST', body: JSON.stringify(donnees), redirect: 'follow' })
      .catch(function () { throw erreurReseau(); })
      .then(function (r) { return r.json().catch(function () { throw erreur('Le serveur du budget ne répond pas correctement.'); }); })
      .then(function (r) { if (r.erreur) throw erreur(r.erreur, r.code); return r; });
  }

  /* ---------------------------------------------------------------- Mémoire du téléphone */
  function lire(cle, defaut) {
    try { var v = localStorage.getItem('bm.' + cle); return v == null ? defaut : JSON.parse(v); } catch (e) { return defaut; }
  }
  function ecrire(cle, v) {
    try { if (v == null) localStorage.removeItem('bm.' + cle); else localStorage.setItem('bm.' + cle, JSON.stringify(v)); } catch (e) {}
  }
  function erreur(message, code) { var e = new Error(message); if (code) e.code = code; return e; }
  function erreurReseau() { var e = erreur('Pas de connexion internet.'); e.reseau = true; return e; }
  function erreurConnexion() { return erreur('Il faut te reconnecter à Google.', 'connexion'); }

  /* ---------------------------------------------------------------- Petits outils */
  function b64url(octets) {
    var s = '', a = new Uint8Array(octets);
    for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function aleatoire(n) { var a = new Uint8Array(n); crypto.getRandomValues(a); return b64url(a); }
  function decoderJwt(t) {
    try {
      var p = String(t).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      while (p.length % 4) p += '=';
      return JSON.parse(decodeURIComponent(escape(atob(p))));
    } catch (e) { return {}; }
  }
  function deux(n) { return (n < 10 ? '0' : '') + n; }
  function isoDe(d) { return d.getFullYear() + '-' + deux(d.getMonth() + 1) + '-' + deux(d.getDate()); }
  /* Les dates écrites par l'ancienne version peuvent revenir en « numéro de série » Google Sheets */
  function dateTexte(v) {
    if (typeof v === 'number') {
      var d = new Date(Math.round((v - 25569) * 86400000));
      return d.getUTCFullYear() + '-' + deux(d.getUTCMonth() + 1) + '-' + deux(d.getUTCDate());
    }
    var s = String(v == null ? '' : v).trim(), m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m ? m[3] + '-' + deux(Number(m[2])) + '-' + deux(Number(m[1])) : s.slice(0, 10);
  }
  function texte(v) { return v == null ? '' : String(v); }


  /* ---------------------------------------------------------------- Connexion Google */
  var rafraichissement = null;
  var Auth = {
    compte: function () { return lire('compte', null); },
    connecte: function () { var c = lire('compte', null); return !!(c && c.refresh); },
    /* Part vers la page de connexion Google ; on revient sur l'appli avec ?code=… */
    seConnecter: function () {
      if (/A_REMPLACER/.test(C.CLIENT_ID)) return Promise.reject(erreur('L’appli n’est pas encore configurée (ID client dans config.js).'));
      var verifier = aleatoire(48), etat = aleatoire(16), c = lire('compte', null);
      ecrire('pkce', { v: verifier, e: etat });
      return crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then(function (h) {
        var p = {
          client_id: C.CLIENT_ID, redirect_uri: C.ADRESSE, response_type: 'code', scope: SCOPES,
          code_challenge: b64url(h), code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent', state: etat
        };
        if (c && c.email) p.login_hint = c.email;
        location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams(p).toString();
      });
    },
    /* Retour de Google : on échange le code contre les jetons (via le Lecteur) */
    retourGoogle: function (params) {
      var p = lire('pkce', null);
      ecrire('pkce', null);
      if (params.get('error')) return Promise.reject(erreur(params.get('error') === 'access_denied' ? 'Connexion annulée.' : 'Google a refusé la connexion (' + params.get('error') + ').'));
      if (!p || p.e !== params.get('state')) return Promise.reject(erreur('La connexion a été interrompue. Recommence.'));
      return serveur({ action: 'jeton', code: params.get('code'), verifier: p.v }).then(function (j) {
        if (!/auth\/spreadsheets/.test(j.scope || '')) throw erreur('Il faut cocher la case qui autorise l’accès aux feuilles de calcul.', 'cases');
        var info = decoderJwt(j.id), ancien = lire('compte', null);
        if (ancien && ancien.email && info.email && ancien.email !== info.email) oublierBibliotheque();
        ecrire('compte', {
          email: info.email || '', prenom: info.given_name || '', refresh: j.refresh || (ancien && ancien.refresh) || '',
          access: j.access, expire: Date.now() + (Number(j.expire || 3600) - 120) * 1000
        });
        return true;
      });
    },
    jeton: function (forcer) {
      var c = lire('compte', null);
      if (!c || !c.refresh) return Promise.reject(erreurConnexion());
      if (!forcer && c.access && c.expire > Date.now()) return Promise.resolve(c.access);
      if (rafraichissement) return rafraichissement;
      rafraichissement = serveur({ action: 'rafraichir', refresh: c.refresh }).then(function (j) {
        rafraichissement = null;
        c = lire('compte', c);
        c.access = j.access; c.expire = Date.now() + (Number(j.expire || 3600) - 120) * 1000;
        if (j.refresh) c.refresh = j.refresh;
        ecrire('compte', c);
        return c.access;
      }, function (e) {
        rafraichissement = null;
        if (e.code === 'reconnexion') { c.refresh = ''; c.access = ''; ecrire('compte', c); throw erreurConnexion(); }
        throw e;
      });
      return rafraichissement;
    },
    seDeconnecter: function () {
      var c = lire('compte', null);
      if (c && c.refresh) { try { fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(c.refresh), { method: 'POST', mode: 'no-cors' }); } catch (e) {} }
      ecrire('compte', null);
      oublierBibliotheque();
    }
  };
  function oublierBibliotheque() { ecrire('cache', null); ecrire('cache.perso', null); ecrire('attente', null); ecrire('perso', null); CTXS = {}; }

  /* ---------------------------------------------------------------- Appels Google */
  function messageErreur(statut, j) {
    var m = (j && j.error && j.error.message) || '';
    if (statut === 403 && /has not been used|is disabled|not enabled/i.test(m)) return 'L’API Google Sheets n’est pas activée dans Google Cloud.';
    if (statut === 403) return 'Ce compte Google n’a pas accès au fichier « Budget maison ». Demande à Alexandre de te le partager (Éditeur).';
    if (statut === 404) return 'Fichier « Budget maison » introuvable. ID cherché : ' + courant + ' — vérifie SHEET_ID dans config.js.';
    if (statut === 429) return 'Google demande de patienter un peu. Réessaie dans une minute.';
    return 'Erreur Google (' + statut + ')' + (m ? ' : ' + m : '');
  }
  function gapi(methode, url, corps, dejaRafraichi) {
    return Auth.jeton(dejaRafraichi).then(function (t) {
      var o = { method: methode, headers: { Authorization: 'Bearer ' + t } };
      if (corps) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(corps); }
      return fetch(url, o).catch(function () { throw erreurReseau(); });
    }).then(function (r) {
      if (r.status === 401 && !dejaRafraichi) return gapi(methode, url, corps, true);
      return r.text().then(function (t) {
        var j = {};
        try { j = t ? JSON.parse(t) : {}; } catch (e) {}
        if (r.ok) return j;
        var e = erreur(messageErreur(r.status, j)); e.status = r.status;
        throw e;
      });
    });
  }


  /* ---------------------------------------------------------------- Le Google Sheet « Budget maison » */
  /* Deux fichiers possibles : le budget commun (config.js) et le budget perso, privé, de la personne connectée */
  var CTXS = {};          /* id du fichier → { onglets: { nom: sheetId } } */
  var courant = C.SHEET_ID, CTX = null;
  function idDe(compte) {
    if (compte !== 'perso') return C.SHEET_ID;
    var p = lire('perso', null), c = Auth.compte() || {};
    if (!p || !p.id || String(p.email).toLowerCase() !== String(c.email).toLowerCase()) throw erreur('Pas de budget perso sur ce compte.');
    return p.id;
  }
  /* Une opération à la fois (évite qu'une mise à jour du commun se mélange avec une du perso) */
  var file = Promise.resolve();
  function enFile(compte, fn) {
    var p = file.then(function () { courant = idDe(compte); CTX = CTXS[courant] || null; return fn(); });
    file = p.catch(function () {});
    return p;
  }
  var BRUT = 'valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER';
  function idSheet() { return courant; }
  function plage(onglet, a1) { return '\'' + onglet + '\'!' + a1; }
  function urlValeurs(r) { return SHEETS + '/' + idSheet() + '/values/' + encodeURIComponent(r); }

  function preparer() {
    if (/A_REMPLACER/.test(C.SHEET_ID)) return Promise.reject(erreur('L’appli n’est pas encore configurée (ID du Google Sheet dans config.js).'));
    if (CTX) return Promise.resolve(CTX);
    var id = courant;
    return gapi('GET', SHEETS + '/' + idSheet() + '?fields=' + encodeURIComponent('sheets.properties(sheetId,title)')).then(function (j) {
      var onglets = {};
      (j.sheets || []).forEach(function (s) { onglets[s.properties.title] = s.properties.sheetId; });
      CTX = CTXS[id] = { onglets: onglets };
      /* Une fois par ouverture : colonnes Date et Saisi le affichées en dates (les nouvelles lignes aussi) */
      var t = onglets[ONGLETS.TRANSACTIONS];
      if (t === undefined) return CTX;
      var format = function (col, type, motif) {
        return { repeatCell: { range: { sheetId: t, startRowIndex: 1, startColumnIndex: col, endColumnIndex: col + 1 },
          cell: { userEnteredFormat: { numberFormat: { type: type, pattern: motif } } }, fields: 'userEnteredFormat.numberFormat' } };
      };
      return gapi('POST', SHEETS + '/' + idSheet() + ':batchUpdate', { requests: [format(1, 'DATE', 'dd/mm/yyyy'), format(7, 'DATE_TIME', 'dd/mm/yyyy hh:mm')] })
        .catch(function () {}).then(function () { return CTX; });
    });
  }
  function lireValeurs(onglet, a1) {
    return preparer().then(function () { return gapi('GET', urlValeurs(plage(onglet, a1)) + '?' + BRUT); })
      .then(function (j) { return j.values || []; });
  }
  function ecrirePlusieurs(data) {
    return preparer().then(function () { return gapi('POST', SHEETS + '/' + idSheet() + '/values:batchUpdate', { valueInputOption: 'RAW', data: data }); });
  }
  function ajouterLignes(onglet, a1, lignes) {
    return preparer().then(function () {
      return gapi('POST', urlValeurs(plage(onglet, a1)) + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS&includeValuesInResponse=false', { values: lignes });
    });
  }
  function majFeuille(requetes) { return preparer().then(function () { return gapi('POST', SHEETS + '/' + idSheet() + ':batchUpdate', { requests: requetes }); }); }
  function supprimerLigneNo(onglet, ligne) {   /* ligne : numéro de ligne du Sheet (1 = en-têtes) */
    return majFeuille([{ deleteDimension: { range: { sheetId: CTX.onglets[onglet], dimension: 'ROWS', startIndex: ligne - 1, endIndex: ligne } } }]);
  }
  /* Case à cocher sur une cellule (Actif, Active…) */
  function caseACocher(onglet, ligne, col) {
    return { setDataValidation: { range: { sheetId: CTX.onglets[onglet], startRowIndex: ligne - 1, endRowIndex: ligne, startColumnIndex: col - 1, endColumnIndex: col },
      rule: { condition: { type: 'BOOLEAN' } } } };
  }
  /* Numéro de ligne (1-based) dont la colonne A vaut « cle » */
  function trouverLigne(onglet, cle) {
    return lireValeurs(onglet, 'A2:A').then(function (l) {
      for (var i = 0; i < l.length; i++) if (texte(l[i][0]) === String(cle)) return i + 2;
      throw erreur('Élément introuvable (déjà supprimé ?). Tire l’écran vers le bas pour actualiser.');
    });
  }
  function colonne(n) { return String.fromCharCode(64 + n); }

  /* ---------------------------------------------------------------- Dates : numéros de série Google Sheets */
  function serie(iso) {   /* « 2026-12-13 » → numéro de série (jour) */
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) throw erreurUtilisateur('Date invalide.');
    return (Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - Date.UTC(1899, 11, 30)) / 86400000;
  }
  function serieMaintenant() {
    var d = new Date();
    return (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) - Date.UTC(1899, 11, 30)) / 86400000;
  }
  function moisTexte(v) {
    if (typeof v === 'number') return dateTexte(v).slice(0, 7);
    return String(v == null ? '' : v).trim().slice(0, 7);
  }
  function moisCourant() { return isoDe(new Date()).slice(0, 7); }
  function estOui(v) { return v === true || /^(oui|true|vrai|1|x)$/i.test(String(v).trim()); }
  function nouvelId(prefixe) {
    var a = new Uint8Array(5); crypto.getRandomValues(a);
    return prefixe + '-' + Array.prototype.map.call(a, function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
  }
  function erreurUtilisateur(m) { var e = erreur(m); e.utilisateur = true; return e; }
  function montant(v) {
    var n = typeof v === 'number' ? v : parseFloat(String(v || '').replace(/\s/g, '').replace(',', '.'));
    if (!isFinite(n) || n <= 0) throw erreurUtilisateur('Montant invalide.');
    return Math.round(n * 100) / 100;
  }
  function montantOuZero(v) {
    var n = typeof v === 'number' ? v : parseFloat(String(v === '' || v == null ? '0' : v).replace(/\s/g, '').replace(',', '.'));
    if (!isFinite(n) || n < 0) throw erreurUtilisateur('Budget invalide.');
    return Math.round(n * 100) / 100;
  }
  function montantFacture(v) {
    if (v === '' || v === null || v === undefined) return '';
    var n = typeof v === 'number' ? v : parseFloat(String(v).replace(/\s/g, '').replace(',', '.'));
    if (!isFinite(n)) throw erreurUtilisateur('Montant invalide.');
    return Math.round(n * 100) / 100;
  }
  function nombreOuNull(v) { return typeof v === 'number' ? v : null; }
  function sansAccents(t) { return String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, ''); }

  /* ---------------------------------------------------------------- Lecture de tout */
  var RANGEES = [
    [ONGLETS.TRANSACTIONS, 'A2:I'], [ONGLETS.CATEGORIES, 'A2:E'], [ONGLETS.BUDGETS, 'A2:C'], [ONGLETS.FIXES, 'A2:I'],
    [ONGLETS.PARAMS, 'A2:B'], [ONGLETS.UTILISATEURS, 'A2:B'], [ONGLETS.FACTURES, 'A2:R'], [ONGLETS.PAIES, 'A2:V']
  ];
  var dernier = null;   /* dernières lignes lues (pour les contrôles de validation) */
  function nonVides(l) { return l.filter(function (r) { return texte(r[0]).trim() !== ''; }); }
  function lireTout() {
    return preparer().then(function () {
      var r = RANGEES.filter(function (x) { return CTX.onglets[x[0]] !== undefined; });
      return gapi('GET', SHEETS + '/' + idSheet() + '/values:batchGet?' + r.map(function (x) { return 'ranges=' + encodeURIComponent(plage(x[0], x[1])); }).join('&') + '&' + BRUT)
        .then(function (j) {
          var t = {};
          r.forEach(function (x, i) { t[x[0]] = nonVides(((j.valueRanges || [])[i] || {}).values || []); });
          RANGEES.forEach(function (x) { if (!t[x[0]]) t[x[0]] = []; });
          dernier = t;
          return t;
        });
    });
  }
  function utilisateur(t) {
    var c = Auth.compte() || {}, email = String(c.email || '').trim().toLowerCase();
    var u = t[ONGLETS.UTILISATEURS].filter(function (r) { return texte(r[0]).trim().toLowerCase() === email; })[0];
    if (!email || !u) throw erreur('Ce compte (' + (email || 'inconnu') + ') n’est pas autorisé. Ajoute-le dans l’onglet « Utilisateurs » du fichier Budget maison.', 'interdit');
    return { email: email, prenom: texte(u[1]) || email };
  }
  function factureVersObjet(r) {
    var v = function (col) { return r[col - 1]; };
    return {
      id: texte(v(COLF.ID)),
      ajouteeLe: typeof v(COLF.AJOUTEE) === 'number' ? dateTexte(v(COLF.AJOUTEE)) : '',
      source: texte(v(COLF.SOURCE)), fournisseur: texte(v(COLF.FOURNISSEUR)), numero: texte(v(COLF.NUMERO)),
      date: v(COLF.DATE) ? dateTexte(v(COLF.DATE)) : '', echeance: v(COLF.ECHEANCE) ? dateTexte(v(COLF.ECHEANCE)) : '',
      montant: nombreOuNull(v(COLF.MONTANT)), categorie: texte(v(COLF.CATEGORIE)), statut: texte(v(COLF.STATUT)) || 'À payer',
      payeeLe: v(COLF.PAYEE_LE) ? dateTexte(v(COLF.PAYEE_LE)) : '', mode: texte(v(COLF.MODE)), aVerifier: texte(v(COLF.VERIF)),
      lien: texte(v(COLF.LIEN)), transactionId: texte(v(COLF.TRANSACTION)), par: texte(v(COLF.PAR))
    };
  }
  function paieVersObjet(r) {
    var p = {
      id: texte(r[COLP.ID - 1]), periode: moisTexte(r[COLP.PERIODE - 1]), employeur: texte(r[COLP.EMPLOYEUR - 1]),
      aVerifier: texte(r[COLP.VERIF - 1]), lien: texte(r[COLP.LIEN - 1]), source: texte(r[COLP.SOURCE - 1])
    };
    Object.keys(CHAMPS_PAIE).forEach(function (k) { p[k] = nombreOuNull(r[CHAMPS_PAIE[k] - 1]); });
    return p;
  }
  function etatDepuis(t) {
    var u = utilisateur(t), params = {};
    t[ONGLETS.PARAMS].forEach(function (r) { params[texte(r[0]).trim()] = r[1]; });
    var transactions = t[ONGLETS.TRANSACTIONS].map(function (r) {
      return { id: texte(r[0]), date: dateTexte(r[1]), type: texte(r[2]), categorie: texte(r[3]), description: texte(r[4]),
        montant: Number(r[5]) || 0, saisiPar: texte(r[6]), origine: texte(r[8]) };
    }).filter(function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(x.date); });
    /* Saisies faites sans réseau, pas encore envoyées */
    attente().filter(function (a) { return (a.compte || 'commun') === compteCourant; }).forEach(function (a) {
      transactions.push({ id: a.id, date: a.date, type: a.type, categorie: a.categorie, description: a.description || a.categorie,
        montant: Number(a.montant) || 0, saisiPar: u.prenom, origine: 'Saisie', enAttente: true });
    });
    return {
      utilisateur: u.prenom,
      categories: t[ONGLETS.CATEGORIES].map(function (r) {
        return { nom: texte(r[0]), type: texte(r[1]), icone: texte(r[2]), ordre: Number(r[3]) || 0, active: estOui(r[4]) };
      }),
      budgets: t[ONGLETS.BUDGETS].map(function (r) { return { categorie: texte(r[0]), depuis: moisTexte(r[1]), montant: Number(r[2]) || 0 }; }),
      charges: t[ONGLETS.FIXES].map(function (r) {
        return { id: texte(r[0]), active: estOui(r[1]), jour: Number(r[2]) || 1, type: texte(r[3]), categorie: texte(r[4]),
          description: texte(r[5]), montant: Number(r[6]) || 0, dernierMois: moisTexte(r[7]), fin: moisTexte(r[8]) };
      }),
      transactions: transactions,
      factures: t[ONGLETS.FACTURES].map(factureVersObjet),
      paies: t[ONGLETS.PAIES].map(paieVersObjet),
      moteurFactures: !/A_REMPLACER/.test(C.SERVEUR),
      soldeInitial: Number(params['Solde initial']) || 0,
      dateSoldeInitial: params['Date du solde initial'] ? dateTexte(params['Date du solde initial']) : DATE_SOLDE_DEFAUT,
      aujourdHui: isoDe(new Date()),
      urlSheet: 'https://docs.google.com/spreadsheets/d/' + idSheet() + '/edit',
      email: u.email,
      compte: compteCourant,
      nomCompte: texte(params['Nom du compte'] || ''),
      ongletPaies: !!(CTX && CTX.onglets[ONGLETS.PAIES] !== undefined),
      iconeCompte: texte(params['Icône du compte'] || ''),
      /* ID du budget perso de la personne connectée (noté dans les Paramètres du commun) */
      persoId: compteCourant === 'commun' ? texte(params['Budget perso ' + u.email] || '') : ''
    };
  }

  /* ---------------------------------------------------------------- Contrôles (comme l'ancienne version) */
  function categoriesLues() { return (dernier && dernier[ONGLETS.CATEGORIES]) || []; }
  function validerTransaction(t) {
    if (!t) throw erreurUtilisateur('Saisie vide.');
    var type = t.type === 'Revenu' ? 'Revenu' : 'Dépense';
    var categorie = String(t.categorie || '').trim();
    var existe = categoriesLues().some(function (r) { return texte(r[0]) === categorie && texte(r[1]) === type; });
    if (!existe) throw erreurUtilisateur('Choisis une catégorie.');
    return {
      type: type, categorie: categorie,
      description: String(t.description || '').trim().slice(0, 100) || categorie,
      montant: montant(t.montant), date: String(t.date || ''), serie: serie(t.date)
    };
  }

  /* ---------------------------------------------------------------- Opérations (même nom que l'ancien serveur) */
  var OPS = {
    chargerEtat: function () { return null; },

    ajouterTransaction: function (t, u) {
      var v = validerTransaction(t);
      return ajouterLignes(ONGLETS.TRANSACTIONS, 'A:I', [[t.id || nouvelId('T'), v.serie, v.type, v.categorie, v.description, v.montant, u.prenom, serieMaintenant(), 'Saisie']]);
    },
    modifierTransaction: function (t) {
      var v = validerTransaction(t);
      return trouverLigne(ONGLETS.TRANSACTIONS, t.id).then(function (l) {
        return ecrirePlusieurs([{ range: plage(ONGLETS.TRANSACTIONS, 'B' + l + ':F' + l), values: [[v.serie, v.type, v.categorie, v.description, v.montant]] }]);
      });
    },
    supprimerTransaction: function (id) {
      return trouverLigne(ONGLETS.TRANSACTIONS, id).then(function (l) { return supprimerLigneNo(ONGLETS.TRANSACTIONS, l); });
    },

    /* Catégories & budgets */
    sauverCategorie: function (c) {
      var nom = String(c.nom || '').trim().slice(0, 40);
      if (!nom) throw erreurUtilisateur('Donne un nom à la catégorie.');
      var type = c.type === 'Revenu' ? 'Revenu' : 'Dépense';
      var icone = String(c.icone || '').trim().slice(0, 8) || (type === 'Revenu' ? '💰' : '📦');
      var budget = c.budget === '' || c.budget == null ? 0 : montantOuZero(c.budget);
      var ancien = String(c.ancienNom || '').trim();
      return lireValeurs(ONGLETS.CATEGORIES, 'A2:E').then(function (lignes) {
        if (lignes.some(function (r) { return texte(r[0]) === nom && texte(r[0]) !== ancien; })) throw erreurUtilisateur('Cette catégorie existe déjà.');
        if (ancien) {
          var i = -1;
          lignes.forEach(function (r, k) { if (i < 0 && texte(r[0]) === ancien) i = k; });
          if (i === -1) throw erreurUtilisateur('Catégorie introuvable.');
          return ecrirePlusieurs([
            { range: plage(ONGLETS.CATEGORIES, 'A' + (i + 2) + ':C' + (i + 2)), values: [[nom, type, icone]] },
            { range: plage(ONGLETS.CATEGORIES, 'E' + (i + 2)), values: [[true]] }
          ]).then(function () { return nom !== ancien ? renommerPartout(ancien, nom) : null; });
        }
        var ordre = lignes.reduce(function (m, r) { return Math.max(m, Number(r[3]) || 0); }, 0) + 1;
        var ligne = lignes.length + 2;
        return ajouterLignes(ONGLETS.CATEGORIES, 'A:E', [[nom, type, icone, ordre, true]])
          .then(function () { return majFeuille([caseACocher(ONGLETS.CATEGORIES, ligne, 5)]).catch(function () {}); });
      }).then(function () { return ecrireBudget(nom, budget); });
    },
    sauverBudget: function (nom, mt) { return ecrireBudget(String(nom), montantOuZero(mt)); },
    supprimerCategorie: function (nom) {
      return Promise.all([trouverLigne(ONGLETS.CATEGORIES, nom), lireValeurs(ONGLETS.TRANSACTIONS, 'D2:D'), lireValeurs(ONGLETS.FIXES, 'E2:E')]).then(function (r) {
        var utilisee = r[1].some(function (x) { return texte(x[0]) === nom; }) || r[2].some(function (x) { return texte(x[0]) === nom; });
        if (utilisee) return ecrirePlusieurs([{ range: plage(ONGLETS.CATEGORIES, 'E' + r[0]), values: [[false]] }]);   /* masquée */
        return supprimerLigneNo(ONGLETS.CATEGORIES, r[0]);
      });
    },

    /* Charges fixes (et paiements en plusieurs fois) */
    sauverCharge: function (c, u) {
      var v = validerTransaction({ type: c.type, categorie: c.categorie, description: c.description, montant: c.montant, date: isoDe(new Date()) });
      var jour = Math.min(31, Math.max(1, parseInt(c.jour, 10) || 1));
      var active = c.active !== false;
      var fin = String(c.fin || '').trim();
      if (fin && !/^\d{4}-\d{2}$/.test(fin)) throw erreurUtilisateur('Date de fin invalide.');
      if (c.id) {
        return trouverLigne(ONGLETS.FIXES, c.id).then(function (l) {
          return ecrirePlusieurs([
            { range: plage(ONGLETS.FIXES, 'B' + l + ':G' + l), values: [[active, jour, v.type, v.categorie, v.description, v.montant]] },
            { range: plage(ONGLETS.FIXES, 'I' + l), values: [[fin]] }
          ]);
        });
      }
      /* Nouvelle charge : si « ce mois-ci » et que le jour est passé, on ajoute l'opération tout de suite
         (le déclencheur quotidien s'occupe des mois suivants). */
      var maintenant = new Date(), mois = moisCourant();
      var dernierJour = new Date(maintenant.getFullYear(), maintenant.getMonth() + 1, 0).getDate();
      var jourEffectif = Math.min(jour, dernierJour);
      var ajouterMaintenant = c.ceMois && active && jourEffectif <= maintenant.getDate();
      var dernierMois = c.ceMois ? (ajouterMaintenant ? mois : '') : mois;
      var id = nouvelId('F');
      return lireValeurs(ONGLETS.FIXES, 'A2:A').then(function (ids) {
        var ligne = nonVides(ids).length + 2;
        return ajouterLignes(ONGLETS.FIXES, 'A:I', [[id, active, jour, v.type, v.categorie, v.description, v.montant, dernierMois, fin]])
          .then(function () { return majFeuille([caseACocher(ONGLETS.FIXES, ligne, 2)]).catch(function () {}); });
      }).then(function () {
        if (!ajouterMaintenant) return null;
        var date = mois + '-' + deux(jourEffectif);
        return ajouterLignes(ONGLETS.TRANSACTIONS, 'A:I', [[nouvelId('T'), serie(date), v.type, v.categorie, v.description, v.montant,
          'Automatique', serieMaintenant(), fin ? 'Échéance' : 'Charge fixe']]);
      });
    },
    supprimerCharge: function (id) {
      return trouverLigne(ONGLETS.FIXES, id).then(function (l) { return supprimerLigneNo(ONGLETS.FIXES, l); });
    },

    /* Solde de départ */
    sauverParametres: function (p) {
      var solde = parseFloat(String(p.soldeInitial).replace(/\s/g, '').replace(',', '.'));
      if (!isFinite(solde)) throw erreurUtilisateur('Solde invalide.');
      var date = serie(p.dateSoldeInitial);
      return ecrireParam('Solde initial', Math.round(solde * 100) / 100).then(function () { return ecrireParam('Date du solde initial', date); });
    },

    /* Nom et icône du compte (écran de choix, en-tête) */
    sauverCompte: function (c) {
      var nom = String(c.nom || '').trim().slice(0, 30), icone = String(c.icone || '').trim().slice(0, 8);
      if (!nom) throw erreurUtilisateur('Donne un nom au compte.');
      return ecrireParam('Nom du compte', nom).then(function () { return ecrireParam('Icône du compte', icone); });
    },

    /* Factures */
    modifierFacture: function (f) {
      var fournisseur = String(f.fournisseur || '').trim().slice(0, 60);
      if (!fournisseur) throw erreurUtilisateur('Indique le fournisseur.');
      var categorie = String(f.categorie || '').trim();
      if (categorie && !categoriesLues().some(function (r) { return texte(r[0]) === categorie; })) throw erreurUtilisateur('Catégorie inconnue.');
      var mt = montantFacture(f.montant);
      var statut = f.statut === 'Prélèvement' ? 'Prélèvement' : null;
      return trouverLigne(ONGLETS.FACTURES, f.id).then(function (l) {
        return lireValeurs(ONGLETS.FACTURES, 'A' + l + ':R' + l).then(function (lu) {
          var r = lu[0] || [];
          var statutActuel = texte(r[COLF.STATUT - 1]);
          var data = [
            { range: plage(ONGLETS.FACTURES, 'D' + l + ':I' + l), values: [[fournisseur, String(f.numero || '').trim().slice(0, 40),
              f.date ? serie(f.date) : '', f.echeance ? serie(f.echeance) : '', mt, categorie]] },
            { range: plage(ONGLETS.FACTURES, 'L' + l + ':M' + l), values: [[String(f.mode || ''), '']] }
          ];
          if (statut && statutActuel !== 'Payée') data.push({ range: plage(ONGLETS.FACTURES, 'J' + l), values: [[statut]] });
          if (!statut && statutActuel === 'Prélèvement' && f.statut === 'À payer') data.push({ range: plage(ONGLETS.FACTURES, 'J' + l), values: [['À payer']] });
          return ecrirePlusieurs(data).then(function () {
            return categorie ? memoriserFournisseur(fournisseur, categorie) : null;
          }).then(function () {
            /* Dépense déjà créée dans le budget → mise à jour aussi */
            var tid = texte(r[COLF.TRANSACTION - 1]);
            if (!tid || !categorie || typeof mt !== 'number' || !(mt > 0)) return null;
            return trouverLigne(ONGLETS.TRANSACTIONS, tid).then(function (lt) {
              return ecrirePlusieurs([{ range: plage(ONGLETS.TRANSACTIONS, 'D' + lt + ':F' + lt), values: [[categorie, libelleFacture(fournisseur, f.numero), mt]] }]);
            }, function () { return null; });
          });
        });
      });
    },
    marquerPayee: function (id, datePaiement, creerDepense, u) {
      var date = serie(datePaiement);
      return trouverLigne(ONGLETS.FACTURES, id).then(function (l) {
        return lireValeurs(ONGLETS.FACTURES, 'A' + l + ':R' + l).then(function (lu) {
          var r = lu[0] || [];
          if (texte(r[COLF.STATUT - 1]) === 'Payée') throw erreurUtilisateur('Cette facture est déjà marquée payée.');
          var tid = '', suite = Promise.resolve();
          if (creerDepense) {
            var categorie = texte(r[COLF.CATEGORIE - 1]), mt = r[COLF.MONTANT - 1];
            var ok = categoriesLues().some(function (c) { return texte(c[0]) === categorie && texte(c[1]) === 'Dépense'; });
            if (!ok) throw erreurUtilisateur('Choisis d’abord une catégorie de dépense pour cette facture.');
            if (!(typeof mt === 'number' && mt > 0)) throw erreurUtilisateur('Le montant de la facture est manquant.');
            tid = nouvelId('T');
            suite = ajouterLignes(ONGLETS.TRANSACTIONS, 'A:I', [[tid, date, 'Dépense', categorie, libelleFacture(r[COLF.FOURNISSEUR - 1], r[COLF.NUMERO - 1]), mt,
              u.prenom, serieMaintenant(), 'Facture']]);
          }
          return suite.then(function () {
            return ecrirePlusieurs([
              { range: plage(ONGLETS.FACTURES, 'J' + l + ':K' + l), values: [['Payée', date]] },
              { range: plage(ONGLETS.FACTURES, 'Q' + l), values: [[tid]] }
            ]);
          });
        });
      });
    },
    annulerPaiement: function (id) {
      return trouverLigne(ONGLETS.FACTURES, id).then(function (l) {
        return lireValeurs(ONGLETS.FACTURES, 'Q' + l).then(function (lu) {
          return supprimerTransactionLiee(texte((lu[0] || [])[0]));
        }).then(function () { return trouverLigne(ONGLETS.FACTURES, id); }).then(function (l2) {
          return ecrirePlusieurs([
            { range: plage(ONGLETS.FACTURES, 'J' + l2 + ':K' + l2), values: [['À payer', '']] },
            { range: plage(ONGLETS.FACTURES, 'Q' + l2), values: [['']] }
          ]);
        });
      });
    },
    supprimerFacture: function (id) {
      return trouverLigne(ONGLETS.FACTURES, id).then(function (l) {
        return lireValeurs(ONGLETS.FACTURES, 'Q' + l).then(function (lu) { return supprimerTransactionLiee(texte((lu[0] || [])[0])); })
          .then(function () { return trouverLigne(ONGLETS.FACTURES, id); })
          .then(function (l2) { return supprimerLigneNo(ONGLETS.FACTURES, l2); });
      });
    },
    envoyerPhotoFacture: function (fichier) { return envoyerFichier('photo', fichier, true); },
    envoyerBulletin: function (fichier) { return envoyerFichier('bulletin', fichier, false); },
    lancerSynchroFactures: function () { return Auth.jeton().then(function (t) { return serveur({ action: 'moteur', access: t, quoi: 'synchro' }); }); },

    /* Paies */
    modifierPaie: function (p) {
      var periode = String(p.periode || '').trim();
      if (!/^\d{4}-\d{2}$/.test(periode)) throw erreurUtilisateur('Période invalide (format AAAA-MM).');
      var employeur = String(p.employeur || '').trim().slice(0, 60);
      if (!employeur) throw erreurUtilisateur('Indique l’employeur.');
      var valeurs = {};
      Object.keys(CHAMPS_PAIE).forEach(function (k) {
        var v = p[k];
        var n = v === '' || v === null || v === undefined ? '' : parseFloat(String(v).replace(/\s/g, '').replace(',', '.'));
        if (n !== '' && !isFinite(n)) throw erreurUtilisateur('Valeur invalide : ' + k);
        valeurs[k] = n === '' ? '' : Math.round(n * 100) / 100;
      });
      return trouverLigne(ONGLETS.PAIES, p.id).then(function (l) {
        var data = [{ range: plage(ONGLETS.PAIES, 'C' + l + ':D' + l), values: [[periode, employeur]] },
                    { range: plage(ONGLETS.PAIES, colonne(COLP.VERIF) + l), values: [['']] }];
        Object.keys(CHAMPS_PAIE).forEach(function (k) { data.push({ range: plage(ONGLETS.PAIES, colonne(CHAMPS_PAIE[k]) + l), values: [[valeurs[k]]] }); });
        return ecrirePlusieurs(data);
      });
    },
    supprimerPaie: function (id) {
      return trouverLigne(ONGLETS.PAIES, id).then(function (l) { return supprimerLigneNo(ONGLETS.PAIES, l); });
    }
  };

  function ecrireBudget(categorie, mt) {
    var mois = moisCourant();
    return lireValeurs(ONGLETS.BUDGETS, 'A2:C').then(function (lignes) {
      var i = -1;
      lignes.forEach(function (r, k) { if (i < 0 && texte(r[0]) === categorie && moisTexte(r[1]) === mois) i = k; });
      if (i !== -1) return ecrirePlusieurs([{ range: plage(ONGLETS.BUDGETS, 'C' + (i + 2)), values: [[mt]] }]);
      return ajouterLignes(ONGLETS.BUDGETS, 'A:C', [[categorie, mois, mt]]);
    });
  }
  function renommerPartout(ancien, nouveau) {
    var cibles = [[ONGLETS.TRANSACTIONS, 'D'], [ONGLETS.BUDGETS, 'A'], [ONGLETS.FIXES, 'E']];
    return Promise.all(cibles.map(function (x) { return lireValeurs(x[0], x[1] + '2:' + x[1]); })).then(function (res) {
      var data = [];
      res.forEach(function (valeurs, k) {
        var change = false;
        valeurs.forEach(function (v) { if (texte(v[0]) === ancien) { v[0] = nouveau; change = true; } });
        if (change) data.push({ range: plage(cibles[k][0], cibles[k][1] + '2:' + cibles[k][1] + (valeurs.length + 1)), values: valeurs.map(function (v) { return [v[0] === undefined ? '' : v[0]]; }) });
      });
      return data.length ? ecrirePlusieurs(data) : null;
    });
  }
  function ecrireParam(nom, valeur) {
    return lireValeurs(ONGLETS.PARAMS, 'A2:B').then(function (lignes) {
      var i = -1;
      lignes.forEach(function (r, k) { if (i < 0 && texte(r[0]).trim() === nom) i = k; });
      if (i === -1) return ajouterLignes(ONGLETS.PARAMS, 'A:B', [[nom, valeur]]);
      return ecrirePlusieurs([{ range: plage(ONGLETS.PARAMS, 'A' + (i + 2) + ':B' + (i + 2)), values: [[nom, valeur]] }]);
    });
  }
  function memoriserFournisseur(fournisseur, categorie) {
    return lireValeurs(ONGLETS.FOURNISSEURS, 'A2:B').then(function (lignes) {
      var i = -1;
      lignes.forEach(function (r, k) { if (i < 0 && sansAccents(r[0]) === sansAccents(fournisseur)) i = k; });
      if (i === -1) return ajouterLignes(ONGLETS.FOURNISSEURS, 'A:B', [[fournisseur, categorie]]);
      if (texte(lignes[i][1]) !== categorie) return ecrirePlusieurs([{ range: plage(ONGLETS.FOURNISSEURS, 'B' + (i + 2)), values: [[categorie]] }]);
      return null;
    }).catch(function () { return null; });
  }
  function supprimerTransactionLiee(tid) {
    if (!tid) return Promise.resolve();
    return trouverLigne(ONGLETS.TRANSACTIONS, tid).then(function (l) { return supprimerLigneNo(ONGLETS.TRANSACTIONS, l); }, function () { return null; });
  }
  function libelleFacture(fournisseur, numero) { return ('Facture ' + texte(fournisseur) + (numero ? ' n° ' + numero : '')).slice(0, 100); }
  function envoyerFichier(quoi, fichier, photoOk) {
    if (!fichier || !fichier.data) return Promise.reject(erreurUtilisateur('Fichier vide.'));
    if (!/^(application\/pdf|image\/(jpeg|png))$/.test(String(fichier.mimeType))) return Promise.reject(erreurUtilisateur(photoOk ? 'Photo (JPEG/PNG) ou PDF uniquement.' : 'PDF ou photo uniquement.'));
    if (fichier.data.length > 14 * 1024 * 1024) return Promise.reject(erreurUtilisateur('Fichier trop lourd (10 Mo maximum).'));
    return Auth.jeton().then(function (t) { return serveur({ action: 'moteur', access: t, quoi: quoi, data: fichier.data, mimeType: fichier.mimeType }); });
  }

  /* ---------------------------------------------------------------- Saisies hors ligne */
  function attente() { return lire('attente', []) || []; }
  function mettreEnAttente(t) {
    var l = attente();
    t.id = t.id || nouvelId('T');
    l.push(t); ecrire('attente', l);
    return t;
  }
  var envoiEnCours = null, refusees = [];
  function envoyerAttente(u) {
    if (envoiEnCours) return envoiEnCours;
    /* Déjà dans le Sheet (réponse perdue la fois d'avant) → on ne l'envoie pas deux fois */
    var deja = {};
    ((dernier && dernier[ONGLETS.TRANSACTIONS]) || []).forEach(function (r) { deja[texte(r[0])] = true; });
    function retirer(id) { ecrire('attente', attente().filter(function (x) { return x.id !== id; })); }
    function suivant() {
      var l = attente();
      var t = l.filter(function (x) { return (x.compte || 'commun') === compteCourant; })[0];
      if (!t) return Promise.resolve(true);
      if (deja[t.id]) { retirer(t.id); return suivant(); }
      return Promise.resolve().then(function () { return OPS.ajouterTransaction(t, u); }).then(function () {
        retirer(t.id); deja[t.id] = true;
        return suivant();
      }, function (e) {
        if (!e.utilisateur) throw e;
        /* saisie refusée (catégorie supprimée entre-temps…) : on la retire pour ne pas bloquer les autres */
        refusees.push((t.description || t.categorie) + ' (' + t.montant + ' €) : ' + e.message);
        retirer(t.id);
        return suivant();
      });
    }
    envoiEnCours = suivant().then(function (r) { envoiEnCours = null; return r; }, function (e) { envoiEnCours = null; throw e; });
    return envoiEnCours;
  }

  /* ---------------------------------------------------------------- Ce que voit l'interface
     executer(nom, args) : fait l'opération puis relit tout, comme l'ancien serveur ({ ok, etat }) */
  var compteCourant = 'commun';
  function executer(nom, args, compte) {
    if (!OPS[nom]) return Promise.reject(erreur('Opération inconnue : ' + nom));
    compte = compte === 'perso' ? 'perso' : 'commun';
    return enFile(compte, function () {
      compteCourant = compte;
      var u;
      return lireTout().then(function (t) {
        u = utilisateur(t);
        return envoyerAttente(u).catch(function (e) { if (e.code === 'connexion' || e.reseau) throw e; });
      }).then(function () {
        /* Le perso n'a pas de déclencheur Apps Script : ses charges fixes sont ajoutées à l'ouverture */
        return compte === 'perso' ? genererChargesFixes() : null;
      }).then(function () {
        return OPS[nom].apply(null, (args || []).concat([u]));
      }).then(function (res) { return lireTout().then(function (t) { return [t, res]; }); }).then(function (x) {
        var etat = etatDepuis(x[0]);
        if (x[1] && x[1].persoId) etat.persoId = x[1].persoId;
        ecrire(compte === 'perso' ? 'cache.perso' : 'cache', etat);
        if (refusees.length) { etat.refusees = refusees; refusees = []; }
        return etat;
      });
    });
  }

  /* Même règle que l'ancien script : charges actives, jour arrivé, pas encore faites ce mois-ci, pas terminées */
  function genererChargesFixes() {
    return lireValeurs(ONGLETS.FIXES, 'A2:I').then(function (lignes) {
      var d = new Date(), mois = moisCourant(), jourCourant = d.getDate();
      var dernierJour = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      var nouvelles = [], marques = [];
      lignes.forEach(function (r, i) {
        if (!texte(r[0]) || !estOui(r[1])) return;
        if (moisTexte(r[7]) >= mois) return;
        var fin = moisTexte(r[8]);
        if (fin && mois > fin) return;
        var jour = Math.min(Math.max(1, Number(r[2]) || 1), dernierJour);
        if (jourCourant < jour) return;
        nouvelles.push([nouvelId('T'), serie(mois + '-' + deux(jour)), texte(r[3]), texte(r[4]), texte(r[5]), Number(r[6]) || 0,
          'Automatique', serieMaintenant(), fin ? 'Échéance' : 'Charge fixe']);
        marques.push({ range: plage(ONGLETS.FIXES, 'H' + (i + 2)), values: [[mois]] });
      });
      if (!nouvelles.length) return null;
      return ajouterLignes(ONGLETS.TRANSACTIONS, 'A:I', nouvelles).then(function () { return ecrirePlusieurs(marques); });
    });
  }

  /* ---------------------------------------------------------------- Budget perso : création */
  var CATEGORIES_PERSO = [['⛽', 'Carburant'], ['🍽️', 'Restaurants'], ['🎮', 'Loisirs'], ['👕', 'Shopping'], ['📱', 'Abonnements'],
    ['🎁', 'Cadeaux'], ['📦', 'Divers']];
  OPS.creerPerso = function (u) {
    var c = Auth.compte() || {}, email = String(c.email || u.email).toLowerCase(), commun = courant;
    var titres = [ONGLETS.TRANSACTIONS, ONGLETS.CATEGORIES, ONGLETS.BUDGETS, ONGLETS.FIXES, ONGLETS.PARAMS, ONGLETS.UTILISATEURS];
    var id;
    return gapi('POST', SHEETS, { properties: { title: 'Budget perso – ' + u.prenom, locale: 'fr_FR' },
      sheets: titres.map(function (t, i) { return { properties: { title: t, index: i } }; }) }).then(function (j) {
      id = j.spreadsheetId;
      courant = id; CTX = null;
      var cats = CATEGORIES_PERSO.map(function (x, i) { return [x[1], 'Dépense', x[0], i + 1, true]; }).concat([['Autres revenus', 'Revenu', '💶', CATEGORIES_PERSO.length + 1, true]]);
      return ecrirePlusieurs([
        { range: plage(ONGLETS.TRANSACTIONS, 'A1:I1'), values: [['ID', 'Date', 'Type', 'Catégorie', 'Description', 'Montant', 'Saisi par', 'Saisi le', 'Origine']] },
        { range: plage(ONGLETS.CATEGORIES, 'A1:E' + (cats.length + 1)), values: [['Catégorie', 'Type', 'Icône', 'Ordre', 'Active']].concat(cats) },
        { range: plage(ONGLETS.BUDGETS, 'A1:C1'), values: [['Catégorie', 'À partir de', 'Montant']] },
        { range: plage(ONGLETS.FIXES, 'A1:I1'), values: [['ID', 'Active', 'Jour', 'Type', 'Catégorie', 'Description', 'Montant', 'Dernier mois généré', 'Fin']] },
        { range: plage(ONGLETS.PARAMS, 'A1:B3'), values: [['Paramètre', 'Valeur'], ['Solde initial', 0], ['Date du solde initial', serie(isoDe(new Date()))]] },
        { range: plage(ONGLETS.UTILISATEURS, 'A1:B2'), values: [['Email', 'Prénom'], [email, u.prenom]] }
      ]).then(function () {
        var reqs = [];
        cats.forEach(function (x, i) { reqs.push(caseACocher(ONGLETS.CATEGORIES, i + 2, 5)); });
        reqs.push({ repeatCell: { range: { sheetId: CTX.onglets[ONGLETS.PARAMS], startRowIndex: 2, endRowIndex: 3, startColumnIndex: 1, endColumnIndex: 2 },
          cell: { userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd/mm/yyyy' } } }, fields: 'userEnteredFormat.numberFormat' } });
        return majFeuille(reqs).catch(function () {});
      });
    }).then(function () {
      courant = commun; CTX = CTXS[commun] || null;
      return ecrireParam('Budget perso ' + email, id);
    }).then(function () {
      ecrire('perso', { email: email, id: id });
      return { persoId: id };
    });
  };

  /* ---------------------------------------------------------------- Virement entre les deux comptes
     Une dépense « Virement vers … » d'un côté, un revenu « Virement depuis … » de l'autre (ou deux charges fixes). */
  var NOMS_COMPTES = { commun: 'le commun', perso: 'le perso' };
  function cotéVirement(compte, type, categorie, v) {
    return enFile(compte, function () {
      compteCourant = compte;
      var u;
      return lireTout().then(function (t) {
        u = utilisateur(t);
        var existe = t[ONGLETS.CATEGORIES].filter(function (r) { return texte(r[0]) === categorie; })[0];
        if (existe && texte(existe[1]) !== type) throw erreurUtilisateur('La catégorie « ' + categorie + ' » existe déjà avec un autre type.');
        if (existe && !estOui(existe[4])) {
          return trouverLigne(ONGLETS.CATEGORIES, categorie).then(function (l) { return ecrirePlusieurs([{ range: plage(ONGLETS.CATEGORIES, 'E' + l), values: [[true]] }]); });
        }
        return existe ? null : OPS.sauverCategorie({ nom: categorie, type: type, icone: '🔁', budget: 0 });
      }).then(function () {
        /* virement mensuel : le budget (ou le revenu prévu) de la catégorie = son montant */
        return v.mensuel ? OPS.sauverBudget(categorie, v.montant) : null;
      }).then(function () { return lireTout(); }).then(function () {
        var desc = v.description || categorie;
        if (v.mensuel) return OPS.sauverCharge({ description: desc, type: type, categorie: categorie, montant: v.montant, jour: Number(String(v.date).slice(8, 10)) || 1, active: true, ceMois: true, fin: '' }, u);
        return OPS.ajouterTransaction({ type: type, categorie: categorie, montant: v.montant, description: desc, date: v.date }, u);
      }).then(function () { return lireTout(); }).then(function (t) {
        var etat = etatDepuis(t);
        ecrire(compte === 'perso' ? 'cache.perso' : 'cache', etat);
        return etat;
      });
    });
  }
  function virement(v) {
    var de = v.de === 'perso' ? 'perso' : 'commun', vers = de === 'perso' ? 'commun' : 'perso';
    try { idDe('perso'); } catch (e) { return Promise.reject(e); }
    if (!(Number(v.montant) > 0)) return Promise.reject(erreurUtilisateur('Indique un montant.'));
    var res = {};
    return cotéVirement(de, 'Dépense', 'Virement vers ' + NOMS_COMPTES[vers].replace('le ', ''), v).then(function (e) {
      res[de] = e;
      return cotéVirement(vers, 'Revenu', 'Virement depuis ' + NOMS_COMPTES[de].replace('le ', ''), v);
    }).then(function (e) { res[vers] = e; return res; });
  }

  window.Donnees = {
    Auth: Auth,
    pret: !/A_REMPLACER/.test(C.CLIENT_ID + C.SERVEUR + C.SHEET_ID),
    executer: executer,
    /* photo de facture / bulletin : envoi seul, sans relire tout le Sheet à chaque fichier */
    envoyerFichier: function (nom, f) { return OPS[nom](f); },
    lireCache: function (compte) { return lire(compte === 'perso' ? 'cache.perso' : 'cache', null); },
    ecrireCache: function (e, compte) { ecrire(compte === 'perso' ? 'cache.perso' : 'cache', e); },
    virement: virement,
    /* budget perso de la personne connectée : connu par les Paramètres du commun */
    definirPerso: function (id) { var c = Auth.compte() || {}; if (id) ecrire('perso', { email: c.email, id: id }); else ecrire('perso', null); },
    aPerso: function () { try { idDe('perso'); return true; } catch (e) { return false; } },
    mettreEnAttente: mettreEnAttente,
    sheetCommun: C.SHEET_ID,
    attente: function () { return attente().length; },
    nouvelId: nouvelId,
    memoire: { lire: lire, ecrire: ecrire }
  };
})();
