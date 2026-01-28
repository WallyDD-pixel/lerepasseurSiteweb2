# Corrections urgentes - Créditation multiple et tokens FCM invalides

## 🔴 PROBLÈME 1 : Utilisateurs trop crédités (kg et collectes)

### Cause
La fonction `creditUserForInvoice` peut être appelée plusieurs fois pour la même invoice si :
1. Le webhook Stripe est appelé plusieurs fois (retry de Stripe)
2. L'idempotence n'est pas vérifiée AVANT l'incrémentation
3. La transaction Firestore n'est pas utilisée correctement

### Solution : Idempotence stricte avec double vérification

```javascript
async function creditUserForInvoice({ userId, invoice, subscription }) {
  if (!userId) {
    console.warn('Aucun userId pour invoice', invoice.id);
    return;
  }

  const userRef = db.collection('users').doc(userId);
  
  // UTILISER UNE TRANSACTION POUR GARANTIR L'ATOMICITÉ
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    
    if (!snap.exists) {
      console.warn('User inexistant', userId);
      throw new Error(`User ${userId} not found`);
    }
    
    const userData = snap.data() || {};
    const processed = userData.processedInvoices || [];
    
    // ✅ VÉRIFICATION IDEMPOTENCE AVANT TOUT
    if (processed.includes(invoice.id)) {
      console.log('Invoice déjà traitée - IDEMPOTENCE', {
        userId,
        invoiceId: invoice.id,
        timestamp: new Date().toISOString()
      });
      return; // ARRÊTER IMMÉDIATEMENT - Ne rien faire
    }
    
    // ✅ VÉRIFICATION DOUBLE : Vérifier aussi dans les transactions
    const existingTransaction = await db.collection('transactions')
      .where('stripeInvoiceId', '==', invoice.id)
      .where('userId', '==', userId)
      .limit(1)
      .get();
    
    if (!existingTransaction.empty) {
      console.log('Transaction déjà créée pour cette invoice - IDEMPOTENCE', {
        userId,
        invoiceId: invoice.id
      });
      // Marquer comme traité même si pas dans processedInvoices
      tx.update(userRef, {
        processedInvoices: admin.firestore.FieldValue.arrayUnion(invoice.id)
      });
      return;
    }
    
    // Déterminer abonnement
    const md = subscription.metadata || {};
    const abonnementId = userData.abonnementId || md.abonnementId || md.abonnement_id || null;
    const abonnementNomRef = userData.abonnementNom || md.abonnementNom || md.title || md.titre || null;
    const abo = await fetchAbonnementData({ abonnementId, abonnementNom: abonnementNomRef });

    if (!abo) {
      console.warn('Aucun abonnement Firestore trouvé pour invoice', invoice.id, 'metadata:', md);
      // Marquer comme traité pour éviter boucle
      tx.update(userRef, {
        processedInvoices: admin.firestore.FieldValue.arrayUnion(invoice.id)
      });
      return;
    }

    const aboData = abo.data || {};
    const kg = Number(aboData.kg || 0);
    const collectes = Number(aboData.collectes || 0);
    const role = aboData.nom || abonnementNomRef || userData.role || '';

    // ✅ MARQUER COMME TRAITÉ AVANT L'INCRÉMENTATION (dans la transaction)
    tx.update(userRef, {
      collectes: admin.firestore.FieldValue.increment(kg),
      reservations: admin.firestore.FieldValue.increment(collectes),
      role: role,
      abonnementId: abo.id,
      abonnementNom: role,
      abonnementDernierPaiement: admin.firestore.FieldValue.serverTimestamp(),
      subscriptionStatus: subscription.status,
      currentPeriodEnd: admin.firestore.Timestamp.fromDate(new Date(subscription.current_period_end * 1000)),
      stripeSubscriptionId: subscription.id,
      stripeCustomerId: subscription.customer,
      processedInvoices: admin.firestore.FieldValue.arrayUnion(invoice.id), // ✅ MARQUER ICI
    });
    
    console.log('User crédité pour invoice', {
      userId,
      invoiceId: invoice.id,
      kg,
      collectes,
      role,
      timestamp: new Date().toISOString()
    });
  });

  // Créer la transaction APRÈS la mise à jour de l'utilisateur (pour éviter timeout)
  // Mais vérifier encore une fois l'idempotence
  try {
    const existingTransaction = await db.collection('transactions')
      .where('stripeInvoiceId', '==', invoice.id)
      .where('userId', '==', userId)
      .limit(1)
      .get();
    
    if (!existingTransaction.empty) {
      console.log('Transaction déjà existante, skip création', {
        userId,
        invoiceId: invoice.id
      });
      return;
    }
    
    const typeTx = invoice.billing_reason === 'subscription_create' 
      ? 'Abonnement initial' 
      : 'Renouvellement';
    
    // Calculer les périodes correctement
    let periodStart = null;
    let periodEnd = null;
    
    if (invoice.lines && invoice.lines.data && invoice.lines.data[0] && invoice.lines.data[0].period) {
      periodStart = admin.firestore.Timestamp.fromDate(new Date(invoice.lines.data[0].period.start * 1000));
      periodEnd = admin.firestore.Timestamp.fromDate(new Date(invoice.lines.data[0].period.end * 1000));
    } else if (subscription) {
      // Fallback: utiliser subscription dates
      periodStart = admin.firestore.Timestamp.fromDate(new Date(subscription.current_period_start * 1000));
      periodEnd = admin.firestore.Timestamp.fromDate(new Date(subscription.current_period_end * 1000));
    }
    
    await db.collection('transactions').add({
      userId,
      stripeSubscriptionId: subscription.id,
      stripeInvoiceId: invoice.id, // ✅ Pour vérifier les doublons
      montant: (invoice.amount_paid || invoice.amount_due || 0) / 100,
      type: typeTx,
      role: subscription.metadata && (subscription.metadata.abonnementNom || subscription.metadata.title) || null,
      periodStart: periodStart,
      periodEnd: periodEnd,
      transactionDate: admin.firestore.FieldValue.serverTimestamp(),
      isSubscription: true,
    });
    
    console.log('Transaction créée', {
      userId,
      invoiceId: invoice.id,
      type: typeTx
    });
  } catch (e) {
    console.error('Erreur ajout transaction invoice', e, {
      userId,
      invoiceId: invoice.id
    });
    // Ne pas throw - l'utilisateur a déjà été crédité
  }
}
```

### Amélioration du webhook : Idempotence au niveau événement

```javascript
app.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const sig = req.headers['stripe-signature'];
    const endpointSecret = (cfg.stripe && cfg.stripe.webhook_secret) || null;
    
    if (!endpointSecret) {
      console.error('STRIPE_WEBHOOK_SECRET non configuré');
      return res.status(500).send('Server misconfigured');
    }

    let event;
    try {
      event = stripe.webhooks.constructEvent(req.rawBody, sig, endpointSecret);
    } catch (err) {
      console.error('Webhook signature verification failed:', err.message);
      return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    if (!event || !event.type) {
      return res.status(400).send('Event invalide');
    }

    // ✅ IDEMPOTENCE AU NIVEAU WEBHOOK
    const eventId = event.id;
    const processedEventsRef = db.collection('processed_webhook_events').doc(eventId);
    const processedEvent = await processedEventsRef.get();
    
    if (processedEvent.exists) {
      console.log('Event déjà traité - IDEMPOTENCE', {
        eventId,
        eventType: event.type,
        processedAt: processedEvent.data().processedAt
      });
      return res.json({ received: true, duplicate: true });
    }
    
    // ✅ MARQUER COMME TRAITÉ AVANT LE TRAITEMENT
    await processedEventsRef.set({
      processedAt: admin.firestore.FieldValue.serverTimestamp(),
      eventType: event.type,
      livemode: event.livemode
    });

    // Traiter invoice.payment_succeeded
    if (event.type === 'invoice.payment_succeeded') {
      const invoice = event.data && event.data.object;
      if (invoice && invoice.subscription) {
        try {
          const subscription = await stripe.subscriptions.retrieve(invoice.subscription, {
            expand: ['latest_invoice.payment_intent']
          });
          
          let userId = await getUserIdFromSubscription(subscription);
          
          if (!userId && invoice.customer_email) {
            try {
              const userRecord = await admin.auth().getUserByEmail(invoice.customer_email);
              userId = userRecord.uid;
            } catch (e) {
              console.warn('Could not find user by email', { email: invoice.customer_email });
            }
          }

          if (userId) {
            await creditUserForInvoice({ userId, invoice, subscription });
          } else {
            console.warn('No userId found for invoice', { invoiceId: invoice.id });
          }
        } catch (e) {
          console.error('Erreur traitement invoice.payment_succeeded', e, {
            invoiceId: invoice.id
          });
        }
      }
    }

    return res.json({ received: true });
  } catch (err) {
    console.error('webhook handling error', err);
    return res.status(500).send('Webhook error');
  }
});
```

## 🔴 PROBLÈME 2 : Tokens FCM invalides (NotRegistered)

### Cause
Les tokens FCM peuvent devenir invalides quand :
1. L'utilisateur désinstalle l'app
2. L'app est réinstallée
3. Le token expire

### Solution : Nettoyer les tokens invalides

```javascript
exports.Admin_Notifications = functions.firestore
  .document("demande de reservation/{id}")
  .onCreate(async (snapshot, context) => {
    const newReservation = snapshot.data();

    try {
      // 1) Récupérer tous les utilisateurs dont role == 'admin'
      const adminUsersQuery = await db.collection('users').where('role', '==', 'admin').get();
      if (adminUsersQuery.empty) {
        console.log('Aucun admin (role=="admin") trouvé');
        return;
      }

      const adminDocs = adminUsersQuery.docs;
      const sendPromises = [];
      const invalidTokens = []; // ✅ Pour nettoyer les tokens invalides
      const missingTokenAdmins = [];
      let totalTokens = 0;

      // 2) Pour chaque admin, récupérer ses tokens et envoyer la notification
      for (const doc of adminDocs) {
        const uid = doc.id;
        const email = (doc.data() && doc.data().email) || null;

        const tokenDoc = await db.collection('usersToken').doc(uid).get();
        if (!tokenDoc.exists) {
          console.log(`Admin uid=${uid} (${email}) n'a pas de document de tokens`);
          missingTokenAdmins.push({ uid, email });
          continue;
        }

        const tokens = tokenDoc.data().FCMTokens || [];
        if (!tokens || tokens.length === 0) {
          console.log(`Admin uid=${uid} (${email}) a un tableau FCMTokens vide`);
          missingTokenAdmins.push({ uid, email });
          continue;
        }

        totalTokens += tokens.length;

        const notificationTitle = 'Nouvelle demande de réservation';
        const notificationBody = `Une nouvelle demande a été soumise`;

        for (const token of tokens) {
          const message = {
            token,
            notification: { title: notificationTitle, body: notificationBody },
            data: { reservationId: snapshot.id, type: 'new_reservation' },
          };

          sendPromises.push(
            admin.messaging().send(message)
              .then(() => {
                console.log(`Notification envoyée à admin uid=${uid} token=${token.substring(0, 20)}...`);
              })
              .catch(err => {
                // ✅ GÉRER LES ERREURS DE TOKEN INVALIDE
                if (err.code === 'messaging/registration-token-not-registered' ||
                    err.code === 'messaging/invalid-registration-token' ||
                    err.message === 'NotRegistered') {
                  console.warn(`Token invalide pour admin uid=${uid}, sera supprimé`, {
                    token: token.substring(0, 20) + '...',
                    errorCode: err.code
                  });
                  invalidTokens.push({ uid, token }); // ✅ Marquer pour suppression
                } else {
                  console.error(`Erreur envoi notification admin uid=${uid}`, {
                    errorCode: err.code,
                    errorMessage: err.message,
                    token: token.substring(0, 20) + '...'
                  });
                }
              })
          );
        }
      }

      await Promise.all(sendPromises);
      console.log(`Envoi terminé: ${totalTokens} notifications envoyées.`);

      // ✅ NETTOYER LES TOKENS INVALIDES
      if (invalidTokens.length > 0) {
        console.log(`Nettoyage de ${invalidTokens.length} tokens invalides`);
        
        // Grouper par uid pour optimiser les mises à jour
        const tokensByUid = {};
        invalidTokens.forEach(({ uid, token }) => {
          if (!tokensByUid[uid]) {
            tokensByUid[uid] = [];
          }
          tokensByUid[uid].push(token);
        });

        // Supprimer les tokens invalides de Firestore
        const cleanupPromises = Object.entries(tokensByUid).map(async ([uid, tokensToRemove]) => {
          try {
            const tokenDocRef = db.collection('usersToken').doc(uid);
            const tokenDoc = await tokenDocRef.get();
            
            if (tokenDoc.exists) {
              const currentTokens = tokenDoc.data().FCMTokens || [];
              const validTokens = currentTokens.filter(t => !tokensToRemove.includes(t));
              
              if (validTokens.length !== currentTokens.length) {
                await tokenDocRef.update({
                  FCMTokens: validTokens,
                  lastTokenCleanup: admin.firestore.FieldValue.serverTimestamp()
                });
                console.log(`Tokens nettoyés pour uid=${uid}: ${tokensToRemove.length} supprimés, ${validTokens.length} restants`);
              }
            }
          } catch (e) {
            console.error(`Erreur nettoyage tokens pour uid=${uid}`, e);
          }
        });

        await Promise.all(cleanupPromises);
        console.log(`Nettoyage terminé: ${invalidTokens.length} tokens supprimés`);
      }

      // 3) Fallback: prévenir admins sans token par email
      if (missingTokenAdmins.length > 0) {
        const subject = 'Nouvelle demande de réservation (fallback)';
        const html = `Une nouvelle demande (id: ${snapshot.id}) a été soumise. Vous ne recevez pas de notifications push sur cet appareil.`;
        for (const a of missingTokenAdmins) {
          if (a.email) {
            try {
              await sendMail({ to: a.email, subject, html });
              console.log(`Email de fallback envoyé à ${a.email}`);
            } catch (e) {
              console.error(`Erreur envoi email fallback à ${a.email}`, e);
            }
          }
        }
      }

    } catch (error) {
      console.error('Erreur dans Admin_Notifications:', error);
      // Ne pas throw pour éviter de bloquer la création de réservation
    }
  });
```

## 📋 Actions immédiates

1. **URGENT** : Ajouter la double vérification d'idempotence dans `creditUserForInvoice`
2. **URGENT** : Ajouter l'idempotence au niveau webhook (collection `processed_webhook_events`)
3. **IMPORTANT** : Nettoyer les tokens FCM invalides dans `Admin_Notifications`
4. **IMPORTANT** : Utiliser des transactions Firestore pour toutes les opérations de créditation

## 🔍 Vérification des doublons existants

Pour vérifier si des utilisateurs ont été crédités plusieurs fois :

```javascript
// Script de vérification (à exécuter une fois)
async function checkDuplicateCredits() {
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
        uniqueCount: uniqueInvoiceIds.length
      });
    }
  }
  
  console.log('Doublons trouvés:', duplicates);
  return duplicates;
}
```

