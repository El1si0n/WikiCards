# Contribuer

## Signaler un bug ou proposer une idée

Vérifiez d'abord que le sujet n'existe pas déjà dans les [Issues](https://github.com/El1si0n/WikiCards/issues), puis utilisez le modèle adapté (bug ou suggestion).

## Proposer une Pull Request

1. Forkez le dépôt et créez une branche :
   ```bash
   git checkout -b fix/ma-correction
   ```
2. Installez les dépendances et lancez le serveur de développement (Node.js 24+ requis) :
   ```bash
   npm install
   npm run dev
   ```
3. Vérifiez le code et le build avant de soumettre :
   ```bash
   npm run lint
   npm run build
   ```
4. Ouvrez une Pull Request vers `main` avec une description claire des changements.

## Règles simples

- Conserver la charte visuelle MediaWiki Vector 2022 (mode clair et mode sombre).
- Garder des composants modulaires et déporter la logique pure dans `src/config/` ou `src/utils/`.
- Ne jamais commiter de base locale (`data/*.db*`) ni de fichier `.server_secret`.
