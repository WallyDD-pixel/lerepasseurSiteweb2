# 📦 Dépendances et hébergement

## Firebase Functions (Backend)

### ✅ Pas besoin de npm install manuellement

Quand vous faites `firebase deploy --only functions`, Firebase :
1. ✅ Lit automatiquement votre `package.json`
2. ✅ Installe toutes les dépendances listées (y compris `nodemailer`, `stripe`, etc.)
3. ✅ Empaquette le tout
4. ✅ Déploie sur Google Cloud Functions

**Conclusion** : Vous n'avez rien à faire manuellement. Le déploiement gère tout automatiquement.

### Vérification

Vous pouvez vérifier que tout est bien installé en regardant les logs de déploiement. Vous devriez voir :
- `functions: packaged ... for uploading` - Cela signifie que les dépendances ont été installées et empaquetées

## Frontend (si hébergement séparé)

### Si vous avez un hébergement web classique

Si votre site frontend (HTML/CSS/JS) est hébergé sur un serveur web classique (pas Firebase Hosting), alors :

1. **Pour les dépendances npm côté client** : 
   - Si vous utilisez des modules npm dans le frontend (via webpack, vite, etc.), vous devez rebuilder le projet
   - Exemple : `npm run build` puis uploader les fichiers générés

2. **Pour les fichiers statiques** :
   - Les fichiers HTML/CSS/JS modifiés doivent être uploadés sur votre serveur
   - Pas besoin de `npm install` pour les fichiers statiques

## Dans votre cas

### Backend (Firebase Functions)
✅ **Rien à faire** - Le déploiement gère tout automatiquement

### Frontend (Admin.html, etc.)
- Si hébergé sur Firebase Hosting : `firebase deploy --only hosting`
- Si hébergé ailleurs : Uploader les fichiers modifiés (Admin.html, etc.)

## Résumé

| Composant | Action nécessaire |
|-----------|-------------------|
| Firebase Functions | ✅ Rien - déploiement automatique |
| Frontend (Firebase Hosting) | `firebase deploy --only hosting` |
| Frontend (autre hébergement) | Uploader les fichiers modifiés |

## Vérification que tout fonctionne

Pour vérifier que les nouveaux modules sont bien déployés :
```powershell
firebase functions:log
```

Vous devriez voir les logs de vos fonctions qui utilisent `nodemailer`, etc.
