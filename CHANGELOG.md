# Historique

## 1.1.0

- Regroupement spatial des contacts et réutilisation des groupes pendant les rotations de caméra.
- Préparation des maillages dans le worker et cache serveur de 64 Mio pour les réponses des modèles.
- Node.js 24.x à partir de 24.15.0 pour le développement et la construction du serveur.
- StarMade-DB 2.5.2, StarMade-Decoder 2.5.2 et StarMade-3D 1.4.2 pour StarMade 0.305.11.
- Régénération des modèles en cache à la première utilisation des nouveaux SDK.

## 1.0.0

Première distribution autonome pour Linux. Cette version ne nécessite aucun panneau de gestion.

- Carte 3D continue avec repère de visée, échelle, recherche et regroupement radial des icônes.
- Affichage progressif des entités, chargement asynchrone des modèles et textures 64 par défaut.
- Territoires des factions, astres, planification de trajets, favoris et portée de saut du transporteur.
- Suivi des joueurs et des entités depuis la base et les sauvegardes. Le flux Signals enrichit les positions et les états de furtivité.
- Authentification StarMade avec filtrage selon la visibilité du joueur.
- Dépendances verrouillées et compilation locale à partir des ressources de l’exploitant.

Les anciens caches ne sont pas inclus. Prévoir un délai de génération des modèles au premier démarrage.
