# 📦 Installation des dépendances

## Problème
Le module `nodemailer` n'est pas installé dans `node_modules`.

## Solution : Installer les dépendances

### Depuis le dossier functions/functions

```powershell
# Aller dans le dossier functions/functions
cd functions

# Installer toutes les dépendances (y compris nodemailer)
npm install
```

### Puis redéployer

```powershell
# Retourner dans functions/
cd ..

# Déployer
firebase deploy --only functions
```

## Commandes complètes

```powershell
# 1. Aller dans functions/functions
cd functions

# 2. Installer les dépendances
npm install

# 3. Retourner dans functions/
cd ..

# 4. Déployer
firebase deploy --only functions
```

## Vérification

Après `npm install`, vous devriez voir `nodemailer` dans `functions/functions/node_modules/`.
