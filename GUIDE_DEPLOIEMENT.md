# Guide de déploiement des fonctions Firebase

## Prérequis

1. **Node.js** installé (version 18 recommandée)
2. **Firebase CLI** installé globalement :
   ```bash
   npm install -g firebase-tools
   ```
3. **Authentification Firebase** :
   ```bash
   firebase login
   ```

## Étapes de déploiement

### 1. Installer les dépendances

Depuis le dossier `functions/functions/` :

```bash
cd functions/functions
npm install
```

Cela installera toutes les dépendances nécessaires (stripe, express, cors, etc.).

### 2. Définir le projet Firebase actif

**IMPORTANT** : Vous devez définir le projet Firebase actif avant de déployer :

```bash
# Depuis le dossier racine du projet
firebase use repasseurflutter-7fc37

# OU si le projet n'est pas dans .firebaserc
firebase use --add
# Puis sélectionnez le projet repasseurflutter-7fc37
```

### 3. Vérifier la configuration

Assurez-vous que :
- Le fichier `.firebaserc` contient le bon projet : `repasseurflutter-7fc37`
- Le fichier `firebase.json` est correctement configuré
- Le projet actif est défini (voir étape 2)

### 4. Configurer les variables d'environnement Stripe

**IMPORTANT** : Configurez vos clés Stripe avant le déploiement :

```bash
# Depuis le dossier racine du projet
firebase functions:config:set stripe.secret="sk_live_VOTRE_CLE_SECRETE"
firebase functions:config:set stripe.webhook_secret="whsec_VOTRE_CLE_WEBHOOK"
```

**Note** : Si vous utilisez le mode test :
```bash
firebase functions:config:set stripe.secret="sk_test_VOTRE_CLE_SECRETE"
firebase functions:config:set stripe.webhook_secret="whsec_VOTRE_CLE_WEBHOOK"
```

### 5. Déployer les fonctions

Depuis le dossier **racine** du projet (où se trouve `firebase.json`) :

```bash
# Déployer uniquement les fonctions
firebase deploy --only functions

# OU déployer une fonction spécifique
firebase deploy --only functions:stripe
```

### 6. Vérifier le déploiement

Après le déploiement, vous devriez voir :
- L'URL de votre fonction (ex: `https://us-central1-repasseurflutter-7fc37.cloudfunctions.net/stripe`)
- Les logs de déploiement

### 7. Vérifier les logs

Pour voir les logs en temps réel :
```bash
firebase functions:log
```

Pour voir les logs d'une fonction spécifique :
```bash
firebase functions:log --only stripe
```

## Commandes utiles

### Tester en local (émulateur)
```bash
# Depuis le dossier racine du projet
firebase emulators:start --only functions

# OU depuis le dossier functions/functions
cd functions/functions
npm run serve
```

### Voir les fonctions déployées
```bash
firebase functions:list
```

### Supprimer une fonction
```bash
firebase functions:delete stripe
```

### Mettre à jour une variable de configuration
```bash
firebase functions:config:set stripe.secret="sk_live_NOUVELLE_CLE"
# Puis redéployer
firebase deploy --only functions
```

## Structure des endpoints

Une fois déployé, vos endpoints seront accessibles via :
- `https://le-repasseur.fr/create-checkout-session` (si configuré avec un domaine personnalisé)
- OU `https://us-central1-repasseurflutter-7fc37.cloudfunctions.net/stripe/create-checkout-session`

Les endpoints disponibles :
- `POST /create-checkout-session` - Créer une session de checkout pour abonnements
- `POST /create-checkout-session-produits` - Créer une session de checkout pour produits
- `POST /create-payment-intent` - Créer un payment intent
- `POST /webhook` - Webhook Stripe
- `POST /test-stripe-connection` - Tester la connexion Stripe (admin)

## Dépannage

### Erreur : "Missing Stripe secret key"
→ Vérifiez que vous avez configuré `stripe.secret` avec `firebase functions:config:set`

### Erreur : "Module not found"
→ Exécutez `npm install` dans `functions/functions/`

### Erreur : "Permission denied"
→ Vérifiez que vous êtes connecté avec `firebase login`

### Les endpoints retournent 404
→ Vérifiez que le domaine `le-repasseur.fr` est correctement configuré pour pointer vers vos fonctions Firebase

## Notes importantes

1. **Premier déploiement** : Le premier déploiement peut prendre plusieurs minutes
2. **Redéploiement** : Après chaque modification du code, vous devez redéployer
3. **Variables de configuration** : Les changements de `functions:config:set` nécessitent un redéploiement
4. **Coûts** : Les fonctions Firebase ont un quota gratuit, puis facturation à l'usage

## Configuration du domaine personnalisé

Si vous utilisez `le-repasseur.fr`, vous devez configurer le domaine dans Firebase Hosting ou utiliser un reverse proxy pour router vers les fonctions.
