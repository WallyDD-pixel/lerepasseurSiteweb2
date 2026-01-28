const functions = require('firebase-functions');
const express = require('express');
const cors = require('cors');
const app = express();
const nodemailer = require('./nodemailer');

// Ajout du middleware CORS pour toutes les routes
app.use(cors({
  origin: true, // Autorise toutes les origines, à restreindre si besoin
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Idempotency-Key'],
}));
// Gestion explicite des préflights CORS
app.options('*', cors());

// Constantes de collections utilisées plus bas (ajoutées pour éviter ReferenceError)
const COLLECTION_DEMANDE_DE_RESERVATION = "demande de reservation";
const COLLECTION_USERS = "users";
const COLLECTION_RESILIATION = "resiliation";
const COLLECTION_USERS_TOKENS = "usersToken";

// Charger .env en local si présent
try { require('dotenv').config(); } catch (e) { /* ignore if dotenv not installed in prod */ }

// IMPORTANT: ne pas parser le body JSON pour la route Stripe webhook
// afin de pouvoir vérifier la signature avec le body brut.
app.use((req, res, next) => {
  // Dans Cloud Functions, req.originalUrl peut être "/stripe/webhook".
  if (req.originalUrl && req.originalUrl.endsWith('/webhook')) {
    return next();
  }
  return express.json()(req, res, next);
});

// Initialisation Stripe - AMÉLIORATION: Lecture depuis Firestore avec fallback sur functions.config()
const Stripe = require('stripe');
const cfg = (functions.config && functions.config()) || {};

// ✅ NOUVEAU: Variables globales pour Stripe (rechargées dynamiquement depuis Firestore)
let stripeSecret = (cfg.stripe && cfg.stripe.secret) || '';
let stripeWebhookSecret = (cfg.stripe && cfg.stripe.webhook_secret) || '';
let stripe = null;
let IS_LIVE_MODE = false;

// Initialiser Firebase Admin pour lire depuis Firestore
const admin = require('firebase-admin');
try { admin.initializeApp(); } catch (e) { /* ignore si déjà initialisé */ }
const db = admin.firestore();

// ✅ NOUVEAU: Fonction pour charger la config depuis Firestore (appelée au démarrage et à la demande)
async function loadStripeConfigFromFirestore() {
  try {
    const configDoc = await db.collection('config').doc('stripe').get();
    if (configDoc.exists) {
      const config = configDoc.data();
      
      // ✅ NOUVEAU: Support de la structure test/live
      const activeMode = config.activeMode || config.mode || 'test';
      const isLiveMode = activeMode === 'live';
      
      // Récupérer les clés selon le mode actif
      let secretKey = '';
      let webhookSecret = '';
      
      if (isLiveMode && config.live) {
        secretKey = config.live.secretKey || '';
        webhookSecret = config.live.webhookSecret || '';
      } else if (config.test) {
        secretKey = config.test.secretKey || '';
        webhookSecret = config.test.webhookSecret || '';
      }
      
      // Fallback sur l'ancienne structure (compatibilité)
      if (!secretKey && config.secretKey) {
        secretKey = config.secretKey;
        webhookSecret = config.webhookSecret || '';
      }
      
      if (secretKey) {
        stripeSecret = secretKey;
        stripeWebhookSecret = webhookSecret;
        IS_LIVE_MODE = stripeSecret.startsWith('sk_live_');
        stripe = Stripe(stripeSecret);
        console.log('[Stripe] Configuration chargée depuis Firestore - Mode:', IS_LIVE_MODE ? 'LIVE' : 'TEST', '(activeMode:', activeMode + ')');
        return true;
      }
    }
  } catch (error) {
    console.warn('[Stripe] Erreur lecture Firestore:', error.message);
  }
  return false;
}

// Initialiser Stripe au démarrage
(async () => {
  // Essayer Firestore en premier
  const loaded = await loadStripeConfigFromFirestore();
  
  // Si pas trouvé dans Firestore, utiliser functions.config()
  if (!loaded) {
    if (!stripeSecret) {
      console.error('Stripe secret key not set. Configure via Firestore (config/stripe) ou `firebase functions:config:set stripe.secret="sk_live_..."` et redeploy.');
      // Ne pas throw pour permettre le démarrage, mais les fonctions Stripe échoueront
    } else {
      IS_LIVE_MODE = stripeSecret.startsWith('sk_live_');
      stripe = Stripe(stripeSecret);
      console.log('[Stripe] Initialisé depuis functions.config() - Mode:', IS_LIVE_MODE ? 'LIVE' : 'TEST');
    }
  }
})();

// ✅ NOUVEAU: Fonction pour recharger Stripe depuis Firestore (pour changement dynamique)
async function reloadStripeFromFirestore() {
  return await loadStripeConfigFromFirestore();
}

// ✅ NOUVEAU: Fonction helper pour obtenir le webhook secret (avec rechargement si nécessaire)
async function getWebhookSecret() {
  if (!stripeWebhookSecret) {
    await loadStripeConfigFromFirestore();
  }
  return stripeWebhookSecret || (cfg.stripe && cfg.stripe.webhook_secret) || null;
}

// Firebase Admin déjà initialisé plus haut pour lire la config Stripe

// Helper: assurer la création/récup d'un customer Stripe pour un userId donné
async function ensureStripeCustomerForUser(userId, { forceNew = false } = {}) {
  try {
    if (!userId) return null;
    const userRef = db.collection('users').doc(String(userId));
    const snap = await userRef.get();
    const data = snap.exists ? (snap.data() || {}) : {};

    const preferredField = IS_LIVE_MODE ? 'stripeCustomerId_live' : 'stripeCustomerId_test';
    let stripeCustomerId = !forceNew ? (data[preferredField] || null) : null;

    // Legacy: ancien champ générique
    const legacyId = !forceNew ? (data.stripeCustomerId || data.stripe_customer_id || null) : null;

    // Si aucun ID préféré mais un legacy est présent, vérifier s'il existe bien côté Stripe (mode courant)
    if (!stripeCustomerId && legacyId) {
      try {
        // S'assurer que stripe est initialisé
        if (!stripe) {
          await reloadStripeFromFirestore();
          if (!stripe) {
            console.warn('Stripe non initialisé pour retrieve customer');
            return null;
          }
        }
        const c = await stripe.customers.retrieve(legacyId);
        if (c && !c.deleted) {
          stripeCustomerId = legacyId;
          await userRef.set({ [preferredField]: legacyId }, { merge: true });
          console.log('Customer legacy validé et persisté dans', preferredField, 'pour user', userId, legacyId);
        }
      } catch (e) {
        console.warn('Legacy customer invalide/non trouvé (mode courant) pour user', userId, legacyId, e.message);
      }
    }

    if (stripeCustomerId && !forceNew) return stripeCustomerId;

    // Créer un nouveau customer
    let email = null;
    try {
      const rec = await admin.auth().getUser(String(userId));
      email = rec.email || null;
    } catch (e) {
      console.warn('ensureStripeCustomerForUser: impossible de récupérer le profil auth pour', userId, e.message);
    }

    // S'assurer que stripe est initialisé
    if (!stripe) {
      await reloadStripeFromFirestore();
      if (!stripe) {
        console.error('Stripe non initialisé pour create customer');
        return null;
      }
    }
    
    const customer = await stripe.customers.create({
      email: email || undefined,
      metadata: { userId: String(userId) },
    });

    const updatePayload = { [preferredField]: customer.id, stripeCustomerId: customer.id };
    await userRef.set(updatePayload, { merge: true });
    console.log('Stripe customer créé pour user', userId, customer.id, '(champ:', preferredField + ')');
    return customer.id;
  } catch (e) {
    console.error('ensureStripeCustomerForUser error', e);
    return null;
  }
}

// ----------------- Helpers abonnement / factures -----------------
async function getUserIdFromSubscription(subscription) {
  // Priorité: metadata.userId puis metadata.userid puis customer_email fallback
  const md = subscription && subscription.metadata ? subscription.metadata : {};
  if (md.userId) return md.userId;
  if (md.userid) return md.userid;
  // Essayer via email si présent
  if (subscription && subscription.customer_email) {
    try { const rec = await admin.auth().getUserByEmail(subscription.customer_email); return rec.uid; } catch (_) { }
  }
  return null;
}

async function fetchAbonnementData({ abonnementId, abonnementNom }) {
  if (abonnementId) {
    const snap = await db.collection('abonnements').doc(abonnementId).get();
    if (snap.exists) return { id: snap.id, data: snap.data() };
  }
  if (abonnementNom) {
    const q = await db.collection('abonnements').where('nom', '==', abonnementNom).limit(1).get();
    if (!q.empty) return { id: q.docs[0].id, data: q.docs[0].data() };
  }
  return null;
}

async function creditUserForInvoice({ userId, invoice, subscription }) {
  if (!userId) { console.warn('Aucun userId pour invoice', invoice.id); return; }
  const userRef = db.collection('users').doc(userId);
  
  // ✅ CORRECTION: Récupérer les données de l'abonnement AVANT la transaction pour pouvoir les utiliser après
  let abo = null;
  let aboData = {};
  let role = '';
  
  try {
    const userDoc = await userRef.get();
    if (!userDoc.exists) { console.warn('User inexistant', userId); return; }
    const userData = userDoc.data() || {};
    const md = subscription.metadata || {};
    const abonnementId = userData.abonnementId || md.abonnementId || md.abonnement_id || null;
    const abonnementNomRef = userData.abonnementNom || md.abonnementNom || md.title || md.titre || null;
    abo = await fetchAbonnementData({ abonnementId, abonnementNom: abonnementNomRef });
    
    if (abo) {
      aboData = abo.data || {};
      role = aboData.nom || abonnementNomRef || userData.role || '';
    }
  } catch (e) {
    console.warn('Erreur récupération données abonnement:', e);
  }
  
  await db.runTransaction(async tx => {
    const snap = await tx.get(userRef);
    if (!snap.exists) { console.warn('User inexistant', userId); return; }
    const userData = snap.data() || {};
    const processed = userData.processedInvoices || [];
    if (processed.includes(invoice.id)) {
      console.log('Invoice déjà traitée', invoice.id);
      return; // idempotence
    }

    if (!abo) {
      console.warn('Aucun abonnement Firestore trouvé pour invoice', invoice.id);
      // On marque quand même comme traité pour éviter boucle
      tx.update(userRef, { processedInvoices: admin.firestore.FieldValue.arrayUnion(invoice.id) });
      return;
    }

    const kg = Number(aboData.kg || 0);
    const collectes = Number(aboData.collectes || 0);

    // ✅ CORRECTION: Conversion des dates en Timestamp Firestore au lieu de Date
    const currentPeriodEnd = admin.firestore.Timestamp.fromDate(new Date(subscription.current_period_end * 1000));

    // Mise à jour user (mapping historique: kg -> collectes, collectes -> reservations si c'était le sens voulu; ici on applique sens logique direct)
    tx.update(userRef, {
      collectes: admin.firestore.FieldValue.increment(kg), // si votre ancienne logique inversait, ajustez ici
      reservations: admin.firestore.FieldValue.increment(collectes),
      role: role,
      abonnementId: abo.id,
      abonnementNom: role,
      abonnementDernierPaiement: admin.firestore.FieldValue.serverTimestamp(),
      subscriptionStatus: subscription.status,
      currentPeriodEnd: currentPeriodEnd, // ✅ CORRECTION: Utilise Timestamp Firestore
      stripeSubscriptionId: subscription.id,
      stripeCustomerId: subscription.customer,
      processedInvoices: admin.firestore.FieldValue.arrayUnion(invoice.id),
    });
  });

  // ✅ CORRECTION: Vérifier qu'une transaction n'existe pas déjà avant de créer
  try {
    const existingTransaction = await db.collection('transactions')
      .where('stripeInvoiceId', '==', invoice.id)
      .where('userId', '==', userId)
      .limit(1)
      .get();
    
    if (!existingTransaction.empty) {
      console.log('Transaction déjà existante pour invoice', invoice.id, 'userId', userId, '- skip création');
      return; // Déjà créée, éviter doublon
    }

    const typeTx = invoice.billing_reason === 'subscription_create' ? 'Abonnement initial' : 'Renouvellement';
    
    // ✅ CORRECTION: Conversion des dates en Timestamp Firestore
    let periodStart = null;
    let periodEnd = null;
    if (invoice.lines && invoice.lines.data && invoice.lines.data[0] && invoice.lines.data[0].period) {
      periodStart = admin.firestore.Timestamp.fromDate(new Date(invoice.lines.data[0].period.start * 1000));
      periodEnd = admin.firestore.Timestamp.fromDate(new Date(invoice.lines.data[0].period.end * 1000));
    }
    
    // ✅ CORRECTION: Récupérer les données de l'abonnement pour kg et collectes (déjà récupérées plus haut)
    const aboData = abo.data || {};
    const transactionKg = Number(aboData.kg || 0);
    const transactionCollectes = Number(aboData.collectes || 0);
    const roleName = aboData.nom || subscription.metadata && (subscription.metadata.abonnementNom || subscription.metadata.title) || null;
    
    await db.collection('transactions').add({
      userId,
      stripeSubscriptionId: subscription.id,
      stripeInvoiceId: invoice.id,
      montant: (invoice.amount_paid || invoice.amount_due || 0) / 100,
      type: typeTx,
      title: roleName, // ✅ CORRECTION: Ajouter le champ title
      role: roleName,
      kg: transactionKg, // ✅ CORRECTION: Ajouter le champ kg
      reservations: transactionCollectes, // ✅ CORRECTION: Ajouter le champ reservations (collectes)
      periodStart: periodStart, // ✅ CORRECTION: Utilise Timestamp Firestore
      periodEnd: periodEnd, // ✅ CORRECTION: Utilise Timestamp Firestore
      transactionDate: admin.firestore.FieldValue.serverTimestamp(),
      isSubscription: true,
    });
  } catch (e) { 
    console.warn('Erreur ajout transaction invoice', e); 
  }
}
// ---------------------------------------------------------------

// Health check simple pour vérifier que la Function répond
app.get('/', (req, res) => {
  res.json({ ok: true, message: 'API fonctionnelle — Stripe Checkout disponible si configuré.' });
});

app.get('/health', (req, res) => {
  res.json({ status: 'healthy' });
});

// Endpoint pour récupérer la clé publique Stripe (peut être publique)
app.get('/stripe-public-key', (req, res) => {
  // ✅ RECOMMANDATION: Déplacer cette clé vers functions.config() pour faciliter la gestion
  // Pour l'instant, on la retourne en dur mais idéalement:
  // const stripePublicKey = (cfg.stripe && cfg.stripe.public_key) || 'pk_live_...';
  const stripePublicKey = (cfg.stripe && cfg.stripe.public_key) || 'VOTRE_CLE_STRIPE_PUBLIQUE'; // À configurer via Firestore ou functions.config()
  res.json({ publicKey: stripePublicKey });
});

// Endpoint pour créer une session Checkout hébergée
app.post('/create-checkout-session', async (req, res) => {
  try {
    if (!stripe) {
      // Essayer de recharger depuis Firestore
      await reloadStripeFromFirestore();
      if (!stripe) return res.status(500).json({ error: 'Stripe secret key not configured on server.' });
    }

    const { items, success_url, cancel_url } = req.body || {};
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items (array) requis. Exemple: [{ name: "T-shirt", price: 1500, currency: "eur", quantity: 1 }] or use price_id' });
    }

    const line_items = items.map(item => {
      const quantity = item.quantity && Number(item.quantity) > 0 ? Number(item.quantity) : 1;

      if (item.price_id) {
        return { price: item.price_id, quantity };
      }

      if (item.price == null || !item.currency || !item.name) {
        throw new Error('Chaque item doit contenir (price, currency, name) ou price_id');
      }

      return {
        price_data: {
          currency: item.currency,
            product_data: { name: item.name },
            unit_amount: Number(item.price),
        },
        quantity,
      };
    });

    const host = req.get('host');
    const proto = req.headers['x-forwarded-proto'] || req.protocol;
    const defaultOrigin = `${proto}://${host}`;

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items,
      mode: 'payment',
      success_url: success_url || `${defaultOrigin}/success`,
      cancel_url: cancel_url || `${defaultOrigin}/cancel.html`,
      metadata: { items: JSON.stringify(items) }
    });

    return res.json({ url: session.url });
  } catch (err) {
    console.error('create-checkout-session error:', err);
    return res.status(500).json({ error: err.message || String(err) });
  }
});

// Endpoint pour créer une session Checkout pour les produits
app.post('/create-checkout-session-produits', async (req, res) => {
  try {
    if (!stripe) {
      // Essayer de recharger depuis Firestore
      await reloadStripeFromFirestore();
      if (!stripe) return res.status(500).json({ error: 'Stripe secret key not configured on server.' });
    }

    const { items, amount, description, email, title, userId } = req.body || {};
    
    // ✅ CORRECTION: Gérer les items avec productId OU les paramètres legacy (amount, title, etc.)
    let line_items = [];
    let metadataItems = [];

    if (items && Array.isArray(items) && items.length > 0) {
      // Nouveau format avec items
      for (const item of items) {
        const productId = item.productId;
        const quantity = item.quantity && Number(item.quantity) > 0 ? Number(item.quantity) : 1;

        if (!productId) {
          throw new Error('Chaque item doit contenir un productId');
        }

        // Récupérer les détails du produit depuis Firestore
        const productDoc = await db.collection('produits').doc(productId).get();
        if (!productDoc.exists) {
          throw new Error(`Produit non trouvé: ${productId}`);
        }
        const productData = productDoc.data();
        const unit_amount = Math.round(Number(productData.prix) * 100);

        if (unit_amount <= 0) {
          throw new Error(`Prix invalide pour le produit ${productId}`);
        }

        line_items.push({
          price_data: {
            currency: 'eur',
            product_data: {
              name: productData.nom || title || 'Produit',
              description: productData.description || description || '',
              images: productData.image ? [productData.image] : [],
            },
            unit_amount: unit_amount,
          },
          quantity,
        });

        metadataItems.push({
          productId: productId,
          name: productData.nom,
          price: productData.prix,
          quantity: quantity,
          kg: productData.kg || 0,
          collectes: productData.collectes || 0,
          reservations: productData.reservations || 0
        });
      }
    } else {
      // Format legacy (pour compatibilité)
      if (!amount || Number(amount) <= 0) {
        return res.status(400).json({ error: 'Montant invalide ou items manquants' });
      }

      const amountInCents = Math.round(Number(amount) * 100);
      line_items.push({
        price_data: {
          currency: 'eur',
          product_data: {
            name: title || description || 'Produit',
            description: description || ''
          },
          unit_amount: amountInCents,
        },
        quantity: 1,
      });

      metadataItems.push({
        name: title || description || 'Produit',
        price: Number(amount),
        quantity: 1,
        kg: 0,
        collectes: 0,
        reservations: 0
      });
    }

    const host = req.get('host');
    const proto = req.headers['x-forwarded-proto'] || req.protocol;
    const defaultOrigin = `${proto}://${host}`;

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items,
      mode: 'payment',
      success_url: `${defaultOrigin}/success.html`,
      cancel_url: `${defaultOrigin}/cancel.html`,
      customer_email: email || undefined,
      metadata: {
        items: JSON.stringify(metadataItems),
        ...(userId ? { userId: String(userId) } : {}),
        type: 'produit'
      }
    });

    return res.json({ id: session.id, url: session.url });
  } catch (err) {
    console.error('create-checkout-session-produits error:', err);
    return res.status(500).json({ error: err.message || String(err) });
  }
});

// Endpoint ajouté pour compatibilité avec le client Flutter qui appelle /create-payment-intent
app.post('/create-payment-intent', async (req, res) => {
  try {
    if (!stripe) {
      // Essayer de recharger depuis Firestore
      await reloadStripeFromFirestore();
      if (!stripe) return res.status(500).json({ error: 'Stripe secret key not configured on server.' });
    }

    const { items, currency: bodyCurrency, userId } = req.body || {};
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items (array) requis. Exemple: [{ name: "T-shirt", price: 1500, currency: "eur", quantity: 1 }]'});
    }

    const hasPriceId = items.some(i => i.price_id);
    if (hasPriceId) {
      return res.status(400).json({ error: 'Items with price_id are not supported by /create-payment-intent. Use /create-checkout-session or send explicit price values.' });
    }

    // ✅ CORRECTION: Valider les prix côté serveur en récupérant les produits depuis Firestore
    let calculatedAmount = 0;
    const validatedItems = [];
    
    for (const item of items) {
      if (item.productId) {
        try {
          const productDoc = await db.collection('products').doc(String(item.productId)).get();
          if (productDoc.exists) {
            const productData = productDoc.data();
            const productPrice = Number(productData.prix) || 0;
            const requestedPrice = Number(item.price) || 0;
            
            // ✅ VALIDATION: Vérifier que le prix correspond (tolérance de 1 centime)
            if (productPrice > 0 && Math.abs(productPrice * 100 - requestedPrice) > 1) {
              console.warn(`⚠️ Prix incohérent pour produit ${item.productId}: demandé ${requestedPrice/100}€, prix réel ${productPrice}€`);
              // Utiliser le prix réel du produit pour sécurité
              calculatedAmount += Math.round(productPrice * 100) * (Number(item.quantity) || 1);
            } else {
              calculatedAmount += requestedPrice * (Number(item.quantity) || 1);
            }
            
            validatedItems.push({
              ...item,
              validatedPrice: productPrice > 0 ? Math.round(productPrice * 100) : requestedPrice
            });
          } else {
            // Produit non trouvé, utiliser le prix fourni mais logger un avertissement
            console.warn(`Produit ${item.productId} non trouvé, utilisation du prix fourni`);
            calculatedAmount += (Number(item.price) || 0) * (Number(item.quantity) || 1);
            validatedItems.push(item);
          }
        } catch (productError) {
          console.error(`Erreur validation produit ${item.productId}:`, productError);
          calculatedAmount += (Number(item.price) || 0) * (Number(item.quantity) || 1);
          validatedItems.push(item);
        }
      } else {
        // Pas de productId, utiliser le prix fourni
        calculatedAmount += (Number(item.price) || 0) * (Number(item.quantity) || 1);
        validatedItems.push(item);
      }
    }

    if (calculatedAmount <= 0) return res.status(400).json({ error: 'Montant total invalide.' });

    const currency = (typeof bodyCurrency === 'string' && bodyCurrency) || (items[0] && items[0].currency) || 'eur';

    // Idempotency key (si fournie par le client) pour éviter les doublons en cas de retry
    const idempotencyKey = req.headers['idempotency-key'] || req.headers['x-idempotency-key'] || null;
    if (!idempotencyKey) {
      console.warn('Avertissement: aucune Idempotency-Key fournie. Recommandé d\'en envoyer une depuis le client.');
    }

    // Attacher à un customer pour la traçabilité (si userId présent)
    let customerId = null;
    if (userId) {
      customerId = await ensureStripeCustomerForUser(String(userId));
    }

    const params = {
      amount: calculatedAmount, // ✅ Utiliser le montant validé
      currency,
      // Utiliser les moyens de paiement automatiques (recommandé par Stripe)
      automatic_payment_methods: { enabled: true },
      // payment_method_types: ['card'], // alternative si vous souhaitez forcer uniquement la carte
      metadata: {
        items: JSON.stringify(validatedItems), // ✅ Utiliser les items validés
        ...(userId ? { userId: String(userId) } : {}),
      },
      ...(customerId ? { customer: customerId } : {}),
    };

    const options = idempotencyKey ? { idempotencyKey: String(idempotencyKey) } : undefined;

    let paymentIntent;
    try {
      paymentIntent = await stripe.paymentIntents.create(params, options);
    } catch (err) {
      // Log détaillé pour diagnostiquer
      console.error('create-payment-intent PI.create error:', {
        type: err.type,
        code: err.code,
        message: err.message,
        param: err.param,
        requestId: err.requestId,
        statusCode: err.statusCode,
      });

      // Cas fréquent: customer inexistant (ex: ID test stocké alors qu'on est en LIVE)
      const msg = (err && err.message) ? String(err.message) : '';
      const isMissingCustomer = (err && err.code === 'resource_missing' && err.param === 'customer') || /No such customer/i.test(msg);
      if (userId && isMissingCustomer) {
        console.warn('Customer invalide/manquant pour user', userId, '— recréation puis retry');
        try {
          const newCustomerId = await ensureStripeCustomerForUser(String(userId), { forceNew: true });
          if (newCustomerId) {
            const retryParams = { ...params, customer: newCustomerId };
            paymentIntent = await stripe.paymentIntents.create(retryParams, options);
          }
        } catch (e2) {
          console.error('Retry après recréation customer a échoué:', { message: e2.message, code: e2.code, param: e2.param });
          throw e2;
        }
      } else {
        throw err;
      }
    }

    console.log('PaymentIntent créé:', paymentIntent.id, paymentIntent.status, paymentIntent.amount, paymentIntent.currency, 'livemode:', paymentIntent.livemode, 'userId:', userId || 'n/a', 'customer:', (paymentIntent.customer || customerId || 'n/a'), 'idempotencyKey:', idempotencyKey || 'n/a');
    return res.json({ clientSecret: paymentIntent.client_secret, id: paymentIntent.id });
  } catch (err) {
    console.error('create-payment-intent error:', {
      type: err.type,
      code: err.code,
      message: err.message || String(err),
      param: err.param,
      requestId: err.requestId,
      statusCode: err.statusCode,
    });
    return res.status(500).json({ error: err.message || String(err) });
  }
});

// Webhook Stripe étendu (paiements one-shot + abonnements) avec vérification de signature.
// IMPORTANT: cette route doit recevoir le body brut (raw) pour valider la signature.
app.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const sig = req.headers['stripe-signature'];

    // PROD STRICTE: exiger le webhook secret depuis functions.config
    const endpointSecret = (cfg.stripe && cfg.stripe.webhook_secret) || null;
    if (!endpointSecret) {
      console.error('STRIPE_WEBHOOK_SECRET non configuré dans functions:config.');
      return res.status(500).send('Server misconfigured: missing STRIPE_WEBHOOK_SECRET');
    }

    let event;
    try {
      // IMPORTANT en Cloud Functions: utiliser req.rawBody
      event = stripe.webhooks.constructEvent(req.rawBody, sig, endpointSecret);
    } catch (err) {
      console.error('Webhook signature verification failed:', err.message);
      return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    if (!event || !event.type) {
      return res.status(400).send('Event invalide');
    }

    // ✅ CORRECTION: Idempotence au niveau webhook - vérifier si l'événement a déjà été traité
    const eventId = event.id;
    const processedEventsRef = db.collection('processed_webhook_events').doc(eventId);
    const processedEvent = await processedEventsRef.get();
    
    if (processedEvent.exists) {
      console.log('Event déjà traité - IDEMPOTENCE', { eventId, eventType: event.type });
      return res.json({ received: true, duplicate: true });
    }
    
    // Marquer comme traité AVANT le traitement pour éviter les doublons
    await processedEventsRef.set({
      processedAt: admin.firestore.FieldValue.serverTimestamp(),
      eventType: event.type,
      livemode: event.livemode
    });

    // Abonnements: invoice.payment_succeeded (inclut subscription_create)
    if (event.type === 'invoice.payment_succeeded') {
      const invoice = event.data && event.data.object;
      if (invoice && invoice.subscription) {
        try {
          const subscription = await stripe.subscriptions.retrieve(invoice.subscription, { expand: ['latest_invoice.payment_intent'] });
          let userId = await getUserIdFromSubscription(subscription);

          // Fallback via email dans la facture
          if (!userId && invoice.customer_email) {
            try { const rec = await admin.auth().getUserByEmail(invoice.customer_email); userId = rec.uid; } catch (_) {}
          }

          await creditUserForInvoice({ userId, invoice, subscription });
          
          // ✅ Envoyer un email de confirmation d'abonnement à l'utilisateur
          if (userId) {
            try {
              const userDoc = await db.collection(COLLECTION_USERS).doc(userId).get();
              if (userDoc.exists) {
                const userData = userDoc.data();
                const userName = `${userData.prenom || ''} ${userData.nom || ''}`.trim() || userData.email || 'Cher client';
                const userEmail = userData.email || invoice.customer_email;
                const subscriptionName = subscription.metadata?.abonnementNom || subscription.metadata?.title || 'Votre abonnement';
                const amount = (invoice.amount_paid || invoice.amount_due || 0) / 100;
                const isInitial = invoice.billing_reason === 'subscription_create';
                
                if (userEmail) {
                  const subject = isInitial ? `Confirmation de votre abonnement ${subscriptionName}` : `Renouvellement de votre abonnement ${subscriptionName}`;
                  const content = `
                    <h1>${isInitial ? 'Abonnement confirmé !' : 'Abonnement renouvelé !'}</h1>
                    <div class="highlight-box">
                      <p style="font-size: 18px; margin: 0;"><strong>${userName}</strong>, ${isInitial ? 'votre abonnement a été activé avec succès !' : 'votre abonnement a été renouvelé avec succès !'}</p>
                    </div>
                    <div class="details-box">
                      <h2 style="color: #1E3A8A; margin-top: 0;">Détails de ${isInitial ? 'l\'abonnement' : 'le renouvellement'}</h2>
                      <p><strong>Type d'abonnement:</strong> ${subscriptionName}</p>
                      <p><strong>Montant:</strong> ${amount.toFixed(2)} €</p>
                      <p><strong>Date de paiement:</strong> ${new Date().toLocaleDateString('fr-FR')}</p>
                      <p><strong>Numéro de facture:</strong> ${invoice.id}</p>
                    </div>
                    <p>Merci pour votre confiance ! Vous pouvez maintenant profiter de tous les avantages de votre abonnement.</p>
                  `;
                  
                  const html = getEmailTemplate({
                    title: isInitial ? 'Confirmation d\'abonnement' : 'Renouvellement d\'abonnement',
                    content: content,
                    buttonText: 'Voir mon abonnement',
                    buttonUrl: 'https://le-repasseur.fr',
                    footerText: 'Merci de nous faire confiance pour prendre soin de votre linge.'
                  });
                  
                  await sendMail({ to: userEmail, subject, html });
                }
              }
            } catch (emailError) {
              console.error('Erreur envoi email confirmation abonnement', emailError);
            }
          }
        } catch (e) {
          console.error('Erreur traitement invoice.payment_succeeded', e);
        }
      }
    }

    // Checkout (one-shot) hébergé
    if (event.type === 'checkout.session.completed') {
      const session = event.data && event.data.object;
      if (session && session.metadata && session.metadata.items) {
        let items = [];
        try { items = JSON.parse(session.metadata.items); } catch (e) { console.warn('Impossible de parser metadata.items', e); }
        
        const userId = (session.metadata && session.metadata.userId) ? String(session.metadata.userId) : null;
        
        // ✅ CORRECTION: Vérifier l'idempotence
        const existingTransaction = await db.collection('transactions')
          .where('checkoutSessionId', '==', session.id)
          .where('userId', '==', userId || '')
          .limit(1)
          .get();
        
        if (!existingTransaction.empty) {
          console.log('Transaction déjà existante pour checkout session', session.id, 'userId', userId, '- skip traitement');
          return res.json({ received: true, duplicate: true });
        }
        
        // ✅ CORRECTION: Récupérer les données produits et créer les transactions
        const productData = [];
        let totalAmount = 0;
        
        for (const item of items) {
          if (item.productId) {
            const qty = Number(item.quantity) || 1;
            const price = Number(item.price) || 0;
            totalAmount += price * qty;
            
            // Récupérer les données du produit depuis Firestore
            try {
              const productDoc = await db.collection('products').doc(String(item.productId)).get();
              if (productDoc.exists) {
                const productInfo = productDoc.data();
                productData.push({
                  productId: item.productId,
                  name: item.name || productInfo.nom || 'Produit',
                  price: price / 100,
                  quantity: qty,
                  kg: Number(productInfo.kg) || 0,
                  collectes: Number(productInfo.collectes) || 0,
                  reservations: Number(productInfo.reservations) || Number(productInfo.collectes) || 0
                });
              }
            } catch (productError) {
              console.error(`Erreur récupération produit ${item.productId}:`, productError);
            }
            
            // Incrémenter le compteur de ventes
            const docRef = db.collection('products').doc(String(item.productId));
            await docRef.set({ sold: admin.firestore.FieldValue.increment(qty) }, { merge: true });
            console.log(`Incrémenté sold de ${qty} pour product ${item.productId}`);
          }
        }
        
        // ✅ CORRECTION: Créer les transactions Firestore
        if (userId && productData.length > 0) {
          try {
            let totalKg = 0;
            let totalReservations = 0;
            
            for (const prod of productData) {
              totalKg += prod.kg * prod.quantity;
              totalReservations += prod.reservations * prod.quantity;
              
              await db.collection('transactions').add({
                userId: userId,
                checkoutSessionId: session.id,
                montant: prod.price * prod.quantity,
                type: 'Produit',
                title: prod.name,
                kg: prod.kg * prod.quantity,
                reservations: prod.reservations * prod.quantity,
                productId: prod.productId,
                quantity: prod.quantity,
                transactionDate: admin.firestore.FieldValue.serverTimestamp(),
                isSubscription: false,
              });
            }
            
            // Mettre à jour les crédits de l'utilisateur
            if (totalKg > 0 || totalReservations > 0) {
              const userRef = db.collection('users').doc(userId);
              await userRef.set({
                collectes: admin.firestore.FieldValue.increment(totalKg),
                reservations: admin.firestore.FieldValue.increment(totalReservations)
              }, { merge: true });
            }
          } catch (transactionError) {
            console.error('Erreur création transaction checkout:', transactionError);
          }
        }
      }
    }

    // PaymentIntent direct (one-shot)
    if (event.type === 'payment_intent.succeeded') {
      const pi = event.data && event.data.object;
      if (pi && pi.metadata && pi.metadata.items) {
        let items = [];
        try { items = JSON.parse(pi.metadata.items); } catch (e) { console.warn('Impossible de parser payment_intent.metadata.items', e); }
        
        const userId = (pi.metadata && pi.metadata.userId) ? String(pi.metadata.userId) : null;
        let totalAmount = 0;
        let productNames = [];
        
        // ✅ CORRECTION: Vérifier l'idempotence - éviter les transactions en double
        const existingTransaction = await db.collection('transactions')
          .where('paymentIntentId', '==', pi.id)
          .where('userId', '==', userId || '')
          .limit(1)
          .get();
        
        if (!existingTransaction.empty) {
          console.log('Transaction déjà existante pour payment_intent', pi.id, 'userId', userId, '- skip traitement');
          return res.json({ received: true, duplicate: true });
        }
        
        // ✅ CORRECTION: Récupérer les données produits depuis Firestore et valider les montants
        const productData = [];
        for (const item of items) {
          if (item.productId) {
            const qty = Number(item.quantity) || 1;
            const price = Number(item.price) || 0;
            totalAmount += price * qty;
            productNames.push(`${item.name || 'Produit'} (x${qty})`);
            
            // Récupérer les données du produit depuis Firestore
            try {
              const productDoc = await db.collection('products').doc(String(item.productId)).get();
              if (productDoc.exists) {
                const productInfo = productDoc.data();
                const productPrice = Number(productInfo.prix) || 0;
                
                // ✅ VALIDATION: Vérifier que le prix payé correspond au prix du produit
                if (productPrice > 0 && Math.abs(productPrice - (price / 100)) > 0.01) {
                  console.warn(`⚠️ Prix incohérent pour produit ${item.productId}: payé ${price / 100}€, attendu ${productPrice}€`);
                }
                
                productData.push({
                  productId: item.productId,
                  name: item.name || productInfo.nom || 'Produit',
                  price: price / 100,
                  quantity: qty,
                  kg: Number(productInfo.kg) || 0,
                  collectes: Number(productInfo.collectes) || 0,
                  reservations: Number(productInfo.reservations) || Number(productInfo.collectes) || 0
                });
              } else {
                // Produit non trouvé, utiliser les valeurs par défaut
                productData.push({
                  productId: item.productId,
                  name: item.name || 'Produit',
                  price: price / 100,
                  quantity: qty,
                  kg: 0,
                  collectes: 0,
                  reservations: 0
                });
                console.warn(`Produit ${item.productId} non trouvé dans Firestore`);
              }
            } catch (productError) {
              console.error(`Erreur récupération produit ${item.productId}:`, productError);
              productData.push({
                productId: item.productId,
                name: item.name || 'Produit',
                price: price / 100,
                quantity: qty,
                kg: 0,
                collectes: 0,
                reservations: 0
              });
            }
            
            // Incrémenter le compteur de ventes
            const docRef = db.collection('products').doc(String(item.productId));
            await docRef.set({ sold: admin.firestore.FieldValue.increment(qty) }, { merge: true });
            console.log(`Incrémenté sold de ${qty} pour product ${item.productId} (payment_intent)`);
          }
        }
        
        // ✅ CORRECTION: Créer une transaction Firestore pour chaque produit acheté
        if (userId && productData.length > 0) {
          try {
            // Calculer les totaux kg et collectes
            let totalKg = 0;
            let totalReservations = 0;
            const productTitles = [];
            
            for (const prod of productData) {
              totalKg += prod.kg * prod.quantity;
              totalReservations += prod.reservations * prod.quantity;
              productTitles.push(prod.name);
            }
            
            // Créer une transaction par produit ou une transaction globale
            for (const prod of productData) {
              await db.collection('transactions').add({
                userId: userId,
                paymentIntentId: pi.id,
                montant: prod.price * prod.quantity,
                type: 'Produit',
                title: prod.name,
                kg: prod.kg * prod.quantity,
                reservations: prod.reservations * prod.quantity,
                productId: prod.productId,
                quantity: prod.quantity,
                transactionDate: admin.firestore.FieldValue.serverTimestamp(),
                isSubscription: false,
              });
              
              console.log(`✅ Transaction créée pour produit ${prod.productId}: ${prod.name}, ${prod.kg * prod.quantity}kg, ${prod.reservations * prod.quantity} collectes`);
            }
            
            // ✅ Mettre à jour les crédits de l'utilisateur
            if (totalKg > 0 || totalReservations > 0) {
              const userRef = db.collection('users').doc(userId);
              await userRef.set({
                collectes: admin.firestore.FieldValue.increment(totalKg),
                reservations: admin.firestore.FieldValue.increment(totalReservations)
              }, { merge: true });
              console.log(`✅ Crédits ajoutés pour user ${userId}: +${totalKg}kg, +${totalReservations} collectes`);
            }
          } catch (transactionError) {
            console.error('Erreur création transaction produit:', transactionError);
            // Ne pas throw pour ne pas bloquer le processus
          }
        }

        // ✅ Envoyer un email de confirmation d'achat à l'utilisateur
        if (userId && items.length > 0) {
          try {
            const userDoc = await db.collection(COLLECTION_USERS).doc(userId).get();
            if (userDoc.exists) {
              const userData = userDoc.data();
              const userName = `${userData.prenom || ''} ${userData.nom || ''}`.trim() || userData.email || 'Cher client';
              const userEmail = userData.email;
              
              if (userEmail) {
                const subject = 'Confirmation de votre achat';
                const content = `
                  <h1>Commande confirmée !</h1>
                  <div class="highlight-box">
                    <p style="font-size: 18px; margin: 0;"><strong>${userName}</strong>, votre commande a été confirmée avec succès !</p>
                  </div>
                  <div class="details-box">
                    <h2 style="color: #1E3A8A; margin-top: 0;">Détails de votre commande</h2>
                    <p><strong>Produits:</strong></p>
                    <ul>
                      ${productNames.map(name => `<li>${name}</li>`).join('')}
                    </ul>
                    <p><strong>Montant total:</strong> ${(totalAmount / 100).toFixed(2)} €</p>
                    <p><strong>Numéro de commande:</strong> ${pi.id}</p>
                    <p><strong>Date:</strong> ${new Date().toLocaleDateString('fr-FR')}</p>
                  </div>
                  <p>Merci pour votre achat ! Nous vous contacterons bientôt pour la livraison.</p>
                `;
                
                const html = getEmailTemplate({
                  title: 'Confirmation de commande',
                  content: content,
                  buttonText: 'Suivre ma commande',
                  buttonUrl: 'https://le-repasseur.fr',
                  footerText: 'Merci de nous faire confiance pour prendre soin de votre linge.'
                });
                
                await sendMail({ to: userEmail, subject, html });
              }
            }
          } catch (emailError) {
            console.error('Erreur envoi email confirmation achat', emailError);
          }
        }

        // Marquage utilisateur: s'il a acheté l'offre découverte (produit test), masquer côté app
        try {
          const DISCOVERY_PRODUCT_ID = 'uYzqfvBp8hudAiB3ikvU'; // "premier panier à 1€"
          const boughtDiscovery = items.some((it) => String(it.productId) === DISCOVERY_PRODUCT_ID);
          if (boughtDiscovery && userId) {
            await db.collection('users').doc(userId).set({
              hasBoughtDiscoveryOffer: true,
              'offre-test': true, // Ajout : passe offre-test à true après achat
              lastDiscoveryPurchasePi: pi.id
            }, { merge: true });
            console.log('Flag hasBoughtDiscoveryOffer et offre-test posé pour user', userId, 'via PI', pi.id);
          }
        } catch (e) {
          console.warn('Erreur lors du marquage hasBoughtDiscoveryOffer', e);
        }
      }
    }

    return res.json({ received: true });
  } catch (err) {
    console.error('webhook handling error', err);
    return res.status(500).send('Webhook error');
  }
});

// ✅ NOUVEAU: Endpoint pour tester la connexion Stripe (appelé depuis l'admin)
app.post('/test-stripe-connection', async (req, res) => {
  try {
    const { secretKey } = req.body || {};
    
    if (!secretKey) {
      return res.status(400).json({ success: false, error: 'secretKey requis' });
    }
    
    if (!secretKey.startsWith('sk_test_') && !secretKey.startsWith('sk_live_')) {
      return res.status(400).json({ success: false, error: 'Format de clé invalide. Doit commencer par sk_test_ ou sk_live_' });
    }
    
    // Créer une instance Stripe temporaire pour tester
    const testStripe = Stripe(secretKey);
    
    // Tester la connexion en récupérant les informations du compte
    const account = await testStripe.accounts.retrieve();
    
    return res.json({
      success: true,
      mode: secretKey.startsWith('sk_live_') ? 'live' : 'test',
      accountId: account.id,
      email: account.email || 'N/A',
      country: account.country || 'N/A'
    });
  } catch (error) {
    console.error('Erreur test connexion Stripe:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Erreur lors du test de connexion'
    });
  }
});

// Si le fichier est exécuté directement (node index.js) ou en dev, lance un serveur Express local
if (require.main === module || process.env.NODE_ENV === 'development' || process.env.FUNCTIONS_EMULATOR) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Serveur démarré en local: http://localhost:${port}`));
} else {
  // Exporte la fonction pour Firebase Functions
  exports.stripe = functions.https.onRequest(app);

  // ----- Stubs restaurés des anciennes fonctions supprimées (style harmonisé) -----
  const region = functions.region('us-central1');

  const LIST_EMAIL = ["wallydibombepro@gmail.com", "mickael.tounsi@gmail.com", "patrick@abadie.ws"];

  // Fonction utilitaire pour envoyer un email avec nodemailer
  async function sendMail({ to, subject, html }) {
    const mailOptions = {
      from: 'Le-Repasseur <' + (process.env.GMAIL_USER || 'lerepasseur441@gmail.com') + '>',
      to,
      subject,
      html,
    };
    try {
      await nodemailer.sendMail(mailOptions);
      console.log('Email envoyé à', to);
    } catch (err) {
      console.error('Erreur envoi email', to, err);
    }
  }

  // Template d'email avec design DA (rouge et bleu)
  function getEmailTemplate({ title, content, buttonText, buttonUrl, footerText }) {
    return `
<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <style>
    body {
      font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
      background: linear-gradient(135deg, #f5f7fa 0%, #c3cfe2 100%);
      margin: 0;
      padding: 20px;
    }
    .email-container {
      max-width: 600px;
      margin: 0 auto;
      background: #ffffff;
      border-radius: 12px;
      overflow: hidden;
      box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
    }
    .header {
      background: linear-gradient(135deg, #DC143C 0%, #1E3A8A 100%);
      padding: 30px 20px;
      text-align: center;
    }
    .header img {
      width: 180px;
      height: auto;
    }
    .content {
      padding: 40px 30px;
      color: #333333;
      line-height: 1.6;
    }
    .content h1 {
      color: #DC143C;
      margin-top: 0;
      font-size: 28px;
      text-align: center;
    }
    .content h2 {
      color: #1E3A8A;
      font-size: 22px;
      margin-top: 25px;
    }
    .content p {
      font-size: 16px;
      margin: 15px 0;
    }
    .highlight-box {
      background: linear-gradient(135deg, #fef2f2 0%, #eff6ff 100%);
      border-left: 4px solid #DC143C;
      padding: 20px;
      margin: 25px 0;
      border-radius: 8px;
    }
    .button {
      display: inline-block;
      background: linear-gradient(135deg, #DC143C 0%, #1E3A8A 100%);
      color: white !important;
      padding: 15px 35px;
      text-align: center;
      text-decoration: none;
      font-size: 18px;
      font-weight: bold;
      margin: 25px auto;
      border-radius: 8px;
      box-shadow: 0 4px 6px rgba(0, 0, 0, 0.2);
      transition: transform 0.2s;
    }
    .button:hover {
      transform: translateY(-2px);
    }
    .button-container {
      text-align: center;
      margin: 30px 0;
    }
    .details-box {
      background: #f8f9fa;
      border: 2px solid #1E3A8A;
      border-radius: 8px;
      padding: 20px;
      margin: 20px 0;
    }
    .details-box strong {
      color: #DC143C;
    }
    .footer {
      background: #1E3A8A;
      color: white;
      padding: 25px;
      text-align: center;
      font-size: 14px;
    }
    .footer a {
      color: #ffffff;
      text-decoration: none;
    }
    .app-buttons {
      text-align: center;
      margin: 30px 0;
    }
    .app-buttons a {
      display: inline-block;
      margin: 0 10px;
    }
    .app-buttons img {
      width: 200px;
      height: auto;
    }
    .divider {
      height: 2px;
      background: linear-gradient(90deg, #DC143C 0%, #1E3A8A 100%);
      margin: 30px 0;
    }
  </style>
</head>
<body>
  <div class="email-container">
    <div class="header">
      <img src="https://www.le-repasseur.fr/assets/imgg/LOGO-LeRepasseur-FondBlanc.png" alt="Le Repasseur Logo">
    </div>
    <div class="content">
      ${content}
      ${buttonText && buttonUrl ? `
      <div class="button-container">
        <a href="${buttonUrl}" class="button">${buttonText}</a>
      </div>
      ` : ''}
    </div>
    <div class="divider"></div>
    <div class="app-buttons">
      <a href="https://apps.apple.com/us/app/le-repasseur/id6670428906">
        <img src="https://www.le-repasseur.fr/assets/imgg/pngegg (1).png" alt="Télécharger sur l'App Store">
      </a>
      <a href="https://play.google.com/store/apps/details?id=com.repasseur.repasseur&gl=FR&pli=1">
        <img src="https://www.le-repasseur.fr/assets/imgg/pngegg.png" alt="Disponible sur Google Play">
      </a>
    </div>
    <div class="footer">
      <p><strong>Le Repasseur</strong></p>
      <p>${footerText || '© 2024 Le Repasseur. Tous droits réservés.'}</p>
      <p><a href="https://www.le-repasseur.fr">www.le-repasseur.fr</a></p>
    </div>
  </div>
</body>
</html>
    `;
  }

  exports.emailNouvelleDemande = functions.firestore
    .document(COLLECTION_DEMANDE_DE_RESERVATION + '/{id}')
    .onCreate(async (snap, context) => {
      try {
        const reservationData = snap.data();
        const userId = reservationData.userid || reservationData.id || null;
        
        // Récupérer les infos de l'utilisateur
        let userName = 'Un utilisateur';
        let userEmail = '';
        let userPhone = '';
        let reservationDetails = '';
        
        if (userId) {
          try {
            const userDoc = await db.collection(COLLECTION_USERS).doc(userId).get();
            if (userDoc.exists) {
              const userData = userDoc.data();
              userName = `${userData.prenom || ''} ${userData.nom || ''}`.trim() || userData.email || 'Un utilisateur';
              userEmail = userData.email || '';
              userPhone = userData.telephone || '';
            }
          } catch (e) {
            console.warn('Erreur récupération user pour email nouvelle demande', e);
          }
        }
        
        // Détails de la réservation
        const adresse = reservationData.adressecollecte || reservationData.adresse || reservationData.adresseCollecte || 'Non spécifiée';
        const codePostal = reservationData.codePostal || '';
        const ville = reservationData.ville || '';
        const kg = reservationData['kg utiliser'] || reservationData.kg || reservationData.kgUtiliser || 'Non spécifié';
        const dateReservation = reservationData['date et heure de reservation'] || reservationData.dateHeureReservation || 'Non spécifiée';
        
        reservationDetails = `
          <div class="details-box">
            <h2 style="color: #1E3A8A; margin-top: 0;">Détails de la demande</h2>
            <p><strong>Nom:</strong> ${userName}</p>
            <p><strong>Email:</strong> ${userEmail || 'Non renseigné'}</p>
            <p><strong>Téléphone:</strong> ${userPhone || 'Non renseigné'}</p>
            <p><strong>Adresse de collecte:</strong> ${adresse}</p>
            <p><strong>Code postal:</strong> ${codePostal}</p>
            <p><strong>Ville:</strong> ${ville}</p>
            <p><strong>Kilogrammes:</strong> ${kg}</p>
            <p><strong>Date de réservation:</strong> ${dateReservation}</p>
          </div>
        `;
        
        const subject = `Nouvelle demande de réservation - ${userName}`;
        const content = `
          <h1>Nouvelle demande de réservation</h1>
          <div class="highlight-box">
            <p style="font-size: 18px; margin: 0;"><strong>${userName}</strong> a soumis une nouvelle demande de réservation.</p>
          </div>
          ${reservationDetails}
          <p>Connectez-vous à votre espace administrateur pour traiter cette demande.</p>
        `;
        
        const html = getEmailTemplate({
          title: 'Nouvelle demande de réservation',
          content: content,
          buttonText: 'Accéder à l\'espace admin',
          buttonUrl: 'https://le-repasseur.fr/sign-in/index.html',
          footerText: 'Vous recevez cet email car vous êtes administrateur de Le Repasseur.'
        });
        
        for (const email of LIST_EMAIL) {
          await sendMail({ to: email, subject, html });
        }
      } catch (error) {
        console.error('Erreur dans emailNouvelleDemande:', error);
      }
      return;
    });

  exports.emailNouvelUtilisateur = functions.firestore
    .document(COLLECTION_USERS + '/{id}')
    .onCreate(async (snap, context) => {
      try {
        const userData = snap.data();
        const userName = `${userData.prenom || ''} ${userData.nom || ''}`.trim() || userData.email || 'Un nouvel utilisateur';
        const userEmail = userData.email || 'Non renseigné';
        const userPhone = userData.telephone || 'Non renseigné';
        const userCity = userData.ville || 'Non renseignée';
        const userPostalCode = userData.codePostal || 'Non renseigné';
        const userAddress = userData.adresse || 'Non renseignée';
        const registrationDate = userData.dateInscription || userData.createdAt || new Date().toLocaleDateString('fr-FR');
        
        const subject = `Nouvel utilisateur inscrit - ${userName}`;
        const content = `
          <h1>Nouvel utilisateur inscrit</h1>
          <div class="highlight-box">
            <p style="font-size: 18px; margin: 0;"><strong>${userName}</strong> vient de s'inscrire sur la plateforme.</p>
          </div>
          <div class="details-box">
            <h2 style="color: #1E3A8A; margin-top: 0;">Informations de l'utilisateur</h2>
            <p><strong>Nom complet:</strong> ${userName}</p>
            <p><strong>Email:</strong> ${userEmail}</p>
            <p><strong>Téléphone:</strong> ${userPhone}</p>
            <p><strong>Adresse:</strong> ${userAddress}</p>
            <p><strong>Code postal:</strong> ${userPostalCode}</p>
            <p><strong>Ville:</strong> ${userCity}</p>
            <p><strong>Date d'inscription:</strong> ${registrationDate}</p>
          </div>
          <p>Connectez-vous à votre espace administrateur pour voir tous les détails.</p>
        `;
        
        const html = getEmailTemplate({
          title: 'Nouvel utilisateur',
          content: content,
          buttonText: 'Accéder à l\'espace admin',
          buttonUrl: 'https://le-repasseur.fr/sign-in/index.html',
          footerText: 'Vous recevez cet email car vous êtes administrateur de Le Repasseur.'
        });
        
        for (const email of LIST_EMAIL) {
          await sendMail({ to: email, subject, html });
        }
      } catch (error) {
        console.error('Erreur dans emailNouvelUtilisateur:', error);
      }
      return;
    });

  exports.emailResiliation = functions.firestore
    .document(COLLECTION_RESILIATION + '/{id}')
    .onCreate(async (snap, context) => {
      try {
        const resiliationData = snap.data();
        const userId = resiliationData.userid || resiliationData.id || null;
        
        // Récupérer les infos de l'utilisateur
        let userName = 'Un utilisateur';
        let userEmail = '';
        let userPhone = '';
        let reason = resiliationData.raison || resiliationData.reason || 'Aucune raison spécifiée';
        let subscriptionType = resiliationData.abonnement || resiliationData.role || 'Non spécifié';
        
        if (userId) {
          try {
            const userDoc = await db.collection(COLLECTION_USERS).doc(userId).get();
            if (userDoc.exists) {
              const userData = userDoc.data();
              userName = `${userData.prenom || ''} ${userData.nom || ''}`.trim() || userData.email || 'Un utilisateur';
              userEmail = userData.email || '';
              userPhone = userData.telephone || '';
              if (!subscriptionType || subscriptionType === 'Non spécifié') {
                subscriptionType = userData.abonnement || userData.role || 'Non spécifié';
              }
            }
          } catch (e) {
            console.warn('Erreur récupération user pour email résiliation', e);
          }
        }
        
        const subject = `Demande de résiliation - ${userName}`;
        const content = `
          <h1>Nouvelle demande de résiliation</h1>
          <div class="highlight-box" style="border-left-color: #DC143C;">
            <p style="font-size: 18px; margin: 0;"><strong>${userName}</strong> a demandé la résiliation de son abonnement.</p>
          </div>
          <div class="details-box">
            <h2 style="color: #1E3A8A; margin-top: 0;">Informations de la résiliation</h2>
            <p><strong>Nom:</strong> ${userName}</p>
            <p><strong>Email:</strong> ${userEmail || 'Non renseigné'}</p>
            <p><strong>Téléphone:</strong> ${userPhone || 'Non renseigné'}</p>
            <p><strong>Type d'abonnement:</strong> ${subscriptionType}</p>
            <p><strong>Raison de la résiliation:</strong> ${reason}</p>
          </div>
          <p>Connectez-vous à votre espace administrateur pour traiter cette demande.</p>
        `;
        
        const html = getEmailTemplate({
          title: 'Demande de résiliation',
          content: content,
          buttonText: 'Accéder à l\'espace admin',
          buttonUrl: 'https://le-repasseur.fr/sign-in/index.html',
          footerText: 'Vous recevez cet email car vous êtes administrateur de Le Repasseur.'
        });
        
        for (const email of LIST_EMAIL) {
          await sendMail({ to: email, subject, html });
        }
      } catch (error) {
        console.error('Erreur dans emailResiliation:', error);
      }
      return;
    });

  exports.welcomeEmail = functions.auth.user().onCreate(async user => {
    try {
      // Récupérer les données utilisateur depuis Firestore
      let userName = 'Cher client';
      try {
        const userDoc = await db.collection(COLLECTION_USERS).doc(user.uid).get();
        if (userDoc.exists) {
          const userData = userDoc.data();
          const prenom = userData.prenom || '';
          const nom = userData.nom || '';
          if (prenom || nom) {
            userName = `${prenom} ${nom}`.trim();
          }
        }
      } catch (e) {
        console.warn('Erreur récupération user data pour email bienvenue', e);
      }
      
      const subject = 'Bienvenue chez Le-Repasseur.Fr';
      const content = `
        <h1>Bienvenue ${userName} !</h1>
        <div class="highlight-box">
          <p style="font-size: 18px; margin: 0;">Votre compte a été créé avec succès !</p>
        </div>
        <p>Nous sommes ravis de vous accueillir dans la communauté Le Repasseur. Vous pouvez dès maintenant profiter de nos services de repassage à domicile.</p>
        <div class="details-box">
          <h2 style="color: #1E3A8A; margin-top: 0;">Ce que vous pouvez faire maintenant :</h2>
          <ul style="line-height: 2;">
            <li>📦 Réserver une collecte de linge</li>
            <li>👕 Suivre vos commandes en temps réel</li>
            <li>💳 Souscrire à un abonnement</li>
            <li>📱 Télécharger notre application mobile</li>
          </ul>
        </div>
        <p>Si vous avez des questions, n'hésitez pas à répondre à cet e-mail ou à contacter notre équipe d'assistance.</p>
      `;
      
      const html = getEmailTemplate({
        title: 'Bienvenue',
        content: content,
        buttonText: 'Accéder à mon compte',
        buttonUrl: 'https://le-repasseur.fr',
        footerText: 'Merci de nous faire confiance pour prendre soin de votre linge.'
      });
      
      await sendMail({ to: user.email, subject, html });
    } catch (error) {
      console.error('Erreur dans welcomeEmail:', error);
    }
  });

  // HTTP function to handle an incoming request
  exports.deactivateUser = functions.https.onRequest(async (req, res) => {
      cors(req, res, async () => {
          if (req.method === 'OPTIONS') {
              // Handle the OPTIONS preflight request
              res.set('Access-Control-Allow-Origin', '*');
              res.set('Access-Control-Allow-Methods', 'POST');
              res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
              res.status(204).send(''); // Send 204 for successful preflight response
          }
  
          // Ensure the method is POST
          if (req.method !== 'POST') {
              return res.status(405).send('Method Not Allowed');
          }
  
          // Extract the uid from the request body
  
          let uid = req.body.uid;
          let email = req.body.email;
  
          if (!uid) {
              return res.status(400).send('Missing UID');
          }
          else if (!email) {
              return res.status(400).send('Missing Email');
  
          }
  
          try {
              // Disable the user in Firebase Authentication
              admin.auth().updateUser(uid, { disabled: true });
  
              //Send email
              const subject = 'Suppression de votre compte';
              const html = `Suite à votre demande, votre compte vient d'être supprimé`;
              await sendMail({ to: email, subject, html });
  
              return res.status(200).send(`User with UID: ${uid} has been deactivated.`);
          } catch (error) {
              console.error('Error deactivating user:', error);
              return res.status(500).send('Failed to deactivate user.');
          }
      })
  });
  
  
  const messagesParEtats = {
  
      "Validation de votre commande": {
          "title": "Validation de la votre commande",
          "body": "Votre commande a été validée"
      },
      "Votre livreur est en route": {
          "title": "Votre livreur est en route",
          "body": "Merci de préparer votre panié"
      },
      "Linge récupéré": {
          "title": "Linge récupéré",
          "body": "Linge récupéré"
      },
      "En cours de repassage": {
          "title": "En cours de repassage",
          "body": "En cours de repassage"
      },
      "Prise en charge par votre livreur": {
          "title": "Prise en charge par votre livreur",
          "body": "Prise en charge par votre livreur"
      },
      "Linge restitué": {
          "title": "Linge restitué",
          "body": "Commande terminée, à bientôt"
      },
  }
  
  
  // Fonction Cloud pour surveiller les changements dans un champ spécifique
  exports.Notifications = functions.firestore
      .document(COLLECTION_DEMANDE_DE_RESERVATION + '/{id}')
      .onUpdate(async (change, context) => {
          const before = change.before.data();
          const after = change.after.data();
  
          console.log("Changement d'etat:" + before.etat + " after: " + after.etat);
  
          try {
  
              // Vérifiez si le champ particulier a changé
              if (before.etat !== after.etat) {
                  const newValue = after.etat;
                  const userId = after.userid;
  
  
                  // Récupérer les tokens FCM de l'utilisateur à partir de Firestore
                  const userTokensDoc = await admin.firestore()
                      .collection(COLLECTION_USERS_TOKENS)
                      .doc(userId)
                      .get();
  
                  if (userTokensDoc.exists) {
                      const userTokens = userTokensDoc.data().FCMTokens;
  
                      if (userTokens && userTokens.length > 0) {
  
                          userTokens.forEach(async (token) => {
                              //Creation du message
                              const message = {
                                  token: token,
                                  notification: {
                                      title: messagesParEtats[newValue].title,
                                      body: messagesParEtats[newValue].body,
                                  },
                              }
  
                              console.log("Message: " + messagesParEtats[newValue].title + " + " + messagesParEtats[newValue].body);
                              console.log("userId " + userId);
                              console.log('token ' + token);
  
                              // Envoyer la notification à l'utilisateur spécifique
                              await admin.messaging().send(message);
                              console.log(`Notifications envoyée à l'utilisateur avec ID ${userId} et token ${token}`);
  
                              // Enregistrer l'historique de la notification
                              const notificationData = {
                                  title: messagesParEtats[newValue].title,
                                  body: messagesParEtats[newValue].body,
                                  etat: newValue,
                                  timestamp: admin.firestore.FieldValue.serverTimestamp(),
                                  userId: userId,
                                  read: true //  true si vous avez un système pour marquer les notifications comme lues, sinon false
                              };
  
  
                              await admin.firestore().collection("notifications")
                                  .doc(userId)
                                  .collection("user_notifications")
                                  .add(notificationData); // Crée un nouvel enregistrement dans l'historique
  
                          });
                      }
                  }
                  else {
                      console.log(`User Token not found for the user: ${userId}`);
                  }
              }
          } catch (error) {
              console.log(error);
  
          }
      });
  
  // Envoie de notification aux admins (tous les users avec role == 'admin') lorsqu'une nouvelle demande est créée
  exports.Admin_Notifications = functions.firestore
    .document(COLLECTION_DEMANDE_DE_RESERVATION + '/{id}')
    .onCreate(async (snapshot, context) => {
      const newReservation = snapshot.data();

      try {
        // 1) Récupérer tous les utilisateurs dont role == 'admin'
        const adminUsersQuery = await db.collection('users').where('role', '==', 'admin').get();
        if (adminUsersQuery.empty) {
          console.log('Aucun admin (role=="admin") trouvé dans la collection users');
          return;
        }

        const adminDocs = adminUsersQuery.docs;
        const sendPromises = [];
        const invalidTokens = []; // ✅ CORRECTION: Pour nettoyer les tokens invalides
        const missingTokenAdmins = [];
        let totalTokens = 0;
        let successCount = 0;

        // 2) Pour chaque admin, récupérer ses tokens et envoyer la notification
        for (const doc of adminDocs) {
          const uid = doc.id;
          const email = (doc.data() && doc.data().email) || null;

          const tokenDoc = await db.collection(COLLECTION_USERS_TOKENS).doc(uid).get();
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

          // ✅ Récupérer le nom de l'utilisateur qui a fait la demande
          let userName = 'Un utilisateur';
          const reservationUserId = newReservation.userid || newReservation.id;
          if (reservationUserId) {
            try {
              const userDoc = await db.collection(COLLECTION_USERS).doc(reservationUserId).get();
              if (userDoc.exists) {
                const userData = userDoc.data();
                const prenom = userData.prenom || '';
                const nom = userData.nom || '';
                userName = `${prenom} ${nom}`.trim() || userData.email || 'Un utilisateur';
              }
            } catch (e) {
              console.warn('Erreur récupération nom user pour notification admin', e);
            }
          }

          const notificationTitle = 'Nouvelle demande de réservation';
          const notificationBody = `${userName} a soumis une nouvelle demande`;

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
                  console.log(`Notification envoyée à admin uid=${uid} token=${token.substring(0, 20)}...`);
                })
                .catch(err => {
                  // ✅ CORRECTION: Gérer les erreurs de token invalide
                  if (err.code === 'messaging/registration-token-not-registered' ||
                      err.code === 'messaging/invalid-registration-token' ||
                      err.message === 'NotRegistered' ||
                      err.code === 'messaging/invalid-argument') {
                    console.warn(`Token invalide pour admin uid=${uid}, sera supprimé`, {
                      token: token.substring(0, 20) + '...',
                      errorCode: err.code
                    });
                    invalidTokens.push({ uid, token }); // Marquer pour suppression
                  } else {
                    console.error(`Erreur envoi notification admin uid=${uid} token=${token.substring(0, 20)}...`, {
                      errorCode: err.code,
                      errorMessage: err.message
                    });
                  }
                })
            );
          }
        }

        await Promise.all(sendPromises);
        console.log(`Envoi terminé: ${successCount}/${totalTokens} notifications push envoyées avec succès.`);

        // ✅ CORRECTION: Nettoyer les tokens invalides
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
              const tokenDocRef = db.collection(COLLECTION_USERS_TOKENS).doc(uid);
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

        // 3) fallback: prévenir admins sans token par email (avec détails)
        if (missingTokenAdmins.length > 0) {
          // Récupérer les infos de l'utilisateur pour l'email
          let userName = 'Un utilisateur';
          let userEmail = '';
          let reservationDetails = '';
          const reservationUserId = newReservation.userid || newReservation.id;
          
          if (reservationUserId) {
            try {
              const userDoc = await db.collection(COLLECTION_USERS).doc(reservationUserId).get();
              if (userDoc.exists) {
                const userData = userDoc.data();
                userName = `${userData.prenom || ''} ${userData.nom || ''}`.trim() || userData.email || 'Un utilisateur';
                userEmail = userData.email || '';
                
                const adresse = newReservation.adressecollecte || newReservation.adresse || 'Non spécifiée';
                const codePostal = newReservation.codePostal || '';
                const kg = newReservation['kg utiliser'] || newReservation.kg || 'Non spécifié';
                
                reservationDetails = `
                  <div class="details-box">
                    <p><strong>Nom:</strong> ${userName}</p>
                    <p><strong>Email:</strong> ${userEmail || 'Non renseigné'}</p>
                    <p><strong>Adresse:</strong> ${adresse}</p>
                    <p><strong>Code postal:</strong> ${codePostal}</p>
                    <p><strong>Kilogrammes:</strong> ${kg}</p>
                  </div>
                `;
              }
            } catch (e) {
              console.warn('Erreur récupération user pour email fallback admin', e);
            }
          }
          
          const subject = `Nouvelle demande de réservation - ${userName}`;
          const content = `
            <h1>Nouvelle demande de réservation</h1>
            <div class="highlight-box">
              <p style="font-size: 18px; margin: 0;"><strong>${userName}</strong> a soumis une nouvelle demande de réservation.</p>
            </div>
            ${reservationDetails}
            <p><em>Vous recevez cet email car vous ne recevez pas de notifications push sur cet appareil.</em></p>
          `;
          
          const html = getEmailTemplate({
            title: 'Nouvelle demande de réservation',
            content: content,
            buttonText: 'Accéder à l\'espace admin',
            buttonUrl: 'https://le-repasseur.fr/sign-in/index.html',
            footerText: 'Vous recevez cet email car vous êtes administrateur de Le Repasseur.'
          });
          
          for (const a of missingTokenAdmins) {
            if (a.email) {
              try {
                await sendMail({ to: a.email, subject, html });
                console.log(`Email de fallback envoyé à ${a.email}`);
              } catch (e) {
                console.error(`Erreur envoi email fallback à ${a.email}:`, e);
              }
            }
          }
        }

      } catch (error) {
        console.error('Erreur dans Admin_Notifications:', error);
        // ✅ CORRECTION: Ne pas throw pour éviter de bloquer la création de réservation
        // throw error; // Commenté pour éviter de bloquer
      }
    });
  
  //util
  async function getUserIdByEmail(email) {
      try {
          const userRecord = await admin.auth().getUserByEmail(email);
          return userRecord.uid;
      } catch (error) {
          console.error('Error fetching user data:', error);
          return null;
      }
  }
  
  async function getUserData(userId) {
      try {
          const usersRef = admin.firestore().collection('users').doc(userId);
          const userDoc = await usersRef.get();
          return userDoc.data();
      } catch (error) {
          console.error(`Error fetching users ${userId} data:`, error);
          return null;
      }
  }
  
  
  
  
  /* =====================================================
  *  Received a webhook from Stripe when invoice succeeded
   * =====================================================
  */
  exports.invoice_payment_succeeded = functions.https.onRequest(async (req, res) => {
  
      res.set('Access-Control-Allow-Origin', '*');
      res.set('Content-Encoding', 'application/json');
  
      const sig = req.headers['stripe-signature'];
  
      const isLivemode = req.body.data && req.body.data.object ? req.body.data.object.livemode : undefined;
  
      // PROD STRICTE: exiger le webhook secret depuis functions.config
      const endpointSecret = await getWebhookSecret() || (cfg.stripe && cfg.stripe.webhook_secret) || null;
      if (!endpointSecret) {
        console.error('STRIPE_WEBHOOK_SECRET non configuré dans functions:config.');
        return res.status(500).send('Server misconfigured: missing STRIPE_WEBHOOK_SECRET');
      }
  
      let event;
  
      try {
          event = stripe.webhooks.constructEvent(req.rawBody, sig, endpointSecret);
      } catch (err) {
          console.error('Erreur de vérification du webhook', err);
          return res.status(400).send(`Webhook Error: ${err.message}`);
      }
  
      if (event.type === 'invoice.payment_succeeded') {
          // Traitement si nécessaire
          console.log('invoice.payment_succeeded reçu (livemode:', isLivemode, ')');
      }
  
      return res.status(200).send('ok');
  });
  
  async function updateUserInformation(userId, collectes, kg, role, eventId) {
    try {
      const userRef = db.collection('users').doc(String(userId));
      await userRef.set({ collectes, kg, role, lastEventId: eventId }, { merge: true });
    } catch (e) {
      console.error('updateUserInformation error', e);
    }
  }
}
