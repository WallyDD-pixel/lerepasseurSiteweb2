// Script pour la gestion du popup et des cookies
function setCookie(name, value, days) {
  var expires = "";
  if (days) {
    var date = new Date();
    date.setTime(date.getTime() + (days*24*60*60*1000));
    expires = "; expires=" + date.toUTCString();
  }
  document.cookie = name + "=" + (value || "")  + expires + "; path=/";
}

function getCookie(name) {
  var nameEQ = name + "=";
  var ca = document.cookie.split(';');
  for(var i=0;i < ca.length;i++) {
    var c = ca[i];
    while (c.charAt(0)==' ') c = c.substring(1,c.length);
    if (c.indexOf(nameEQ) == 0) return c.substring(nameEQ.length,c.length);
  }
  return null;
}

document.addEventListener('DOMContentLoaded', (event) => {
  var lastPopup = getCookie('lastPopup');
  var now = new Date().getTime();
  if (!lastPopup || now - lastPopup > 10 * 1000) {
    var myModal = new bootstrap.Modal(document.getElementById('exampleModal'), {});
    myModal.show();
    setCookie('lastPopup', now.toString(), 1);
  }
});
