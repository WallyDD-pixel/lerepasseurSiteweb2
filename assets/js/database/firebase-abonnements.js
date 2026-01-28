// Script pour la gestion Firebase des abonnements et formulaires
// Initialisation de Firebase
var firebaseConfig = {
  apiKey: "AIzaSyDS86aEvc071-c0HTS8sJi_xQ01boa1q60",
  authDomain: "repasseurflutter-7fc37.firebaseapp.com",
  projectId: "repasseurflutter-7fc37",
  storageBucket: "repasseurflutter-7fc37.appspot.com",
  messagingSenderId: "348979158571",
  appId: "1:348979158571:web:8c8214ab09b160b10c546e",
  measurementId: "G-CWPDXBH4LT"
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
