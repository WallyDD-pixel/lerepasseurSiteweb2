# 🔧 Solution : Projet Firebase non accessible

## Problème
Le projet `repasseurflutter-7fc37` existe dans votre code mais n'apparaît pas dans vos projets Firebase accessibles.

## Solutions possibles

### Option 1 : Ajouter le projet manuellement

Si le projet existe mais n'est pas dans votre liste, essayez de l'ajouter :

```powershell
# Depuis la racine du projet
firebase use --add
```

Puis entrez manuellement : `repasseurflutter-7fc37`

### Option 2 : Vérifier les permissions

Le projet existe peut-être mais vous n'avez pas les permissions. Vérifiez :
1. Que vous êtes connecté avec le bon compte Google
2. Que vous avez été invité au projet Firebase
3. Contactez le propriétaire du projet pour obtenir l'accès

### Option 3 : Utiliser un projet existant

Si vous avez accès à un autre projet, vous pouvez :

1. **Créer un nouveau projet Firebase** :
   - Allez sur https://console.firebase.google.com/
   - Créez un nouveau projet
   - Notez l'ID du projet

2. **Mettre à jour la configuration** :
   ```powershell
   # Modifier le fichier .firebaserc
   # Remplacer repasseurflutter-7fc37 par votre nouveau projet ID
   ```

3. **Mettre à jour la configuration Firebase dans le code** :
   - Modifier les fichiers qui contiennent `repasseurflutter-7fc37`
   - Remplacer par votre nouveau projet ID

### Option 4 : Vérifier le compte Firebase

Vérifiez que vous êtes connecté avec le bon compte :

```powershell
firebase login:list
```

Si vous devez changer de compte :
```powershell
firebase logout
firebase login
```

## Projets disponibles dans votre compte

D'après la liste, vous avez accès à :
- `app1-fe918`
- `gallela-cc1f8`
- `gallela1`
- `ryde-ee3f6`
- `yugoo-5e4e2`

## Recommandation

**Si vous travaillez sur "Le Repasseur"**, vous devriez :
1. Vérifier que le projet `repasseurflutter-7fc37` existe dans la console Firebase
2. Demander l'accès au projet si vous n'êtes pas le propriétaire
3. OU créer un nouveau projet Firebase pour "Le Repasseur"

## Pour continuer le déploiement

Une fois que vous avez accès au bon projet :

```powershell
# Définir le projet
firebase use repasseurflutter-7fc37

# OU si vous créez un nouveau projet
firebase use --add
# Puis sélectionnez ou entrez l'ID du projet

# Vérifier
firebase use

# Continuer avec le déploiement
firebase functions:config:set stripe.secret="sk_live_VOTRE_CLE"
firebase deploy --only functions
```
