# StarMade DynMap v1.1.1

Carte 3D autonome pour un serveur StarMade. Cette archive source se construit sur la machine cible. Aucune installation de StarMade-Admin ni copie de dépôt voisin n’est nécessaire.

## Prérequis

Utiliser Linux x86-64, Node.js 24.x (minimum 24.15.0, testé en 24.24.0) avec npm et ses en-têtes, un JDK 24 complet, Python 3, make, g++, ImageMagick 7 (`magick`) et unzip. Le premier `npm ci` nécessite l’accès au registre npm. Le compte du service doit pouvoir lire le jeu, ses bibliothèques et le monde, et écrire dans le répertoire de la carte. Ne pas exécuter le service comme root.

Avant extraction, vérifier l’archive avec `sha256sum -c StarMade-DynMap-v1.1.1.tar.gz.sha256`. Placer la carte hors du dossier du jeu. Depuis la racine extraite, préparer le JDK et la configuration.

```sh
# Avec nvm, exécuter nvm install puis nvm use depuis la racine.
node --version
export JAVA_HOME="$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")"
export PATH="$JAVA_HOME/bin:$PATH"
export LD_LIBRARY_PATH="$JAVA_HOME/lib/server${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
cp config/standalone.json config/local.json
```

Dans `config/local.json`, régler `game.directory` sur le chemin du dossier contenant `StarMade.jar` et `game.world` sur le nom du monde sous `server-database`. Les chemins relatifs partent du dossier de configuration. Le modèle suppose que le jeu est dans un répertoire voisin nommé StarMade. Les caches doivent rester hors du jeu. Par défaut, la carte écoute sur `127.0.0.1:8006` et utilise le pack Default 64.

## Construire et démarrer

```sh
npm ci
npm run build:assets -- config/local.json
npm run build:client
npm run build:release -- var/releases/v1.1.1 config/local.json
node scripts/verify-release.js var/releases/v1.1.1
ln -s releases/v1.1.1 var/current
npm start
```

Ouvrir [la carte locale](http://127.0.0.1:8006/) et contrôler [la santé du service](http://127.0.0.1:8006/api/health). Garder le même environnement Java aux démarrages suivants. La génération des modèles continue en arrière-plan. La visibilité publique dépend des modèles disponibles. Sans le flux facultatif de StarMade-DB, la fraîcheur des données dépend des écritures du jeu.

## Accès distant et connexion

Placer un proxy HTTPS devant le service local. Transmettre uniquement les requêtes HTTP au serveur Node, sans publier le répertoire de l’application. Pour utiliser le login StarMade, créer `var/releases/dynmap-auth.json` avant le démarrage avec l’origine HTTPS exacte de la carte, sans barre finale. Remplacer le domaine dans cet exemple.

```json
{"origin":"https://carte.example.org:8006","admins":[]}
```

Les cookies de session exigent HTTPS. Le serveur contacte le registre StarMade. Conserver les fichiers privés hors de `public`. Le jeu, ses textures et le mod Signals ne sont pas redistribués dans cette archive.

## Mise à jour

Construire chaque version dans un nouveau dossier à son emplacement définitif. Les chemins de la configuration et des modules sont fixés à la construction. Après un changement de configuration, reconstruire avec un nouveau nom, vérifier son manifeste, puis arrêter le service et remplacer le lien `var/current`. Garder l’ancienne cible pour revenir en arrière. Ne pas déplacer une version déjà compilée. Le manifeste contrôle les fichiers critiques, sans signature de l’ensemble des dépendances.

Le code original est sous [licence MIT](LICENSE). Consulter les [notices tierces](THIRD_PARTY_NOTICES.md).

## Installation depuis un paquet

Téléchargez `starmade-dynmap-1.1.1.tgz` et son fichier SHA-256 depuis la [release GitHub](https://github.com/blackcancer/StarMade-DynMap/releases/tag/v1.1.1). Dans un dossier vide, vérifiez et extrayez le paquet.

```sh
sha256sum -c starmade-dynmap-1.1.1.tgz.sha256
tar -xzf starmade-dynmap-1.1.1.tgz
cd package
```

Reprenez les étapes de configuration et de construction ci-dessus. Le fichier `npm-shrinkwrap.json` fournit le verrou à `npm ci`. Le paquet GitHub Packages est disponible sous le nom `@blackcancer/starmade-dynmap` sur `https://npm.pkg.github.com` avec un compte autorisé en lecture.
