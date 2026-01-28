# 📧 Configuration de l'email

## Configuration Gmail pour nodemailer

Vous avez fourni :
- **Email** : `lerepasseur441@gmail.com`
- **Mot de passe d'application** : `bkwx lnaa txfh foqd`

## Commandes à exécuter

Depuis le dossier `functions/` :

```powershell
# Configurer l'email Gmail
firebase functions:config:set email.host="smtp.gmail.com"
firebase functions:config:set email.port="587"
firebase functions:config:set email.user="lerepasseur441@gmail.com"
firebase functions:config:set email.pass="bkwx lnaa txfh foqd"
firebase functions:config:set email.from="Le Repasseur <lerepasseur441@gmail.com>"
```

## Redéployer après configuration

```powershell
firebase deploy --only functions
```

## Note importante

Le mot de passe d'application Gmail doit être utilisé sans espaces. Si le mot de passe contient des espaces, supprimez-les :

```powershell
firebase functions:config:set email.pass="bkwxlnaatxfhfoqd"
```

## Vérification

Après le déploiement, les emails seront envoyés depuis `lerepasseur441@gmail.com` avec le nom d'affichage "Le Repasseur".
