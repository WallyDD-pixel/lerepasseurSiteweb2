# ✅ Correction : Module nodemailer manquant

## Problème résolu
- ✅ Créé le fichier `functions/functions/nodemailer.js`
- ✅ Ajouté `nodemailer` aux dépendances dans `package.json`

## Prochaines étapes

### 1. Installer les dépendances

```powershell
# Depuis le dossier functions/functions
cd functions
npm install
```

### 2. Redéployer

```powershell
# Depuis le dossier functions
firebase deploy --only functions
```

## Configuration email (optionnel)

Pour configurer l'envoi d'emails, vous pouvez :

### Option 1 : Via functions.config()

```powershell
firebase functions:config:set email.host="smtp.gmail.com"
firebase functions:config:set email.port="587"
firebase functions:config:set email.user="votre-email@gmail.com"
firebase functions:config:set email.pass="votre-mot-de-passe-app"
firebase functions:config:set email.from="Le Repasseur <noreply@le-repasseur.fr>"
```

### Option 2 : Via l'interface admin

Les emails fonctionneront avec la configuration par défaut (Gmail) ou vous pourrez configurer via l'interface admin plus tard.

## Note

Le module nodemailer est maintenant configuré pour :
- Utiliser la configuration depuis `functions.config()` en priorité
- Fallback sur les variables d'environnement
- Utiliser un transporteur de test si aucune configuration n'est trouvée (pour le développement)
