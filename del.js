const admin = require('firebase-admin');
const readline = require('readline');

// Initialiser Firebase Admin SDK
admin.initializeApp({
  credential: admin.credential.applicationDefault(),
  databaseURL: 'https://repasseurflutter-7fc37.firebaseio.com'
});

// Liste des utilisateurs à épargner
const usersToKeep = [
  'mickael@bering-systems.com',
  'papy@app.Com',
  'ninicanter@hotmail.com',
  'ninicanter@hotmail.com',
  'coralierollin@live.fr',
  'pixygraph@gmail.com',
  'jose.moro@orange.fr',
  'lejeunemel@gmail.com',
];

// Fonction pour supprimer les utilisateurs
async function deleteUsers() {
  try {
    // Récupérer tous les utilisateurs
    const listUsersResult = await admin.auth().listUsers();
    const users = listUsersResult.users;

    // Filtrer les utilisateurs à supprimer
    const usersToDelete = users.filter(user => !usersToKeep.includes(user.email));

    // Afficher la liste des utilisateurs à supprimer
    console.log('Les utilisateurs suivants vont être supprimés :');
    usersToDelete.forEach(user => console.log(user.email));

    // Demander une confirmation
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });

    rl.question('Voulez-vous vraiment supprimer ces utilisateurs ? (y/n) ', async (answer) => {
      if (answer.toLowerCase() === 'y') {
        // Supprimer les utilisateurs
        for (const user of usersToDelete) {
          await admin.auth().deleteUser(user.uid);
          console.log(`Utilisateur supprimé: ${user.email}`);
        }
        console.log('Tous les utilisateurs non épargnés ont été supprimés.');
      } else {
        console.log('Suppression annulée.');
      }
      rl.close();
    });
  } catch (error) {
    console.error('Erreur lors de la suppression des utilisateurs:', error);
  }
}

// Exécuter la fonction
deleteUsers();