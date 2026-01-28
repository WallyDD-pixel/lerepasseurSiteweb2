# Analyse complète du système de renouvellement - Code fourni

## Fonction `creditUserForInvoice` (lignes ~100-150)

Cette fonction est appelée lors d'un événement `invoice.payment_succeeded` du webhook Stripe.

### Ce qu'elle fait :

1. **Récupère le userId** depuis les métadonnées de la subscription
2. **Récupère les données de l'abonnement** depuis Firestore (collection `abonnements`)
3. **Met à jour l'utilisateur** avec :
   - `collectes` : incrémenté avec `kg` de l'abonnement
   - `reservations` : incrémenté avec `collectes` de l'abonnement
   - `role` : mis à jour avec le nom de l'abonnement
   - `abonnementId` et `abonnementNom`
   - `abonnementDernierPaiement` : timestamp serveur
   - `subscriptionStatus` : statut de la subscription Stripe
   - **`currentPeriodEnd`** : `new Date(subscription.current_period_end * 1000)` ⚠️
   - `stripeSubscriptionId` et `stripeCustomerId`
   - `processedInvoices` : liste des factures déjà traitées (idempotence)

4. **Crée une transaction** avec :
   - `type` : 'Abonnement initial' si `invoice.billing_reason === 'subscription_create'`, sinon 'Renouvellement'
   - **`periodStart`** : `new Date(invoice.lines.data[0].period.start * 1000)` ⚠️
   - **`periodEnd`** : `new Date(invoice.lines.data[0].period.end * 1000)` ⚠️
   - `isSubscription: true`
   - `transactionDate` : timestamp serveur

## Webhook Stripe (`/webhook`)

### Événements gérés :

1. **`invoice.payment_succeeded`** :
   - Récupère la subscription Stripe
   - Récupère le userId
   - Appelle `creditUserForInvoice`

2. **`checkout.session.completed`** : pour les paiements one-shot

3. **`payment_intent.succeeded`** : pour les paiements directs

## Problèmes identifiés

### 1. Conversion des dates en Timestamp Firestore

**Ligne dans `creditUserForInvoice`** :
```javascript
currentPeriodEnd: new Date(subscription.current_period_end * 1000),
periodStart: new Date(invoice.lines.data[0].period.start * 1000),
periodEnd: new Date(invoice.lines.data[0].period.end * 1000),
```

**PROBLÈME** : Les dates sont créées comme objets JavaScript `Date`, mais ne sont **PAS converties en Timestamp Firestore** !

Firestore attend des objets `admin.firestore.Timestamp` ou des objets `Date` qui seront automatiquement convertis, mais il faut s'assurer que la conversion est correcte.

**SOLUTION** : Utiliser `admin.firestore.Timestamp.fromDate()` :
```javascript
currentPeriodEnd: admin.firestore.Timestamp.fromDate(new Date(subscription.current_period_end * 1000)),
periodStart: admin.firestore.Timestamp.fromDate(new Date(invoice.lines.data[0].period.start * 1000)),
periodEnd: admin.firestore.Timestamp.fromDate(new Date(invoice.lines.data[0].period.end * 1000)),
```

### 2. Vérification de l'existence de `invoice.lines.data[0]`

**Ligne actuelle** :
```javascript
periodStart: invoice.lines && invoice.lines.data[0] ? new Date(invoice.lines.data[0].period.start * 1000) : null,
periodEnd: invoice.lines && invoice.lines.data[0] ? new Date(invoice.lines.data[0].period.end * 1000) : null,
```

**PROBLÈME POTENTIEL** : Si `invoice.lines.data` est vide ou si `period` n'existe pas, les valeurs seront `null`.

### 3. Mapping des champs utilisateur

**Ligne actuelle** :
```javascript
collectes: admin.firestore.FieldValue.increment(kg), // si votre ancienne logique inversait, ajustez ici
reservations: admin.firestore.FieldValue.increment(collectes),
```

**QUESTION** : Le commentaire indique une possible inversion. Vérifier que :
- `kg` de l'abonnement → `collectes` de l'utilisateur (kilogrammes)
- `collectes` de l'abonnement → `reservations` de l'utilisateur (nombre de réservations)

## Fonctionnement du renouvellement

### Flux complet :

1. **Stripe** envoie un webhook `invoice.payment_succeeded` lors d'un paiement récurrent
2. **Webhook** (`/webhook`) reçoit l'événement et vérifie la signature
3. **`creditUserForInvoice`** est appelée avec l'invoice et la subscription
4. **Transaction créée** avec :
   - Type : 'Renouvellement' (si ce n'est pas la première facture)
   - `periodStart` et `periodEnd` depuis les lignes de facture Stripe
5. **Utilisateur mis à jour** avec `currentPeriodEnd`

### Détection du renouvellement dans Admin.html

La logique dans `Admin.html` compare :
- `periodStart` d'une transaction avec `periodEnd` d'une autre transaction
- Si elles correspondent (exactement, même mois, ou mois suivant), c'est un renouvellement

**CETTE LOGIQUE DEVRAIT FONCTIONNER** si les dates sont correctement stockées en Timestamp Firestore.

## Recommandations

1. **Corriger la conversion des dates** en utilisant `admin.firestore.Timestamp.fromDate()`
2. **Vérifier le mapping** `kg`/`collectes` pour s'assurer qu'il correspond à votre logique métier
3. **Ajouter des logs** pour déboguer si les périodes ne sont pas correctement détectées
4. **Vérifier** que `invoice.lines.data[0].period` existe toujours dans les factures Stripe

