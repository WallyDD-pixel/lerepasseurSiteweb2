# 🚀 Déploiement Final - Commandes

## ✅ Clés Stripe configurées

Les clés Stripe sont configurées (actuellement en mode TEST avec des placeholders).

**Note** : Vous avez configuré des valeurs de test. Vous pouvez :
- Les remplacer par vos vraies clés plus tard via l'interface admin
- OU les reconfigurer avec `firebase functions:config:set` puis redéployer

## 📋 Dernière étape : Déployer

### 1. Retourner à la racine du projet

```powershell
cd ..\..
# Vous devriez être dans : C:\Users\lespcdewarren\Downloads\Downloads\lerepasseurSiteweb
```

### 2. Déployer les fonctions

```powershell
firebase deploy --only functions
```

**⏱️ Le déploiement peut prendre 5-10 minutes la première fois.**

### 3. Vérifier le déploiement

```powershell
# Voir les logs
firebase functions:log

# Lister les fonctions déployées
firebase functions:list
```

## ⚠️ Note sur la dépréciation

Le message de dépréciation de `functions.config()` n'est **pas urgent** :
- L'API sera désactivée en **mars 2026**
- Vous avez encore plus d'un an
- Les fonctions continueront de fonctionner normalement

**Solution future** : Migrer vers les variables d'environnement (`.env`) ou utiliser Firestore (déjà implémenté dans votre code !).

## 🎯 Après le déploiement

Une fois déployé, vous pourrez :
1. ✅ Accéder à l'interface admin
2. ✅ Aller dans "Configuration Stripe"
3. ✅ Configurer vos vraies clés Stripe (elles seront stockées dans Firestore)
4. ✅ Tester la connexion Stripe

Les clés configurées via l'interface admin seront automatiquement utilisées par le backend (priorité Firestore > functions.config()).
