# Météo BSP

La météo de Baie-Saint-Paul, dans Charlevoix, mesurée sur place.

En ligne : **[meteobsp.org](https://meteobsp.org)**. Aucun compte, aucune publicité.

## Pourquoi

Baie-Saint-Paul est au fond d'une vallée, entre la montagne et le fleuve. Les données régionales ne disent pas toujours ce qui se passe ici. Tout a commencé par un besoin personnel : lire ma propre station AcuRite.

L'app réunit maintenant ces mesures et des données publiques dispersées sur plusieurs sites. Elle les explique en mots simples.

Pour les autres villes du Québec, il y a **[meteosimple.org](https://meteosimple.org)** ([code](https://github.com/benoitliard/meteosimple)).

## Ce que l'app montre

- **Météo :** mesures de la station locale, vent en montagne et au quai, prévisions et avis officiels d'Environnement Canada, tendance sur 14 jours, relevé jusqu'à 30 jours.
- **Carte :** radar, neige à venir, vent, sentiers de motoneige (tracés seulement, en hiver), routes et caméras, essence, bornes de recharge, feux et fumée, pannes, séismes, aurores, profondeur du fleuve et ciel noir (pollution lumineuse).
- **Rivières :** niveaux, seuils d'alerte et caméras de la Ville, stations de Saint-Urbain et de Clermont, et notifications si tu les actives.
- **Saint-Laurent :** carte du fleuve (vagues, courant, glaces, eau, vent, profondeur), marées, courant, température de l'eau, glaces, bouées, avertissements et météo maritime de toutes les zones, de Montréal au golfe.
- **Autour de toi :** neige et eau tombées depuis 24 et 48 heures, ski alpin et ski de fond, planètes visibles, oiseaux, coulée des érables (estimation) et signes du printemps.
- **Quatre langues :** français, anglais, espagnol et arabe.

**Ce n'est pas un service d'alerte.** Pour ta sécurité, suis la Ville et Environnement Canada. En cas d'urgence, appelle le 911. Les marées et le courant ne servent pas à la navigation.

## Essayer sur ton ordinateur

Il faut Node.js 20 ou plus récent. La démo imite une station : aucun matériel n'est nécessaire.

```bash
git clone https://github.com/benoitliard/meteo.git
cd meteo
npm ci
npm run demo
```

Ouvre ensuite `http://localhost:8080`. La station est simulée. Les autres données viennent des vraies sources.

Pour lancer les tests :

```bash
npm test
```

## Comment ça marche

- **`src/`** : le serveur Node.js. Il reçoit la station, lit les sources publiques et garde les mesures dans SQLite.
- **`public/`** : l'app, en JavaScript sans cadriciel ni étape de compilation.
- **`worker/`** : un Worker Cloudflare facultatif, qui relaie les niveaux et les caméras de la Ville.
- **`deploy/`** : les scripts d'installation et de mise en ligne.

Une source en panne n'arrête pas les autres. Une donnée absente s'affiche comme inconnue, jamais comme « normale ».

L'app offre aussi un serveur [MCP](https://modelcontextprotocol.io), en lecture seule : `https://meteobsp.org/mcp`. Un assistant peut y lire les mêmes données.

## Reprendre le projet pour ta ville

La réception de la station se règle dans un fichier `.env` : pars de [`.env.example`](.env.example). Elle accepte le format du hub AcuRite Access.

Le reste est écrit pour Baie-Saint-Paul. Il faut changer le code : coordonnées, rivières, marées, routes, montagnes et textes. Cherche `Baie-Saint-Paul`, `47.4` et `-70.5` dans `src/`, `public/` et `worker/`.

Si tu veux surtout les prévisions et les données publiques, [Météo simple](https://github.com/benoitliard/meteosimple) couvre déjà tout le Québec.

## Signaler une erreur

Ouvre une [issue](https://github.com/benoitliard/meteo/issues). L'espagnol et l'arabe attendent encore la relecture d'une personne qui parle la langue.

## Licences

Le code est sous [licence MIT](LICENSE). Tu peux le reprendre et le modifier si tu gardes l'avis de droit d'auteur.

**Les données gardent leurs propres licences.** Trois d'entre elles excluent l'usage commercial :

| Données | Source | Licence |
| --- | --- | --- |
| Marées | Service hydrographique du Canada | [Accord de licence](https://www.marees.gc.ca/fr/accord-de-licence), aucun usage commercial |
| Pannes d'électricité | [Hydro-Québec](https://donnees.hydroquebec.com/explore/dataset/pannes-interruptions/) | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/deed.fr) |
| Ciel noir | Lumières : [Earth Observation Group](https://eogdata.mines.edu/products/vnl/), préparées par [T. Hengl](https://doi.org/10.5281/zenodo.17294744) ; modèle : [T. Hotham](https://doi.org/10.5281/zenodo.23757708) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.fr) |
| Profondeur du fleuve | [Grille GEBCO 2026](https://doi.org/10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa) | Domaine public |
| Signes du printemps | [iNaturalist, par GBIF](https://doi.org/10.15468/ab3s5x) | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/deed.fr) |

La liste complète est dans l'app : ouvre le menu, puis « Sources et licences ».

La police [Barlow](public/barlow-OFL.txt) et la carte [MapLibre](public/maplibre-LICENSE.txt) gardent aussi leur licence.

Ce projet n'est affilié à aucun de ces organismes, ni à AcuRite, ni à la Ville.
