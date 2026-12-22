/* =========================================================
   Couture & Fil — publication depuis la page « Modifier »

   Françoise clique sur « Publier maintenant » : la page envoie
   ses textes et ses photos ici, et c'est cette fonction qui les
   écrit dans le dépôt GitHub. La clé GitHub reste sur le serveur :
   personne n'a plus à la coller dans un navigateur.

   Ce qu'elle refuse, même à une session valide :
     - tout fichier autre que contenu.txt et les photos .jpg de
       assets/img/ — le code du site, celui du paiement surtout,
       ne peut pas être modifié par ici ;
     - un contenu vide ou illisible, qui effacerait le site.

   Réglage nécessaire (dans Vercel, Project Settings → Environment
   Variables, jamais dans ce fichier ni dans le dépôt) :
     - GITHUB_JETON   jeton GitHub limité à ce dépôt, avec le seul
                      droit « Contents : Read and write »

   Trois appels possibles :
     GET                              session ouverte ? publication réglée ?
     POST { photo: { nom, donnees } } dépose une photo, renvoie son empreinte
     POST { contenu, photos }         publie le tout en un seul commit

   Les photos arrivent une par une parce que Vercel refuse les
   envois de plus de 4,5 Mo. Le commit, lui, est unique : le site
   n'est reconstruit qu'une fois, et ne se retrouve jamais à moitié
   à jour (des textes sans leurs photos, par exemple).
   ========================================================= */

var Session = require('./_session.js');
var Format = require('../assets/js/contenu-format.js');

var DEPOT = 'Teambull31/fran-oise';
var BRANCHE_EN_LIGNE = 'main';
var DOSSIER_PHOTOS = 'assets/img/';

var TAILLE_MAX_CONTENU = 200 * 1000; // caractères ; le fichier actuel en fait 7 000.
var TAILLE_MAX_PHOTO = 3 * 1000 * 1000; // octets ; la page les réduit à 200 Ko environ.
var MAX_PHOTOS = 60;
var MAX_ESSAIS = 3;

/**
 * Où écrire. Le site en ligne publie sur main ; une préversion Vercel
 * publie sur sa propre branche, pour qu'un essai ne modifie jamais le
 * vrai site. En cas de doute (développement local), nulle part.
 */
function brancheCible() {
  if (process.env.VERCEL_ENV === 'production') return BRANCHE_EN_LIGNE;
  var branche = process.env.VERCEL_GIT_COMMIT_REF || '';
  return branche === BRANCHE_EN_LIGNE ? '' : branche;
}

/** Une erreur dont le message est destiné à Françoise. */
function erreurPourElle(statut, message) {
  var erreur = new Error(message);
  erreur.reponse = statut;
  return erreur;
}

async function github(methode, chemin, corps) {
  var reponse = await fetch('https://api.github.com/repos/' + DEPOT + '/git/' + chemin, {
    method: methode,
    headers: {
      Authorization: 'Bearer ' + process.env.GITHUB_JETON,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'couture-fil',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    body: corps ? JSON.stringify(corps) : undefined
  });

  if (!reponse.ok) {
    var erreur = new Error('GitHub ' + methode + ' ' + chemin + ' : ' + reponse.status);
    erreur.github = reponse.status;
    throw erreur;
  }
  return reponse.json();
}

/* ----- photos ----- */

/**
 * Le nom fabriqué par la page (lettres, chiffres, tirets, .jpg) et rien
 * d'autre : ni dossier ni « .. », donc aucun moyen de sortir de
 * assets/img/.
 */
function nomDePhotoValide(nom) {
  return typeof nom === 'string' && nom.length <= 120 && /^[a-z0-9]+(?:-[a-z0-9]+)*\.jpg$/.test(nom);
}

async function deposerPhoto(photo) {
  if (!nomDePhotoValide(photo.nom)) {
    throw erreurPourElle(400, 'Le nom de cette photo n’est pas accepté. Choisissez-la de nouveau.');
  }

  var octets = Buffer.from(String(photo.donnees || ''), 'base64');
  if (octets.length > TAILLE_MAX_PHOTO) {
    throw erreurPourElle(413, 'La photo « ' + photo.nom + ' » est trop lourde.');
  }
  // Un fichier JPEG commence toujours par ces trois octets : un autre
  // type de fichier déguisé en .jpg est refusé.
  if (octets[0] !== 0xff || octets[1] !== 0xd8 || octets[2] !== 0xff) {
    throw erreurPourElle(400, 'La photo « ' + photo.nom + ' » est illisible. Choisissez-la de nouveau.');
  }

  var depot = await github('POST', 'blobs', {
    content: octets.toString('base64'),
    encoding: 'base64'
  });
  return depot.sha;
}

/* ----- publication ----- */

/**
 * Garde-fou : si la page n'a pas réussi à charger le contenu (réseau
 * coupé), son formulaire est vide. Le publier effacerait tout le site.
 */
function contenuPlausible(contenu) {
  if (typeof contenu !== 'string' || contenu.length > TAILLE_MAX_CONTENU) return false;
  return Format.lire(contenu).some(function (bloc) {
    return bloc.type === 'boutique' && String(bloc.champs['Nom'] || '').trim();
  });
}

function photosValides(photos) {
  return (
    Array.isArray(photos) &&
    photos.length <= MAX_PHOTOS &&
    photos.every(function (photo) {
      return photo && nomDePhotoValide(photo.nom) && /^[0-9a-f]{40}$/.test(photo.empreinte);
    })
  );
}

function messageDeCommit(photos) {
  var message = 'Met à jour le contenu du site';
  if (!photos.length) return message;
  return (
    message +
    '\n\nPhotos : ' +
    photos
      .map(function (photo) {
        return photo.nom;
      })
      .join(', ')
  );
}

/**
 * Écrit textes et photos par-dessus l'état actuel de la branche.
 * Renvoie false si quelqu'un d'autre a écrit entre-temps (la recopie
 * automatique de l'accueil, par exemple) : il suffit de recommencer à
 * partir du nouvel état.
 *
 * L'auteur du commit n'est volontairement pas précisé : c'est alors le
 * propriétaire du jeton, que Vercel reconnaît et accepte de déployer.
 */
async function ecrire(branche, contenu, photos) {
  var reference = 'heads/' + branche.split('/').map(encodeURIComponent).join('/');

  var tete = (await github('GET', 'ref/' + reference)).object.sha;
  var arbreActuel = (await github('GET', 'commits/' + tete)).tree.sha;

  var fichiers = [{ path: 'contenu.txt', mode: '100644', type: 'blob', content: contenu }].concat(
    photos.map(function (photo) {
      return { path: DOSSIER_PHOTOS + photo.nom, mode: '100644', type: 'blob', sha: photo.empreinte };
    })
  );
  var arbre = await github('POST', 'trees', { base_tree: arbreActuel, tree: fichiers });

  // Rien n'a changé : inutile de créer un commit vide et de redéployer.
  if (arbre.sha === arbreActuel) return true;

  var commit = await github('POST', 'commits', {
    message: messageDeCommit(photos),
    tree: arbre.sha,
    parents: [tete]
  });

  try {
    await github('PATCH', 'refs/' + reference, { sha: commit.sha, force: false });
  } catch (erreur) {
    if (erreur.github === 409 || erreur.github === 422) return false;
    throw erreur;
  }
  return true;
}

async function publier(branche, contenu, photos) {
  if (!contenuPlausible(contenu)) {
    throw erreurPourElle(
      400,
      'Le contenu semble vide, rien n’a été envoyé. Rechargez la page et recommencez.'
    );
  }
  if (!photosValides(photos)) {
    throw erreurPourElle(400, 'Une photo n’est pas acceptée. Choisissez-la de nouveau.');
  }

  for (var essai = 0; essai < MAX_ESSAIS; essai++) {
    if (await ecrire(branche, contenu, photos)) return;
  }
  throw erreurPourElle(409, 'Le site est en train de changer. Réessayez dans une minute.');
}

/* ----- réponse ----- */

/** Traduit une panne en phrase utile à Françoise. */
function repondreErreur(res, erreur) {
  if (erreur.reponse) {
    res.status(erreur.reponse).json({ erreur: erreur.message });
    return;
  }

  // Jamais le jeton ni le corps de la réponse dans les journaux :
  // seulement l'appel qui a échoué et son code.
  console.error('Publication impossible :', erreur.message);

  var cleRefusee = [401, 403, 404].indexOf(erreur.github) !== -1;
  res.status(502).json({
    erreur: cleRefusee
      ? 'La clé de publication du site ne fonctionne plus. Prévenez la personne qui s’occupe du site : vos modifications sont gardées.'
      : 'L’envoi n’a pas fonctionné. Réessayez dans quelques minutes : vos modifications sont gardées.'
  });
}

module.exports = async function (req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ erreur: 'Méthode non autorisée.' });
    return;
  }

  if (!Session.sessionValide(req)) {
    res.status(401).json({ erreur: 'Connexion requise.' });
    return;
  }

  var branche = brancheCible();
  var prete = Boolean(process.env.GITHUB_JETON && branche);

  if (!prete) {
    // La page dit seulement « pas encore réglé » ; la raison exacte est
    // dans les journaux Vercel, pour la personne qui règle le site.
    console.error(
      'Publication non réglée :',
      process.env.GITHUB_JETON
        ? 'branche inconnue, vérifier l’accès aux variables système de Vercel'
        : 'GITHUB_JETON manquant'
    );
  }

  if (req.method === 'GET') {
    res.status(200).json({ prete: prete });
    return;
  }

  if (!prete) {
    res.status(500).json({ erreur: 'La publication n’est pas encore réglée sur le serveur.' });
    return;
  }

  var corps;
  try {
    corps = req.body || {};
  } catch (erreur) {
    res.status(400).json({ erreur: 'Envoi illisible. Rechargez la page et recommencez.' });
    return;
  }

  try {
    if (corps.photo) {
      res.status(200).json({ empreinte: await deposerPhoto(corps.photo) });
      return;
    }
    await publier(branche, corps.contenu, corps.photos || []);
    res.status(200).json({ ok: true });
  } catch (erreur) {
    repondreErreur(res, erreur);
  }
};
