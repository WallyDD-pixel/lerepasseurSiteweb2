// Script pour la gestion Firebase des abonnements et formulaires
// Initialisation de Firebase
// Configuration Firebase - À configurer via variables d'environnement ou fichier de config
// NE COMMITEZ JAMAIS vos vraies clés API dans le code source
var firebaseConfig = window.firebaseConfig || {
  apiKey: "VOTRE_API_KEY_FIREBASE",
  authDomain: "VOTRE_PROJECT_ID.firebaseapp.com",
  projectId: "VOTRE_PROJECT_ID",
  storageBucket: "VOTRE_PROJECT_ID.appspot.com",
  messagingSenderId: "VOTRE_MESSAGING_SENDER_ID",
  appId: "VOTRE_APP_ID",
  measurementId: "VOTRE_MEASUREMENT_ID"
};
firebase.initializeApp(firebaseConfig);
var db = firebase.firestore();

document.querySelector('form').addEventListener('submit', function(e) {
  e.preventDefault();
  var email = document.getElementById('email').value;
  db.collection("Emails").add({
      email: email
  })
  .then((docRef) => {
      console.log("Document written with ID: ", docRef.id);
  })
  .catch((error) => {
      console.error("Error adding document: ", error);
  });
  var myModal = bootstrap.Modal.getInstance(document.getElementById('exampleModal'));
  myModal.hide();
});
