# Guide d'intégration des corrections urgentes

## 🔴 Problèmes identifiés

1. **Créditation multiple** : Des utilisateurs sont crédités plusieurs fois en kg et collectes
2. **Tokens FCM invalides** : Erreurs `NotRegistered` dans les notifications push

## 📋 Étapes d'intégration

### ÉTAPE 1 : Localiser votre code

Votre code avec `creditUserForInvoice` et `Admin_Notifications` doit être dans :
- Un fichier de webhook Stripe (probablement dans `functions/` ou un serveur Express)
- Ou dans un autre fichier `index.js` dans `functions/`

### ÉTAPE 2 : Intégrer la correction de `creditUserForInvoice`

**Recherchez dans votre code :**
```javascript
// Cherchez une fonction qui ressemble à ça :
async function creditUserForInvoice({ userId, invoice, subscription }) {
  // ... code actuel ...
}
```

**Remplacez-la par la version corrigée** (voir `functions/functions/index.fixes.js`)

**Points clés de la correction :**
1. ✅ Utilisation d'une **transaction Firestore** (`db.runTransaction`)
2. ✅ **Double vérification d'idempotence** :
   - Vérification dans `processedInvoices` (dans la transaction)
   - Vérification dans la collection `transactions` (avant création)
3. ✅ Conversion correcte des dates en **Timestamp Firestore**
4. ✅ Logging détaillé pour le debugging

### ÉTAPE 3 : Intégrer la correction de `Admin_Notifications`

**Recherchez dans votre code :**
```javascript
// Cherchez une fonction qui ressemble à ça :
exports.Admin_Notifications = functions.firestore
  .document("demande de reservation/{id}")
  .onCreate(async (snapshot, context) => {
    // ... code actuel ...
  });
```

**Remplacez-la par la version corrigée** (voir `functions/functions/index.fixes.js`)

**Points clés de la correction :**
1. ✅ **Gestion des erreurs** `NotRegistered` et autres erreurs de token
2. ✅ **Nettoyage automatique** des tokens invalides dans Firestore
3. ✅ **Logging amélioré** pour suivre les notifications

### ÉTAPE 4 : Ajouter l'idempotence au niveau webhook

**Dans votre handler de webhook Stripe, ajoutez :**

```javascript
app.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const sig = req.headers['stripe-signature'];
    const endpointSecret = /* votre secret */;
    
    let event;
    try {
      event = stripe.webhooks.constructEvent(req.rawBody, sig, endpointSecret);
    } catch (err) {
      return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    // ✅ AJOUTER CETTE VÉRIFICATION D'IDEMPOTENCE
    const eventId = event.id;
    const processedEventsRef = db.collection('processed_webhook_events').doc(eventId);
    const processedEvent = await processedEventsRef.get();
    
    if (processedEvent.exists) {
      console.log('Event déjà traité - IDEMPOTENCE', {
        eventId,
        eventType: event.type
      });
      return res.json({ received: true, duplicate: true });
    }
    
    // Marquer comme traité AVANT le traitement
    await processedEventsRef.set({
      processedAt: admin.firestore.FieldValue.serverTimestamp(),
      eventType: event.type,
      livemode: event.livemode
    });

    // Traiter l'événement...
    if (event.type === 'invoice.payment_succeeded') {
      // ... votre code existant ...
    }

    return res.json({ received: true });
  } catch (err) {
    console.error('webhook handling error', err);
    return res.status(500).send('Webhook error');
  }
});
```

## 🔍 Vérification après intégration

### 1. Vérifier les doublons existants

Créez un script temporaire pour vérifier :

```javascript
// Script de vérification (à exécuter une fois)
async function checkDuplicateCredits() {
  const db = admin.firestore();
  const usersSnapshot = await db.collection('users').get();
  const duplicates = [];
  
  for (const doc of usersSnapshot.docs) {
    const userData = doc.data();
    const processedInvoices = userData.processedInvoices || [];
    
    // Vérifier s'il y a des doublons dans processedInvoices
    const uniqueInvoices = [...new Set(processedInvoices)];
    if (processedInvoices.length !== uniqueInvoices.length) {
      duplicates.push({
        userId: doc.id,
        email: userData.email,
        processedCount: processedInvoices.length,
        uniqueCount: uniqueInvoices.length
      });
    }
    
    // Vérifier les transactions dupliquées
    const transactionsSnapshot = await db.collection('transactions')
      .where('userId', '==', doc.id)
      .where('isSubscription', '==', true)
      .get();
    
    const invoiceIds = [];
    transactionsSnapshot.forEach(tx => {
      if (tx.data().stripeInvoiceId) {
        invoiceIds.push(tx.data().stripeInvoiceId);
      }
    });
    
    const uniqueInvoiceIds = [...new Set(invoiceIds)];
    if (invoiceIds.length !== uniqueInvoiceIds.length) {
      duplicates.push({
        userId: doc.id,
        email: userData.email,
        type: 'duplicate_transactions',
        transactionCount: invoiceIds.length,
        uniqueCount: uniqueInvoiceIds.length,
        duplicateInvoices: invoiceIds.filter((id, index) => invoiceIds.indexOf(id) !== index)
      });
    }
  }
  
  console.log('Doublons trouvés:', JSON.stringify(duplicates, null, 2));
  return duplicates;
}

// Exécuter
checkDuplicateCredits().then(duplicates => {
  console.log(`Total doublons: ${duplicates.length}`);
});
```

### 2. Tester avec un webhook de test

Utilisez Stripe CLI pour tester :

```bash
stripe listen --forward-to localhost:5001/repasseurflutter-7fc37/us-central1/stripe/webhook
stripe trigger invoice.payment_succeeded
```

Vérifiez dans les logs que :
- L'événement est marqué comme traité
- L'utilisateur n'est crédité qu'une seule fois
- Une transaction est créée

### 3. Vérifier le nettoyage des tokens FCM

1. Créez une nouvelle réservation
2. Vérifiez les logs pour voir si des tokens invalides sont nettoyés
3. Vérifiez dans Firestore (`usersToken`) que les tokens invalides sont supprimés

## 📊 Monitoring après déploiement

### Logs à surveiller

1. **Pour les créditations :**
   - `✅ Invoice déjà traitée - IDEMPOTENCE` : Normal, signifie que l'idempotence fonctionne
   - `✅ User crédité pour invoice` : Une seule fois par invoice
   - `✅ Transaction créée` : Une seule fois par invoice

2. **Pour les notifications :**
   - `✅ Notification envoyée` : Succès
   - `⚠️ Token invalide pour admin` : Normal, sera nettoyé
   - `✅ Tokens nettoyés pour uid=...` : Nettoyage réussi

### Alertes à configurer

Configurez des alertes si :
- Plusieurs créditations pour la même invoice (devrait être impossible maintenant)
- Taux d'échec de notifications > 50%
- Nombre de tokens nettoyés > 10 par jour

## 🚀 Déploiement

```bash
# 1. Tester localement
firebase emulators:start --only functions

# 2. Déployer
firebase deploy --only functions

# 3. Vérifier les logs
firebase functions:log
```

## ⚠️ Important

1. **Ne pas déployer sans tester** : Testez d'abord en local avec les emulators
2. **Backup** : Faites un backup de votre base de données avant le déploiement
3. **Monitoring** : Surveillez les logs pendant les premières heures après le déploiement

## 📝 Checklist

- [ ] Code `creditUserForInvoice` corrigé avec transaction Firestore
- [ ] Code `Admin_Notifications` corrigé avec nettoyage des tokens
- [ ] Idempotence ajoutée au niveau webhook
- [ ] Tests locaux effectués
- [ ] Vérification des doublons existants
- [ ] Déploiement effectué
- [ ] Monitoring configuré

