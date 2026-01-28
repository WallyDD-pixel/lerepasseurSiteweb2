# Guide pour mettre en ligne sur GitHub

## 📋 Étapes pour publier votre code sur GitHub

### 1. Créer un dépôt sur GitHub

1. Allez sur [GitHub.com](https://github.com)
2. Cliquez sur le bouton **"+"** en haut à droite
3. Sélectionnez **"New repository"**
4. Remplissez les informations :
   - **Repository name** : `lerepasseurSiteweb` (ou le nom de votre choix)
   - **Description** : "Application web pour la gestion de services de repassage"
   - **Visibilité** : Choisissez **Private** (recommandé) ou **Public**
   - ⚠️ **NE PAS** cocher "Initialize this repository with a README" (on a déjà un README.md)
5. Cliquez sur **"Create repository"**

### 2. Lier votre dépôt local à GitHub

Une fois le dépôt créé, GitHub vous affichera des commandes. Utilisez celles pour un dépôt existant :

```bash
# Ajouter le remote GitHub (remplacez VOTRE_USERNAME par votre nom d'utilisateur GitHub)
git remote add origin https://github.com/VOTRE_USERNAME/lerepasseurSiteweb.git

# Ou avec SSH (si vous avez configuré une clé SSH)
git remote add origin git@github.com:VOTRE_USERNAME/lerepasseurSiteweb.git
```

### 3. Vérifier que les fichiers sensibles sont bien exclus

Avant de commiter, vérifiez que le fichier Firebase Admin SDK est bien exclu :

```bash
# Vérifier que le fichier est ignoré
git check-ignore repasseurflutter-7fc37-firebase-adminsdk-u8dlb-4d34338551.json

# Si la commande retourne le chemin du fichier, c'est bon (il est ignoré)
# Si rien n'est retourné, le fichier n'est PAS ignoré - VÉRIFIEZ LE .gitignore
```

### 4. Faire le premier commit

```bash
# Ajouter tous les fichiers (sauf ceux dans .gitignore)
git add .

# Vérifier ce qui va être commité
git status

# Faire le commit
git commit -m "Initial commit - Application Le Repasseur"

# Ou avec un message plus détaillé
git commit -m "Initial commit

- Application web complète pour gestion de repassage
- Système d'abonnements et produits avec Stripe
- Panel d'administration
- Firebase Functions backend
- Authentification Firebase
"
```

### 5. Pousser vers GitHub

```bash
# Pousser vers GitHub (première fois)
git push -u origin master

# Ou si votre branche par défaut est "main"
git branch -M main
git push -u origin main
```

### 6. Vérifier sur GitHub

1. Allez sur votre dépôt GitHub
2. Vérifiez que tous les fichiers sont présents
3. ⚠️ **IMPORTANT** : Vérifiez qu'**AUCUN** fichier sensible n'est présent :
   - Pas de fichiers `*-firebase-adminsdk-*.json`
   - Pas de fichiers `.env`
   - Pas de clés API dans le code

## 🔐 Sécurité - Fichiers à NE JAMAIS commiter

Les fichiers suivants sont automatiquement exclus grâce au `.gitignore` :

- ✅ `repasseurflutter-*-firebase-adminsdk-*.json` (clés Firebase privées)
- ✅ `node_modules/` (dépendances)
- ✅ `.env` (variables d'environnement)
- ✅ `__MACOSX/` (fichiers système macOS)
- ✅ `uploads/` (fichiers uploadés par les utilisateurs)

## 📝 Commandes Git utiles

### Voir l'historique des commits
```bash
git log --oneline
```

### Voir les fichiers modifiés
```bash
git status
```

### Ajouter des modifications
```bash
git add .
git commit -m "Description des modifications"
git push
```

### Créer une nouvelle branche
```bash
git checkout -b nom-de-la-branche
git push -u origin nom-de-la-branche
```

### Mettre à jour depuis GitHub
```bash
git pull origin master
```

## 🆘 Problèmes courants

### Erreur : "remote origin already exists"
```bash
# Supprimer l'ancien remote
git remote remove origin

# Ajouter le nouveau
git remote add origin https://github.com/VOTRE_USERNAME/lerepasseurSiteweb.git
```

### Erreur : "failed to push some refs"
```bash
# Récupérer les changements depuis GitHub
git pull origin master --allow-unrelated-histories

# Puis repousser
git push -u origin master
```

### Fichier sensible déjà commité par erreur
```bash
# Supprimer le fichier de l'historique Git (mais le garder localement)
git rm --cached repasseurflutter-7fc37-firebase-adminsdk-u8dlb-4d34338551.json

# Ajouter au .gitignore (déjà fait)
# Commiter la suppression
git commit -m "Remove sensitive file from Git"

# Pousser
git push
```

⚠️ **ATTENTION** : Si vous avez déjà poussé un fichier sensible sur GitHub, vous devez :
1. Le supprimer de l'historique Git (voir ci-dessus)
2. **Régénérer les clés** dans Firebase Console (car elles sont compromises)
3. Mettre à jour les clés dans votre application

## ✅ Checklist avant de pousser

- [ ] `.gitignore` est à jour
- [ ] Aucun fichier Firebase Admin SDK dans le dépôt
- [ ] Aucune clé API hardcodée dans le code
- [ ] `README.md` est présent et à jour
- [ ] Tous les fichiers nécessaires sont présents
- [ ] Le dépôt GitHub est créé
- [ ] Le remote est configuré

## 🎉 C'est fait !

Votre code est maintenant sur GitHub ! Vous pouvez :
- Partager le dépôt avec votre équipe
- Utiliser les fonctionnalités GitHub (Issues, Pull Requests, etc.)
- Configurer CI/CD si nécessaire
- Cloner sur d'autres machines
