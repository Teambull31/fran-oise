/* =========================================================
   Couture & Fil — connexion à l'espace de Françoise

   Un seul mot de passe pour « Modifier » et « Commandes », vérifié
   par le serveur (api/commandes-connexion.js). Le serveur pose alors
   un cookie de session que le JavaScript ne peut pas lire : c'est
   lui, et lui seul, qui donne le droit de publier (api/publier.js).

   Le repère gardé ici dans le navigateur (« cette personne s'est
   déjà connectée sur cet appareil ») ne protège rien : il permet
   d'ouvrir la page tout de suite, même sans réseau. Quelqu'un qui le
   fabriquerait verrait un formulaire rempli de textes déjà publics,
   sans pouvoir rien envoyer.
   ========================================================= */
(function () {
  'use strict';

  var CLE = 'couture-fil:admin';
  // Avant, un jeton GitHub était gardé dans le navigateur pour publier.
  // Il ne sert plus : on l'efface des appareils où il traîne encore.
  var ANCIEN_JETON = 'couture-fil:code';

  var SANS_RESEAU = 'Pas de connexion internet. Réessayez dans un moment.';

  try {
    localStorage.removeItem(ANCIEN_JETON);
  } catch (erreur) {
    /* stockage indisponible : rien à effacer */
  }

  /**
   * La copie du site sur GitHub Pages n'a pas de serveur : aucune
   * connexion n'y est possible, il faut aller sur l'adresse officielle.
   */
  function estUneCopie() {
    return /\.github\.io$/.test(window.location.hostname);
  }

  function estAdmin() {
    try {
      return localStorage.getItem(CLE) === '1';
    } catch (erreur) {
      return false;
    }
  }

  function retenir() {
    try {
      localStorage.setItem(CLE, '1');
    } catch (erreur) {
      /* l'accès restera valable le temps de la session */
    }
  }

  function oublier() {
    try {
      localStorage.removeItem(CLE);
    } catch (erreur) {
      /* sans importance */
    }
  }

  /**
   * Appelle le serveur et renvoie { statut, donnees }. Échoue avec une
   * phrase affichable quand il n'y a pas de réseau, ou quand la réponse
   * ne vient pas de nos fonctions (page d'erreur de l'hébergeur).
   */
  function appeler(adresse, corps) {
    var options = { credentials: 'same-origin', cache: 'no-store' };
    if (corps) {
      options.method = 'POST';
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(corps);
    }

    return fetch(adresse, options).then(
      function (reponse) {
        return reponse.json().then(
          function (donnees) {
            return { statut: reponse.status, donnees: donnees || {} };
          },
          function () {
            throw new Error('Le site ne répond pas comme prévu. Réessayez dans quelques minutes.');
          }
        );
      },
      function () {
        throw new Error(SANS_RESEAU);
      }
    );
  }

  /** Échoue avec une phrase affichable si le mot de passe est refusé. */
  function connecter(motDePasse) {
    return appeler('/api/commandes-connexion', { motDePasse: motDePasse }).then(function (reponse) {
      if (reponse.statut !== 200) {
        throw new Error(reponse.donnees.erreur || 'Connexion refusée.');
      }
      retenir();
    });
  }

  /**
   * Où en est la connexion : { etat, prete }.
   *   etat    « ouverte », « fermee », ou « inconnue » (hors ligne, panne)
   *   prete   false seulement si le serveur dit que la publication
   *           n'est pas réglée
   */
  function etatSession() {
    return appeler('/api/publier').then(
      function (reponse) {
        if (reponse.statut === 200) {
          retenir();
          return { etat: 'ouverte', prete: reponse.donnees.prete !== false };
        }
        return { etat: reponse.statut === 401 ? 'fermee' : 'inconnue', prete: true };
      },
      function () {
        return { etat: 'inconnue', prete: true };
      }
    );
  }

  /** Échoue sans réseau : seul le serveur peut effacer le cookie. */
  function seDeconnecter() {
    return appeler('/api/commandes-deconnexion', {}).then(function (reponse) {
      if (reponse.statut !== 200) throw new Error('La déconnexion n’a pas fonctionné. Réessayez.');
      oublier();
    });
  }

  window.AdminGate = {
    appeler: appeler,
    connecter: connecter,
    estAdmin: estAdmin,
    estUneCopie: estUneCopie,
    etatSession: etatSession,
    seDeconnecter: seDeconnecter
  };
})();
