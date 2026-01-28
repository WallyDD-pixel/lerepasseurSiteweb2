# ✅ Projet Firebase configuré - Étapes suivantes

## ✅ Étape 1 : Projet défini
Le projet `repasseurflutter-7fc37` est maintenant actif.

## 📋 Prochaines étapes

### 2. Retourner à la racine du projet

```powershell
cd ..\..
# Vous devriez être dans : C:\Users\lespcdewarren\Downloads\Downloads\lerepasseurSiteweb
```

### 3. Configurer les clés Stripe

**⚠️ IMPORTANT : Remplacez par vos VRAIES clés Stripe**

```powershell
# Pour le mode LIVE (production)
firebase functions:config:set stripe.secret="sk_live_VOTRE_VRAIE_CLE_SECRETE"
firebase functions:config:set stripe.webhook_secret="whsec_VOTRE_VRAIE_CLE_WEBHOOK"

# OU pour le mode TEST (développement)
firebase functions:config:set stripe.secret="sk_test_VOTRE_CLE_TEST"
firebase functions:config:set stripe.webhook_secret="whsec_VOTRE_CLE_WEBHOOK_TEST"
```

**Note** : Si vous n'avez pas encore les clés, vous pouvez les configurer plus tard depuis l'interface admin après le déploiement.

### 4. Déployer les fonctions

```powershell
firebase deploy --only functions
```

**⏱️ Le premier déploiement peut prendre 5-10 minutes.**

### 5. Vérifier le déploiement

```powershell
# Voir les logs
firebase functions:log

# Lister les fonctions déployées
firebase functions:list
```

## 🎯 Résultat attendu

Après le déploiement, vous devriez voir :
- ✅ L'URL de votre fonction (ex: `https://us-central1-repasseurflutter-7fc37.cloudfunctions.net/stripe`)
- ✅ Les endpoints disponibles :
  - `/create-checkout-session`
  - `/create-checkout-session-produits`
  - `/create-payment-intent`
  - `/webhook`
  - `/test-stripe-connection` (nouveau)

## 🔧 Si vous n'avez pas encore les clés Stripe

Vous pouvez déployer maintenant et configurer les clés plus tard via :
1. L'interface admin (section "Configuration Stripe")
2. OU avec `firebase functions:config:set` puis redéployer

## ⚠️ Note importante

Si vous configurez les clés Stripe via l'interface admin, elles seront stockées dans Firestore. Le backend les lira automatiquement depuis Firestore en priorité, avec fallback sur `functions.config()`.
