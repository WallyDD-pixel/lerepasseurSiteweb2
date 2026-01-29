# Configuration Firebase

## ⚠️ IMPORTANT : Sécurité des clés API

**NE COMMITEZ JAMAIS vos vraies clés API Firebase dans le code source !**

Tous les fichiers HTML et JavaScript utilisent maintenant des placeholders pour la configuration Firebase.

## Configuration

### Option 1 : Fichier de configuration centralisé (Recommandé)

1. Copiez le fichier d'exemple :
   ```bash
   cp assets/js/firebase-config.example.js assets/js/firebase-config.js
   ```

2. Éditez `assets/js/firebase-config.js` et remplacez les placeholders par vos vraies valeurs :
   ```javascript
   window.firebaseConfig = {
       apiKey: "VOTRE_VRAIE_API_KEY",
       authDomain: "votre-projet.firebaseapp.com",
       projectId: "votre-projet-id",
       storageBucket: "votre-projet.appspot.com",
       messagingSenderId: "123456789012",
       appId: "1:123456789012:web:abcdef123456",
       measurementId: "G-XXXXXXXXXX"
   };
   ```

3. Ajoutez le script dans vos fichiers HTML **AVANT** l'initialisation Firebase :
   ```html
   <script src="/assets/js/firebase-config.js"></script>
   <script src="https://www.gstatic.com/firebasejs/8.10.0/firebase-app.js"></script>
   <!-- ... autres scripts Firebase ... -->
   <script>
       // La configuration sera automatiquement chargée depuis window.firebaseConfig
       firebase.initializeApp(window.firebaseConfig);
   </script>
   ```

### Option 2 : Variables d'environnement (Pour développement)

Définissez les variables avant de charger vos scripts :
```html
<script>
    window.FIREBASE_API_KEY = "VOTRE_API_KEY";
    window.FIREBASE_AUTH_DOMAIN = "votre-projet.firebaseapp.com";
    window.FIREBASE_PROJECT_ID = "votre-projet-id";
    // ... etc
</script>
<script src="/assets/js/firebase-config.js"></script>
```

### Option 3 : Configuration inline (Non recommandé)

Si vous devez absolument configurer inline, remplacez les placeholders dans chaque fichier HTML :
```javascript
var firebaseConfig = {
    apiKey: "VOTRE_API_KEY_FIREBASE",
    authDomain: "VOTRE_PROJECT_ID.firebaseapp.com",
    projectId: "VOTRE_PROJECT_ID",
    // ... etc
};
```

## Où trouver vos clés Firebase

1. Allez sur [Firebase Console](https://console.firebase.google.com/)
2. Sélectionnez votre projet
3. Cliquez sur l'icône ⚙️ (Paramètres du projet)
4. Allez dans l'onglet "Vos applications"
5. Cliquez sur l'application web
6. Copiez la configuration

## Fichiers modifiés

Tous les fichiers suivants ont été mis à jour avec des placeholders :
- Tous les fichiers `.html` à la racine et dans les dossiers principaux
- `assets/js/database/firebase-abonnements.js`
- `del.js`

Les dossiers `back/`, `public/`, `ckeditor/` ont été exclus du remplacement automatique.

## Vérification

Pour vérifier qu'aucune clé réelle n'est dans le code :
```bash
grep -r "AIzaSy" . --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=back --exclude-dir=public
```

Si vous voyez encore des clés réelles, elles doivent être remplacées manuellement.
