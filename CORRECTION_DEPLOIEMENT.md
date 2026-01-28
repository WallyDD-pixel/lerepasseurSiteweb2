# 🔧 Correction : Emplacement du fichier firebase.json

## Problème
Le fichier `firebase.json` est dans le dossier `functions/`, pas à la racine.

## Solution : Déployer depuis le bon dossier

### Option 1 : Déployer depuis le dossier functions (RECOMMANDÉ)

```powershell
# Aller dans le dossier functions
cd functions

# Déployer
firebase deploy --only functions
```

### Option 2 : Créer un firebase.json à la racine (ALTERNATIVE)

Si vous préférez déployer depuis la racine, créez un `firebase.json` à la racine :

```json
{
  "functions": [
    {
      "source": "functions/functions",
      "codebase": "default",
      "ignore": [
        "node_modules",
        ".git",
        "firebase-debug.log",
        "firebase-debug.*.log",
        "*.local"
      ]
    }
  ]
}
```

Puis copiez aussi le `.firebaserc` à la racine.

## ✅ Commande à exécuter maintenant

```powershell
cd functions
firebase deploy --only functions
```
