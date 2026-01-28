/**
 * Version améliorée et sécurisée de functions/index.js
 * 
 * AMÉLIORATIONS PRINCIPALES :
 * - Secrets déplacés vers functions.config()
 * - Validation stricte des inputs
 * - Gestion d'erreurs améliorée
 * - Logging structuré
 * - Idempotence pour les webhooks
 * - Conversion correcte des dates en Timestamp Firestore
 */

const functions = require('firebase-functions');
const express = require('express');
const cors = require('cors');
const admin = require('firebase-admin');
const Stripe = require('stripe');
const Joi = require('joi'); // Pour la validation
const rateLimit = require('express-rate-limit');

// Initialiser Firebase Admin
try { 
  admin.initializeApp(); 
} catch (e) { 
  // Ignorer si déjà initialisé
}

const db = admin.firestore();

// ============================================
// CONFIGURATION SÉCURISÉE
// ============================================

// Récupérer les secrets depuis functions.config() (NE JAMAIS hardcoder)
const cfg = functions.config() || {};
const stripeSecret = cfg.stripe?.secret || process.env.STRIPE_SECRET_KEY;
const stripeWebhookSecret = cfg.stripe?.webhook_secret || process.env.STRIPE_WEBHOOK_SECRET;
const twilioAccountSid = cfg.twilio?.account_sid || process.env.TWILIO_ACCOUNT_SID;
const twilioAuthToken = cfg.twilio?.auth_token || process.env.TWILIO_AUTH_TOKEN;
const twilioFromNumber = cfg.twilio?.from_number || process.env.TWILIO_FROM_NUMBER;

// Validation stricte des secrets
if (!stripeSecret) {
  throw new Error('Stripe secret key not configured. Use: firebase functions:config:set stripe.secret="sk_live_..."');
}
if (!stripeWebhookSecret) {
  throw new Error('Stripe webhook secret not configured. Use: firebase functions:config:set stripe.webhook_secret="whsec_..."');
}

const stripe = new Stripe(stripeSecret, {
  apiVersion: '2023-10-16',
});

// ============================================
// LOGGING STRUCTURÉ
// ============================================

const logger = {
  info: (message, meta = {}) => {
    console.log(JSON.stringify({
      level: 'info',
      message,
      timestamp: new Date().toISOString(),
      ...meta
    }));
  },
  error: (message, error = {}, meta = {}) => {
    console.error(JSON.stringify({
      level: 'error',
      message,
      error: {
        message: error.message,
        stack: error.stack,
        code: error.code
      },
      timestamp: new Date().toISOString(),
      ...meta
    }));
  },
  warn: (message, meta = {}) => {
    console.warn(JSON.stringify({
      level: 'warn',
      message,
      timestamp: new Date().toISOString(),
      ...meta
    }));
  }
};

// ============================================
// VALIDATION DES SCHÉMAS
// ============================================

const schemas = {
  createCheckoutSession: Joi.object({
    items: Joi.array().items(
      Joi.object({
        name: Joi.string().required().max(200),
        price: Joi.number().positive().required(),
        currency: Joi.string().length(3).uppercase().required(),
        quantity: Joi.number().integer().min(1).max(100).default(1),
        price_id: Joi.string().optional()
      })
    ).min(1).max(100).required(),
    success_url: Joi.string().uri().optional(),
    cancel_url: Joi.string().uri().optional()
  }),
  
  createPaymentIntent: Joi.object({
    items: Joi.array().items(
      Joi.object({
        name: Joi.string().required().max(200),
        price: Joi.number().positive().required(),
        currency: Joi.string().length(3).uppercase().required(),
        quantity: Joi.number().integer().min(1).max(100).default(1),
        productId: Joi.string().optional()
      })
    ).min(1).max(100).required(),
    currency: Joi.string().length(3).uppercase().optional(),
    userId: Joi.string().optional()
  })
};

// ============================================
// HELPERS UTILITAIRES
// ============================================

/**
 * Convertit un timestamp (nombre ou Date) en Timestamp Firestore
 */
function toFirestoreTimestamp(timestamp) {
  if (!timestamp) return null;
  
  if (typeof timestamp === 'number') {
    // Timestamp Unix en secondes
    return admin.firestore.Timestamp.fromDate(new Date(timestamp * 1000));
  }
  
  if (timestamp instanceof Date) {
    return admin.firestore.Timestamp.fromDate(timestamp);
  }
  
  if (timestamp.toDate && typeof timestamp.toDate === 'function') {
    // Déjà un Timestamp Firestore
    return timestamp;
  }
  
  if (timestamp.seconds) {
    // Timestamp Firestore format
    return admin.firestore.Timestamp.fromSeconds(timestamp.seconds);
  }
  
  throw new Error(`Invalid timestamp format: ${typeof timestamp}`);
}

/**
 * Retry logic pour les opérations critiques
 */
async function retryOperation(fn, maxRetries = 3, delay = 1000) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await fn();
    } catch (error) {
      if (i === maxRetries - 1) {
        logger.error('Max retries reached', error);
        throw error;
      }
      logger.warn(`Retry ${i + 1}/${maxRetries}`, { error: error.message });
      await new Promise(resolve => setTimeout(resolve, delay * (i + 1)));
    }
  }
}

/**
 * Wrapper pour gérer les erreurs de manière uniforme
 */
async function safeAsync(fn, errorMessage = 'An error occurred', context = {}) {
  try {
    return await fn();
  } catch (error) {
    logger.error(errorMessage, error, context);
    throw error;
  }
}

// ============================================
// MIDDLEWARE EXPRESS
// ============================================

const app = express();

// CORS configuré
app.use(cors({
  origin: true,
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Idempotency-Key'],
}));

app.options('*', cors());

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100,
  message: 'Too many requests, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api/', limiter);

// Parser JSON (sauf pour webhook qui a besoin du body brut)
app.use((req, res, next) => {
  if (req.originalUrl && req.originalUrl.endsWith('/webhook')) {
    return next();
  }
  return express.json()(req, res, next);
});

// ============================================
// FONCTIONS STRIPE AMÉLIORÉES
// ============================================

/**
 * Récupère ou crée un customer Stripe pour un userId
 */
async function ensureStripeCustomerForUser(userId, { forceNew = false } = {}) {
  if (!userId) return null;
  
  try {
    const userRef = db.collection('users').doc(String(userId));
    const snap = await userRef.get();
    
    if (!snap.exists) {
      logger.warn('User not found in Firestore', { userId });
      return null;
    }
    
    const data = snap.data() || {};
    const isLiveMode = stripeSecret.startsWith('sk_live_');
    const preferredField = isLiveMode ? 'stripeCustomerId_live' : 'stripeCustomerId_test';
    
    let stripeCustomerId = !forceNew ? (data[preferredField] || data.stripeCustomerId) : null;
    
    if (stripeCustomerId && !forceNew) {
      // Vérifier que le customer existe toujours
      try {
        await stripe.customers.retrieve(stripeCustomerId);
        return stripeCustomerId;
      } catch (e) {
        logger.warn('Stripe customer not found, creating new one', { userId, customerId: stripeCustomerId });
        stripeCustomerId = null;
      }
    }
    
    // Créer un nouveau customer
    let email = null;
    try {
      const userRecord = await admin.auth().getUser(String(userId));
      email = userRecord.email || null;
    } catch (e) {
      logger.warn('Could not get user email from Auth', { userId });
    }
    
    const customer = await stripe.customers.create({
      email: email || undefined,
      metadata: { userId: String(userId) },
    });
    
    await userRef.set({
      [preferredField]: customer.id,
      stripeCustomerId: customer.id
    }, { merge: true });
    
    logger.info('Stripe customer created', { userId, customerId: customer.id });
    return customer.id;
  } catch (error) {
    logger.error('Error ensuring Stripe customer', error, { userId });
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
      logger.warn('Could not find user by email', { email: subscription.customer_email });
    }
  }
  
  return null;
}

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
    logger.error('Error fetching abonnement data', error, { abonnementId, abonnementNom });
    return null;
  }
}

/**
 * Calcule les périodes depuis l'invoice ou la subscription
 */
function calculatePeriods(invoice, subscription) {
  try {
    const line = invoice.lines?.data?.[0];
    
    if (line && line.period) {
      return {
        periodStart: toFirestoreTimestamp(line.period.start),
        periodEnd: toFirestoreTimestamp(line.period.end)
      };
    }
    
    // Fallback: utiliser subscription dates
    if (subscription) {
      return {
        periodStart: toFirestoreTimestamp(subscription.current_period_start),
        periodEnd: toFirestoreTimestamp(subscription.current_period_end)
      };
    }
    
    return { periodStart: null, periodEnd: null };
  } catch (error) {
    logger.error('Error calculating periods', error);
    return { periodStart: null, periodEnd: null };
  }
}

/**
 * Crédite un utilisateur pour une facture Stripe (VERSION AMÉLIORÉE)
 */
async function creditUserForInvoice({ userId, invoice, subscription }) {
  if (!userId) {
    logger.warn('No userId for invoice', { invoiceId: invoice.id });
    return;
  }
  
  try {
    const userRef = db.collection('users').doc(userId);
    
    // Utiliser une transaction pour garantir l'atomicité
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      
      if (!snap.exists) {
        logger.warn('User does not exist', { userId });
        throw new Error(`User ${userId} not found`);
      }
      
      const userData = snap.data() || {};
      const processed = userData.processedInvoices || [];
      
      // Vérifier l'idempotence
      if (processed.includes(invoice.id)) {
        logger.info('Invoice already processed', { userId, invoiceId: invoice.id });
        return; // Déjà traité
      }
      
      // Déterminer l'abonnement
      const md = subscription.metadata || {};
      const abonnementId = userData.abonnementId || md.abonnementId || md.abonnement_id || null;
      const abonnementNom = userData.abonnementNom || md.abonnementNom || md.title || md.titre || null;
      
      const abo = await fetchAbonnementData({ abonnementId, abonnementNom: abonnementNom });
      
      if (!abo) {
        logger.warn('No abonnement found in Firestore', {
          userId,
          invoiceId: invoice.id,
          abonnementId,
          abonnementNom,
          metadata: md
        });
        
        // Marquer comme traité quand même pour éviter la boucle
        tx.update(userRef, {
          processedInvoices: admin.firestore.FieldValue.arrayUnion(invoice.id)
        });
        return;
      }
      
      const aboData = abo.data || {};
      const kg = Number(aboData.kg || 0);
      const collectes = Number(aboData.collectes || 0);
      const role = aboData.nom || abonnementNom || userData.role || '';
      
      // Calculer les périodes
      const { periodStart, periodEnd } = calculatePeriods(invoice, subscription);
      const currentPeriodEnd = toFirestoreTimestamp(subscription.current_period_end);
      
      // Mise à jour atomique de l'utilisateur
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
        processedInvoices: admin.firestore.FieldValue.arrayUnion(invoice.id),
      };
      
      // Ajouter periodStart et periodEnd si disponibles
      if (periodStart) updateData.periodStart = periodStart;
      if (periodEnd) updateData.periodEnd = periodEnd;
      
      tx.update(userRef, updateData);
      
      logger.info('User credited for invoice', {
        userId,
        invoiceId: invoice.id,
        kg,
        collectes,
        role
      });
    });
    
    // Créer la transaction (en dehors de la transaction Firestore pour éviter les timeouts)
    try {
      const { periodStart, periodEnd } = calculatePeriods(invoice, subscription);
      const typeTx = invoice.billing_reason === 'subscription_create' 
        ? 'Abonnement initial' 
        : 'Renouvellement';
      
      await db.collection('transactions').add({
        userId,
        stripeSubscriptionId: subscription.id,
        stripeInvoiceId: invoice.id,
        montant: (invoice.amount_paid || invoice.amount_due || 0) / 100,
        type: typeTx,
        role: subscription.metadata?.abonnementNom || subscription.metadata?.title || null,
        periodStart: periodStart,
        periodEnd: periodEnd,
        transactionDate: admin.firestore.FieldValue.serverTimestamp(),
        isSubscription: true,
      });
      
      logger.info('Transaction created', {
        userId,
        invoiceId: invoice.id,
        type: typeTx
      });
    } catch (error) {
      logger.error('Error creating transaction', error, {
        userId,
        invoiceId: invoice.id
      });
      // Ne pas throw pour ne pas bloquer le processus
    }
  } catch (error) {
    logger.error('Error in creditUserForInvoice', error, {
      userId,
      invoiceId: invoice.id
    });
    throw error;
  }
}

// ============================================
// ROUTES EXPRESS
// ============================================

// Health check
app.get('/', (req, res) => {
  res.json({ ok: true, message: 'API fonctionnelle' });
});

app.get('/health', (req, res) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

// Créer une session Checkout (avec validation)
app.post('/create-checkout-session', async (req, res) => {
  try {
    // Validation
    const { error, value } = schemas.createCheckoutSession.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: 'Validation failed',
        details: error.details.map(d => d.message)
      });
    }
    
    const { items, success_url, cancel_url } = value;
    
    const line_items = items.map(item => {
      const quantity = item.quantity || 1;
      
      if (item.price_id) {
        return { price: item.price_id, quantity };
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
      cancel_url: cancel_url || `${defaultOrigin}/cancel`,
      metadata: { items: JSON.stringify(items) }
    });
    
    logger.info('Checkout session created', { sessionId: session.id });
    return res.json({ url: session.url });
  } catch (err) {
    logger.error('create-checkout-session error', err);
    return res.status(500).json({ error: err.message || String(err) });
  }
});

// Créer un PaymentIntent (avec validation)
app.post('/create-payment-intent', async (req, res) => {
  try {
    // Validation
    const { error, value } = schemas.createPaymentIntent.validate(req.body);
    if (error) {
      return res.status(400).json({
        error: 'Validation failed',
        details: error.details.map(d => d.message)
      });
    }
    
    const { items, currency: bodyCurrency, userId } = value;
    
    const amount = items.reduce((sum, item) => {
      const qty = item.quantity || 1;
      const p = Number(item.price) || 0;
      return sum + p * qty;
    }, 0);
    
    if (amount <= 0) {
      return res.status(400).json({ error: 'Montant total invalide' });
    }
    
    const currency = bodyCurrency || items[0]?.currency || 'eur';
    const idempotencyKey = req.headers['idempotency-key'] || req.headers['x-idempotency-key'];
    
    let customerId = null;
    if (userId) {
      customerId = await ensureStripeCustomerForUser(String(userId));
    }
    
    const params = {
      amount,
      currency,
      automatic_payment_methods: { enabled: true },
      metadata: {
        items: JSON.stringify(items),
        ...(userId ? { userId: String(userId) } : {}),
      },
      ...(customerId ? { customer: customerId } : {}),
    };
    
    const options = idempotencyKey ? { idempotencyKey: String(idempotencyKey) } : undefined;
    
    let paymentIntent;
    try {
      paymentIntent = await stripe.paymentIntents.create(params, options);
    } catch (err) {
      if (err.code === 'resource_missing' && err.param === 'customer' && userId) {
        logger.warn('Customer invalid, recreating', { userId });
        const newCustomerId = await ensureStripeCustomerForUser(String(userId), { forceNew: true });
        if (newCustomerId) {
          paymentIntent = await stripe.paymentIntents.create(
            { ...params, customer: newCustomerId },
            options
          );
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }
    
    logger.info('PaymentIntent created', {
      paymentIntentId: paymentIntent.id,
      amount,
      currency,
      userId: userId || 'n/a'
    });
    
    return res.json({
      clientSecret: paymentIntent.client_secret,
      id: paymentIntent.id
    });
  } catch (err) {
    logger.error('create-payment-intent error', err);
    return res.status(500).json({ error: err.message || String(err) });
  }
});

// Webhook Stripe (AMÉLIORÉ avec idempotence)
app.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const sig = req.headers['stripe-signature'];
    
    if (!stripeWebhookSecret) {
      logger.error('Webhook secret not configured');
      return res.status(500).send('Server misconfigured');
    }
    
    let event;
    try {
      event = stripe.webhooks.constructEvent(req.rawBody, sig, stripeWebhookSecret);
    } catch (err) {
      logger.error('Webhook signature verification failed', err);
      return res.status(400).send(`Webhook Error: ${err.message}`);
    }
    
    if (!event || !event.type) {
      return res.status(400).send('Invalid event');
    }
    
    // Vérifier l'idempotence au niveau webhook
    const eventId = event.id;
    const processedEventsRef = db.collection('processed_webhook_events').doc(eventId);
    const processedEvent = await processedEventsRef.get();
    
    if (processedEvent.exists) {
      logger.info('Event already processed', { eventId, eventType: event.type });
      return res.json({ received: true, duplicate: true });
    }
    
    // Marquer comme traité AVANT le traitement
    await processedEventsRef.set({
      processedAt: admin.firestore.FieldValue.serverTimestamp(),
      eventType: event.type,
      livemode: event.livemode
    });
    
    logger.info('Processing webhook event', {
      eventId,
      eventType: event.type,
      livemode: event.livemode
    });
    
    // Traiter invoice.payment_succeeded
    if (event.type === 'invoice.payment_succeeded') {
      const invoice = event.data?.object;
      if (invoice && invoice.subscription) {
        try {
          const subscription = await stripe.subscriptions.retrieve(invoice.subscription, {
            expand: ['latest_invoice.payment_intent']
          });
          
          let userId = await getUserIdFromSubscription(subscription);
          
          // Fallback via email
          if (!userId && invoice.customer_email) {
            try {
              const userRecord = await admin.auth().getUserByEmail(invoice.customer_email);
              userId = userRecord.uid;
            } catch (e) {
              logger.warn('Could not find user by email', { email: invoice.customer_email });
            }
          }
          
          if (userId) {
            await retryOperation(
              () => creditUserForInvoice({ userId, invoice, subscription }),
              3,
              1000
            );
          } else {
            logger.warn('No userId found for invoice', { invoiceId: invoice.id });
          }
        } catch (e) {
          logger.error('Error processing invoice.payment_succeeded', e, {
            invoiceId: invoice.id
          });
        }
      }
    }
    
    // Traiter checkout.session.completed
    if (event.type === 'checkout.session.completed') {
      const session = event.data?.object;
      if (session?.metadata?.items) {
        try {
          const items = JSON.parse(session.metadata.items);
          for (const item of items) {
            if (item.productId) {
              const qty = Number(item.quantity) || 1;
              await db.collection('products').doc(String(item.productId)).set({
                sold: admin.firestore.FieldValue.increment(qty)
              }, { merge: true });
            }
          }
        } catch (e) {
          logger.error('Error processing checkout.session.completed', e);
        }
      }
    }
    
    // Traiter payment_intent.succeeded
    if (event.type === 'payment_intent.succeeded') {
      const pi = event.data?.object;
      if (pi?.metadata?.items) {
        try {
          const items = JSON.parse(pi.metadata.items);
          for (const item of items) {
            if (item.productId) {
              const qty = Number(item.quantity) || 1;
              await db.collection('products').doc(String(item.productId)).set({
                sold: admin.firestore.FieldValue.increment(qty)
              }, { merge: true });
            }
          }
          
          // Gérer l'offre découverte
          const DISCOVERY_PRODUCT_ID = 'uYzqfvBp8hudAiB3ikvU';
          const boughtDiscovery = items.some(it => String(it.productId) === DISCOVERY_PRODUCT_ID);
          const userId = pi.metadata?.userId;
          
          if (boughtDiscovery && userId) {
            await db.collection('users').doc(userId).set({
              hasBoughtDiscoveryOffer: true,
              'offre-test': true,
              lastDiscoveryPurchasePi: pi.id
            }, { merge: true });
          }
        } catch (e) {
          logger.error('Error processing payment_intent.succeeded', e);
        }
      }
    }
    
    return res.json({ received: true });
  } catch (err) {
    logger.error('webhook handling error', err);
    return res.status(500).send('Webhook error');
  }
});

// ============================================
// EXPORT POUR FIREBASE FUNCTIONS
// ============================================

if (require.main === module || process.env.NODE_ENV === 'development') {
  const port = process.env.PORT || 3000;
  app.listen(port, () => {
    logger.info('Server started locally', { port });
  });
} else {
  exports.stripe = functions.https.onRequest(app);
  
  // Autres fonctions Cloud Functions...
  // (garder les fonctions existantes comme sendSmsOnNewDocument, etc.)
}

