/* =========================================================
   Couture & Fil — fonctionnement hors connexion

   Ce fichier permet à l'application installée de s'ouvrir même
   sans réseau, et d'afficher tout de suite les photos déjà vues.

   Deux stratégies, volontairement différentes :
     - les textes (contenu.txt, pages) : le réseau d'abord, pour
       ne jamais afficher un prix périmé quand la connexion est là ;
     - les images, styles et scripts : le cache d'abord, car ils
       ne changent qu'à une nouvelle version.
   ========================================================= */

// À changer à chaque mise en ligne d'une nouvelle version du site.
var VERSION = 'couture-fil-v31';

// Adresses sans « .html » : vercel.json active cleanUrls, donc
// « ./cgv.html » répond par une redirection (308). cache.add() la suit
// et range alors une réponse marquée « redirigée », qu'un navigateur
// refuse de servir telle quelle à une navigation — la page restait
// blanche hors connexion. L'adresse propre évite tout ce détour.
var ESSENTIELS = [
  './',
  './modifier',
  './commandes',
  './merci',
  './mentions-legales',
  './cgv',
  './contenu.txt',
  './manifest.webmanifest',
  './assets/css/styles.css',
  './assets/js/connexion.js',
  './assets/js/app.js',
  './assets/js/content.js',
  './assets/js/contenu.js',
  './assets/js/contenu-format.js',
  './assets/js/legal.js',
  './assets/js/analytics.js',
  './assets/img/logo.png',
  './assets/img/icone-192.png'
];

self.addEventListener('install', function (evenement) {
  evenement.waitUntil(
    caches.open(VERSION).then(function (cache) {
      // Une image manquante ne doit pas faire échouer l'installation.
      return Promise.all(
        ESSENTIELS.map(function (adresse) {
          return cache.add(adresse).catch(function () {
            return null;
          });
        })
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', function (evenement) {
  evenement.waitUntil(
    caches.keys().then(function (noms) {
      return Promise.all(
        noms.map(function (nom) {
          return nom === VERSION ? null : caches.delete(nom);
        })
      );
    })
  );
  self.clients.claim();
});

/**
 * Ne garde que les réponses réussies.
 *
 * `fetch` ne signale pas une erreur quand le serveur répond « 502 » ou
 * « 404 » : la promesse aboutit avec cette réponse-là. Sans ce contrôle,
 * une panne passagère de l'hébergeur remplacerait dans le cache la
 * dernière bonne version de contenu.txt par sa page d'erreur — et c'est
 * elle que la visiteuse verrait ensuite hors connexion, alors que le
 * cache est justement là pour éviter ça.
 */
function garderSiValide(requete, reponse) {
  if (!reponse || !reponse.ok) return;
  var copie = reponse.clone();
  caches.open(VERSION).then(function (cache) {
    return cache.put(requete, copie);
  }).catch(function () {
    /* cache plein ou réponse non stockable : tant pis, on sert le réseau */
  });
}

/** Le réseau d'abord ; le cache seulement s'il ne répond pas. */
function reseauDAbord(requete) {
  return fetch(requete)
    .then(function (reponse) {
      garderSiValide(requete, reponse);
      return reponse;
    })
    .catch(function () {
      return caches.match(requete).then(function (garde) {
        return garde || caches.match('./');
      });
    });
}

/** Le cache d'abord ; on rafraîchit en arrière-plan. */
function cacheDAbord(requete) {
  return caches.match(requete).then(function (garde) {
    var reseau = fetch(requete)
      .then(function (reponse) {
        garderSiValide(requete, reponse);
        return reponse;
      })
      .catch(function () {
        return garde;
      });
    return garde || reseau;
  });
}

self.addEventListener('fetch', function (evenement) {
  var requete = evenement.request;
  if (requete.method !== 'GET') return;

  var adresse = new URL(requete.url);
  // On ne touche ni aux autres domaines ni à l'API (paiement, commandes) :
  // avant, seules des requêtes POST y passaient, exclues juste au-dessus ;
  // /api/commandes (GET) a besoin de cette exclusion explicite pour ne
  // jamais mettre en cache des données de commandes.
  if (adresse.origin !== self.location.origin) return;
  if (adresse.pathname.indexOf('/api/') === 0) return;

  var texte =
    requete.mode === 'navigate' ||
    /\.(?:html|txt|webmanifest)$/.test(adresse.pathname);

  evenement.respondWith(texte ? reseauDAbord(requete) : cacheDAbord(requete));
});
