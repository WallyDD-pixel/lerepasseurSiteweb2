# Guide d'implémentation des améliorations

## 📋 Étapes pour sécuriser et améliorer votre système

### ÉTAPE 1 : Sécuriser les secrets (URGENT)

```bash
# 1. Configurer les secrets Stripe
firebase functions:config:set stripe.secret="sk_live_VOTRE_CLE"
firebase functions:config:set stripe.webhook_secret="whsec_VOTRE_SECRET"

# 2. Configurer les secrets Twilio
firebase functions:config:set twilio.account_sid="AC..."
firebase functions:config:set twilio.auth_token="VOTRE_TOKEN"
firebase functions:config:set twilio.from_number="+33..."

# 3. Redéployer
firebase deploy --only functions
```

**⚠️ IMPORTANT** : Supprimer immédiatement les clés hardcodées du code source !

### ÉTAPE 2 : Installer les dépendances

```bash
cd functions
npm install --save joi express-rate-limit
npm install --save-dev @types/node
```

### ÉTAPE 3 : Migrer progressivement

1. **Commencer par le webhook** (le plus critique)
2. **Puis les endpoints de paiement**
3. **Enfin les autres fonctions**

### ÉTAPE 4 : Tests

```bash
# Tests locaux
firebase emulators:start --only functions

# Tests avec Stripe CLI
stripe listen --forward-to localhost:5001/repasseurflutter-7fc37/us-central1/stripe/webhook
```

## 🔧 Corrections spécifiques à appliquer

### 1. Conversion des dates dans creditUserForInvoice

**AVANT** :
```javascript
currentPeriodEnd: new Date(subscription.current_period_end * 1000),
periodStart: new Date(invoice.lines.data[0].period.start * 1000),
periodEnd: new Date(invoice.lines.data[0].period.end * 1000),
```

**APRÈS** :
```javascript
const { periodStart, periodEnd } = calculatePeriods(invoice, subscription);
const currentPeriodEnd = toFirestoreTimestamp(subscription.current_period_end);

// Dans la transaction
currentPeriodEnd: currentPeriodEnd,
periodStart: periodStart,
periodEnd: periodEnd,
```

### 2. Ajouter l'idempotence au webhook

Créer une collection `processed_webhook_events` pour éviter les doublons.

### 3. Améliorer la gestion d'erreurs

Ajouter des retry pour les opérations critiques (écritures Firestore).

## 📊 Monitoring

### Configurer les alertes

1. **Google Cloud Monitoring** pour les erreurs
2. **Sentry** pour le tracking d'erreurs
3. **Slack** pour les alertes critiques

## 🧪 Tests à effectuer

1. ✅ Test de renouvellement automatique
2. ✅ Test d'idempotence (envoyer le même webhook 2 fois)
3. ✅ Test avec données manquantes
4. ✅ Test de rate limiting
5. ✅ Test de validation des inputs

## 📝 Checklist de déploiement

- [ ] Secrets déplacés vers functions.config()
- [ ] Code source nettoyé (pas de secrets)
- [ ] Validation des inputs implémentée
- [ ] Idempotence ajoutée au webhook
- [ ] Conversion des dates corrigée
- [ ] Tests effectués
- [ ] Monitoring configuré
- [ ] Documentation mise à jour

