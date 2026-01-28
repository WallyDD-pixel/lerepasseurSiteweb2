# Le Repasseur - Site Web

Application web pour la gestion de services de repassage avec système d'abonnements et de réservations.

## 🚀 Fonctionnalités

- **Authentification** : Système de connexion/inscription avec Firebase Auth
- **Abonnements** : Gestion des abonnements mensuels/annuels avec Stripe
- **Produits** : Achat de produits ponctuels (kg, collectes)
- **Réservations** : Système de réservation de créneaux
- **Paiements** : Intégration Stripe pour les paiements sécurisés
- **Administration** : Panel d'administration complet
- **Codes promo** : Système de codes promotionnels

## 🛠️ Technologies

- **Frontend** : HTML5, CSS3, JavaScript (Vanilla)
- **Backend** : Firebase Functions (Node.js)
- **Base de données** : Firestore
- **Authentification** : Firebase Auth
- **Paiements** : Stripe API
- **Email** : Nodemailer (Gmail SMTP)

## 📋 Prérequis

- Node.js 20+
- Firebase CLI
- Compte Firebase
- Compte Stripe (test/live)

## 🔧 Installation

1. **Cloner le dépôt**
```bash
git clone https://github.com/VOTRE_USERNAME/lerepasseurSiteweb.git
cd lerepasseurSiteweb
```

2. **Installer les dépendances**
```bash
# Dépendances racine
npm install

# Dépendances Firebase Functions
cd functions/functions
npm install
cd ../..
```

3. **Configuration Firebase**
- Créer un projet Firebase
- Configurer Firebase CLI : `firebase login`
- Sélectionner le projet : `firebase use repasseurflutter-7fc37`

4. **Configuration Stripe**
- Obtenir les clés API Stripe (test/live)
- Configurer via le panel admin (`pricing/Admin.html`) ou Firebase Functions config

5. **Configuration Email**
```bash
firebase functions:config:set email.user="votre-email@gmail.com" email.pass="votre-mot-de-passe-app"
firebase functions:config:set email.from="Le Repasseur <votre-email@gmail.com>"
```

## 🚀 Déploiement

### Déployer les fonctions Firebase
```bash
cd functions/functions
firebase deploy --only functions
```

### Configuration Stripe dans Firestore
Les clés Stripe peuvent être configurées via le panel admin ou directement dans Firestore :
- Collection : `config`
- Document : `stripe`
- Structure :
```json
{
  "test": {
    "secretKey": "sk_test_...",
    "webhookSecret": "whsec_...",
    "publicKey": "pk_test_..."
  },
  "live": {
    "secretKey": "sk_live_...",
    "webhookSecret": "whsec_...",
    "publicKey": "pk_live_..."
  },
  "activeMode": "test"
}
```

## 📁 Structure du projet

```
lerepasseurSiteweb/
├── admin/              # Pages d'administration
├── assets/             # Ressources statiques (images, CSS, JS)
├── back/               # Pages backend
├── functions/          # Firebase Cloud Functions
│   └── functions/
│       ├── index.js    # Code principal des fonctions
│       └── package.json
├── partials/           # Partials HTML réutilisables
├── pricing/            # Pages de tarification
├── sign-in/            # Pages d'authentification
└── index.html          # Page d'accueil
```

## 🔐 Sécurité

⚠️ **IMPORTANT** : Ne jamais commiter :
- Fichiers Firebase Admin SDK (`*-firebase-adminsdk-*.json`)
- Clés API Stripe
- Fichiers `.env`
- Mots de passe et secrets

## 📝 Documentation

- `GUIDE_DEPLOIEMENT.md` : Guide de déploiement détaillé
- `DEPLOIEMENT_RAPIDE.md` : Guide de déploiement rapide
- `CONFIGURATION_EMAIL.md` : Configuration de l'envoi d'emails

## 📄 Licence

Propriétaire - Tous droits réservés

## 👤 Auteur

Le Repasseur

## 🆘 Support

Pour toute question ou problème, contactez l'équipe de développement.
