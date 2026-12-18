# Ma télé — télécommande Fire TV sur iPhone

Une télécommande pour le Fire TV, avec une télé dessinée qui réagit à chaque touche : pavé
directionnel (ou mode « Glisser » façon pavé tactile), OK, retour, accueil, menu, lecture/pause,
avance et retour rapide, veille/réveil, raccourcis Prime Video, Netflix, TiviMate, YouTube, et un
clavier pour écrire une recherche sur la télé depuis le téléphone.

```
iPhone (Scriptable)  →  Wi-Fi de la Livebox  →  Fire TV (port 8080, appairé par code PIN)
```

Pas de serveur, pas de compte, pas de clé à créer : l'iPhone parle directement au Fire TV,
avec l'API locale qu'utilise l'appli officielle « Amazon Fire TV » (documentée par les projets
libres [FireTVRest](https://github.com/SLC-Josh/FireTVRest) et
[uc-intg-firetv](https://github.com/mase1981/uc-intg-firetv)).

Pourquoi Scriptable et pas une page web comme la clim : le Fire TV n'accepte que des requêtes
HTTPS avec un certificat maison, et Safari les bloque depuis une page. Scriptable (gratuit) sait
les envoyer, et affiche la même interface qu'une appli.

## Installation (5 min, une seule fois)

1. Installe **Scriptable** depuis l'App Store.
2. Mets le fichier `Ma télé.js` dans Scriptable : ouvre-le depuis l'appli Fichiers (ou GitHub)
   → Partager → *Scriptable*. Ou crée un script vide nommé « Ma télé » et colles-y le contenu.
3. Lance le script, la télécommande s'ouvre sur les réglages :
   - *Chercher tout seul* trouve le Fire TV sur la Livebox (ou tape son adresse : Fire TV →
     Paramètres → Mon Fire TV → À propos → Réseau) ;
   - *Afficher le code sur la télé*, puis tape les 4 chiffres et *Valider*.
4. C'est relié pour de bon (le code est gardé dans le trousseau de l'iPhone).

## Widget et Siri
- Écran d'accueil → widget **Scriptable** → choisis « Ma télé ». En petit : ouvre la
  télécommande. En moyen : lecture/pause, accueil, veille, Netflix.
- Raccourcis → *Run Script* (Scriptable) → « Ma télé » avec le paramètre `play`, `home`,
  `back`, `sleep`, `wake`, `netflix`, `youtube`, `prime` ou `tivimate`. Nomme le raccourci
  « Pause la télé » et Siri le fait.

## Limites
- **Volume et muet** : le Fire TV ne les expose pas sur le réseau (la vraie télécommande les
  envoie en infrarouge à la télé). Garde la télécommande pour ça, ou l'appli Google TV pour la TCL.
- **Micro Alexa** : pas disponible par cette API. Le bouton clavier remplace la recherche vocale.
- Le téléphone doit être sur le Wi-Fi de la maison (pas en 4G, pas de VPN sur le Fire TV).

## Fichiers
| Fichier | Rôle |
|---|---|
| `Ma télé.js` | Le script à mettre dans Scriptable (généré, tout-en-un) |
| `ma-tele.html` | L'interface ; ouverte dans un navigateur elle tourne en mode démo |
| `scriptable-src.js` | Le code qui parle au Fire TV |
| `build.js` | `node firetv/build.js` régénère `Ma télé.js` après une modification |
