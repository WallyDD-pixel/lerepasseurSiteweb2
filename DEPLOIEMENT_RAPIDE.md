# 🚀 Déploiement Rapide - Commandes PowerShell

## ⚠️ Problème détecté : Projet Firebase non accessible

**Si vous obtenez l'erreur "Invalid project selection"**, cela signifie que :
- Le projet n'existe pas dans votre compte
- Vous n'avez pas les permissions d'accès
- Vous devez être invité au projet

**Solutions** :
1. Vérifiez que vous êtes connecté avec le bon compte : `firebase login:list`
2. Essayez d'ajouter le projet : `firebase use --add` puis entrez `repasseurflutter-7fc37`
3. Si cela ne fonctionne pas, créez un nouveau projet Firebase ou demandez l'accès au propriétaire

Voir `SOLUTION_PROJET_FIREBASE.md` pour plus de détails.

## 📋 Commandes à exécuter (dans l'ordre)

### 1. Définir le projet Firebase actif

```powershell
# Depuis la racine du projet
firebase use repasseurflutter-7fc37
```

Si cela ne fonctionne pas, utilisez :
```powershell
firebase use --add
```
Puis sélectionnez le projet `repasseurflutter-7fc37` dans la liste.

### 2. Vérifier que le projet est actif

```powershell
firebase use
```

Vous devriez voir : `Active Project: repasseurflutter-7fc37`

### 3. Installer les dépendances (si pas déjà fait)

```powershell
cd functions\functions
npm install
cd ..\..
```

### 4. Configurer les clés Stripe

**⚠️ REMPLACEZ les valeurs par vos vraies clés Stripe :**

```powershell
firebase functions:config:set stripe.secret="sk_live_VOTRE_VRAIE_CLE_SECRETE"
firebase functions:config:set stripe.webhook_secret="whsec_VOTRE_VRAIE_CLE_WEBHOOK"
```

**Pour le mode TEST :**
```powershell
firebase functions:config:set stripe.secret="sk_test_VOTRE_CLE_TEST"
firebase functions:config:set stripe.webhook_secret="whsec_VOTRE_CLE_WEBHOOK_TEST"
```

### 5. Déployer les fonctions

```powershell
firebase deploy --only functions
```

Le déploiement peut prendre 5-10 minutes la première fois.

### 6. Vérifier le déploiement

```powershell
# Voir les logs
firebase functions:log

# Lister les fonctions déployées
firebase functions:list
```

## 🧪 Tester en local (optionnel)

Pour tester avant de déployer :

```powershell
# Depuis la racine du projet
firebase emulators:start --only functions
```

**Note** : La commande `firebase functions:serve` n'existe pas. Utilisez `firebase emulators:start --only functions` à la place.

## ✅ Vérification finale

Une fois déployé, testez l'endpoint depuis l'admin :
- Allez dans la section "Configuration Stripe"
- Cliquez sur "Tester la connexion"
- L'endpoint `/test-stripe-connection` devrait fonctionner

## 🔧 Dépannage

### Erreur : "No currently active project"
→ Exécutez `firebase use repasseurflutter-7fc37`

### Erreur : "functions:serve is not a Firebase command"
→ Utilisez `firebase emulators:start --only functions` à la place

### Erreur : "Missing Stripe secret key"
→ Vérifiez que vous avez bien configuré les clés avec `firebase functions:config:set`

### Erreur lors du déploiement
→ Vérifiez que vous êtes dans le bon dossier (racine du projet où se trouve `firebase.json`)
