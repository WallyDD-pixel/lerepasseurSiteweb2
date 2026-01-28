/**
 * CORRECTIONS URGENTES
 * 
 * Ce fichier contient les corrections pour :
 * 1. Créditation multiple (idempotence stricte)
 * 2. Tokens FCM invalides (nettoyage automatique)
 * 
 * À intégrer dans votre code existant
 */

const admin = require('firebase-admin');
const db = admin.firestore();

// ============================================
// CORRECTION 1: creditUserForInvoice avec idempotence stricte
// ============================================

/**
 * Récupère les données d'abonnement depuis Firestore
 */
async function fetchAbonnementData({ abonnementId, abonnementNom }) {
  try {
    if (abonnementId) {
      const snap = await db.collection('abonnements').doc(abonnementId).get();
      if (snap.exists) {
        return { id: snap.id, data: snap.data() };
      }
    }
    
    if (abonnementNom) {
      const q = await db.collection('abonnements')
        .where('nom', '==', abonnementNom)
        .limit(1)
        .get();
      
      if (!q.empty) {
        return { id: q.docs[0].id, data: q.docs[0].data() };
      }
    }
    
    return null;
  } catch (error) {
    console.error('Erreur récupération abonnement', error, { abonnementId, abonnementNom });
    return null;
  }
}

/**
 * Récupère le userId depuis une subscription Stripe
 */
async function getUserIdFromSubscription(subscription) {
  const md = subscription?.metadata || {};
  if (md.userId) return md.userId;
  if (md.userid) return md.userid;
  
  // Fallback via email
  if (subscription?.customer_email) {
    try {
      const userRecord = await admin.auth().getUserByEmail(subscription.customer_email);
      return userRecord.uid;
    } catch (e) {
      console.warn('Could not find user by email', { email: subscription.customer_email });
    }
  }
  
  return null;
}

/**
 * VERSION CORRIGÉE : creditUserForInvoice avec idempotence stricte
 * 
 * CORRECTIONS APPLIQUÉES :
 * 1. Double vérification d'idempotence (processedInvoices + transactions)
 * 2. Transaction Firestore pour garantir l'atomicité
 * 3. Conversion correcte des dates en Timestamp Firestore
 * 4. Logging détaillé pour le debugging
 */
async function creditUserForInvoice({ userId, invoice, subscription }) {
  if (!userId) {
    console.warn('Aucun userId pour invoice', invoice.id);
    return;
  }

  const userRef = db.collection('users').doc(userId);
  
  // ✅ UTILISER UNE TRANSACTION POUR GARANTIR L'ATOMICITÉ
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    
    if (!snap.exists) {
      console.warn('User inexistant', userId);
      throw new Error(`User ${userId} not found`);
    }
    
    const userData = snap.data() || {};
    const processed = userData.processedInvoices || [];
    
    // ✅ VÉRIFICATION 1: Vérifier dans processedInvoices
    if (processed.includes(invoice.id)) {
      console.log('✅ Invoice déjà traitée - IDEMPOTENCE (processedInvoices)', {
        userId,
        invoiceId: invoice.id,
        timestamp: new Date().toISOString()
      });
      return; // ARRÊTER IMMÉDIATEMENT
    }
    
    // Déterminer abonnement
    const md = subscription.metadata || {};
    const abonnementId = userData.abonnementId || md.abonnementId || md.abonnement_id || null;
    const abonnementNomRef = userData.abonnementNom || md.abonnementNom || md.title || md.titre || null;
    const abo = await fetchAbonnementData({ abonnementId, abonnementNom: abonnementNomRef });

    if (!abo) {
      console.warn('Aucun abonnement Firestore trouvé pour invoice', {
        invoiceId: invoice.id,
        userId,
        metadata: md
      });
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

    // Calculer les périodes et convertir en Timestamp Firestore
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
    
    const currentPeriodEnd = admin.firestore.Timestamp.fromDate(new Date(subscription.current_period_end * 1000));

    // ✅ MISE À JOUR ATOMIQUE (dans la transaction)
    const updateData = {
      collectes: admin.firestore.FieldValue.increment(kg),
      reservations: admin.firestore.FieldValue.increment(collectes),
      role: role,
      abonnementId: abo.id,
      abonnementNom: role,
      abonnementDernierPaiement: admin.firestore.FieldValue.serverTimestamp(),
      subscriptionStatus: subscription.status,
      currentPeriodEnd: currentPeriodEnd,
      stripeSubscriptionId: subscription.id,
      stripeCustomerId: subscription.customer,
      processedInvoices: admin.firestore.FieldValue.arrayUnion(invoice.id), // ✅ MARQUER ICI
    };
    
    // Ajouter periodStart et periodEnd si disponibles
    if (periodStart) updateData.periodStart = periodStart;
    if (periodEnd) updateData.periodEnd = periodEnd;
    
    tx.update(userRef, updateData);
    
    console.log('✅ User crédité pour invoice', {
      userId,
      invoiceId: invoice.id,
      kg,
      collectes,
      role,
      timestamp: new Date().toISOString()
    });
  });

  // Créer la transaction APRÈS la mise à jour de l'utilisateur
  // ✅ VÉRIFICATION 2: Vérifier qu'une transaction n'existe pas déjà
  try {
    const existingTransaction = await db.collection('transactions')
      .where('stripeInvoiceId', '==', invoice.id)
      .where('userId', '==', userId)
      .limit(1)
      .get();
    
    if (!existingTransaction.empty) {
      console.log('✅ Transaction déjà existante, skip création', {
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
    
    console.log('✅ Transaction créée', {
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

// ============================================
// CORRECTION 2: Admin_Notifications avec nettoyage des tokens FCM
// ============================================

/**
 * VERSION CORRIGÉE : Admin_Notifications avec gestion des tokens FCM invalides
 * 
 * CORRECTIONS APPLIQUÉES :
 * 1. Gestion des erreurs NotRegistered
 * 2. Nettoyage automatique des tokens invalides
 * 3. Logging amélioré
 */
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
      let successCount = 0;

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
                successCount++;
                console.log(`✅ Notification envoyée à admin uid=${uid} token=${token.substring(0, 20)}...`);
              })
              .catch(err => {
                // ✅ GÉRER LES ERREURS DE TOKEN INVALIDE
                if (err.code === 'messaging/registration-token-not-registered' ||
                    err.code === 'messaging/invalid-registration-token' ||
                    err.message === 'NotRegistered' ||
                    err.code === 'messaging/invalid-argument') {
                  console.warn(`⚠️ Token invalide pour admin uid=${uid}, sera supprimé`, {
                    token: token.substring(0, 20) + '...',
                    errorCode: err.code,
                    errorMessage: err.message
                  });
                  invalidTokens.push({ uid, token }); // ✅ Marquer pour suppression
                } else {
                  console.error(`❌ Erreur envoi notification admin uid=${uid}`, {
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
      console.log(`📊 Envoi terminé: ${successCount}/${totalTokens} notifications envoyées avec succès.`);

      // ✅ NETTOYER LES TOKENS INVALIDES
      if (invalidTokens.length > 0) {
        console.log(`🧹 Nettoyage de ${invalidTokens.length} tokens invalides`);
        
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
                  lastTokenCleanup: admin.firestore.FieldValue.serverTimestamp(),
                  cleanupCount: admin.firestore.FieldValue.increment(tokensToRemove.length)
                });
                console.log(`✅ Tokens nettoyés pour uid=${uid}: ${tokensToRemove.length} supprimés, ${validTokens.length} restants`);
              }
            }
          } catch (e) {
            console.error(`❌ Erreur nettoyage tokens pour uid=${uid}`, e);
          }
        });

        await Promise.all(cleanupPromises);
        console.log(`✅ Nettoyage terminé: ${invalidTokens.length} tokens supprimés`);
      }

      // 3) Fallback: prévenir admins sans token par email (si vous avez une fonction sendMail)
      if (missingTokenAdmins.length > 0) {
        console.log(`📧 ${missingTokenAdmins.length} admins sans tokens FCM`);
        // Vous pouvez ajouter ici l'envoi d'email si nécessaire
      }

    } catch (error) {
      console.error('❌ Erreur dans Admin_Notifications:', error);
      // Ne pas throw pour éviter de bloquer la création de réservation
    }
  });

// ============================================
// EXPORT DE LA FONCTION CORRIGÉE
// ============================================

module.exports = {
  creditUserForInvoice,
  getUserIdFromSubscription,
  fetchAbonnementData
};

