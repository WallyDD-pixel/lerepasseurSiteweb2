const nodemailer = require('nodemailer');
const functions = require('firebase-functions');

// Configuration depuis functions.config() ou variables d'environnement
const cfg = functions.config() || {};

// Configuration du transporteur email
// Supporte Gmail, SMTP personnalisé, etc.
const getTransporter = () => {
  // Essayer de récupérer depuis functions.config()
  const emailConfig = cfg.email || {};
  
  // Configuration SMTP
  const smtpConfig = {
    host: emailConfig.host || process.env.SMTP_HOST || 'smtp.gmail.com',
    port: emailConfig.port || Number(process.env.SMTP_PORT) || 587,
    secure: emailConfig.secure === true || process.env.SMTP_SECURE === 'true' || false, // true pour 465, false pour autres ports
    auth: {
      user: emailConfig.user || process.env.SMTP_USER || '',
      pass: emailConfig.pass || process.env.SMTP_PASS || ''
    }
  };

  // Si aucune configuration n'est fournie, utiliser un transporteur de test (pour développement)
  if (!smtpConfig.auth.user || !smtpConfig.auth.pass) {
    console.warn('[Nodemailer] Aucune configuration email trouvée. Utilisation d\'un transporteur de test.');
    // Retourner un transporteur de test qui affiche les emails dans la console
    return nodemailer.createTransport({
      host: 'smtp.ethereal.email',
      port: 587,
      auth: {
        user: 'test@example.com',
        pass: 'test'
      }
    });
  }

  return nodemailer.createTransport(smtpConfig);
};

// Créer le transporteur
const transporter = getTransporter();

// Vérifier la configuration au démarrage (optionnel)
if (process.env.NODE_ENV !== 'production') {
  transporter.verify((error, success) => {
    if (error) {
      console.warn('[Nodemailer] Erreur de configuration:', error.message);
      console.warn('[Nodemailer] Les emails ne seront pas envoyés. Configurez avec: firebase functions:config:set email.user="..." email.pass="..."');
    } else {
      console.log('[Nodemailer] Configuration email vérifiée avec succès');
    }
  });
}

// Exporter le transporteur pour utilisation directe
module.exports = transporter;

// Exporter aussi une fonction sendMail pour compatibilité
module.exports.sendMail = async (mailOptions) => {
  try {
    const info = await transporter.sendMail({
      from: mailOptions.from || cfg.email?.from || process.env.SMTP_FROM || 'noreply@le-repasseur.fr',
      ...mailOptions
    });
    console.log('[Nodemailer] Email envoyé:', info.messageId);
    return info;
  } catch (error) {
    console.error('[Nodemailer] Erreur envoi email:', error);
    throw error;
  }
};
