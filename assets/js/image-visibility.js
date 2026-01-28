// Script pour gérer la visibilité des images selon la taille de l'écran
function updateImageVisibility() {
  const desktopImage = document.querySelector('.desktop-image');
  const responsiveImage1 = document.querySelector('.responsive-image-1');
  const responsiveImage2 = document.querySelector('.responsive-image-2');

  if (window.innerWidth <= 480) {
    desktopImage.style.display = 'none';
    responsiveImage1.style.display = 'block';
    responsiveImage2.style.display = 'block';
  } else if (window.innerWidth <= 768) {
    desktopImage.style.display = 'none';
    responsiveImage1.style.display = 'block';
    responsiveImage2.style.display = 'none';
  } else {
    desktopImage.style.display = 'block';
    responsiveImage1.style.display = 'none';
    responsiveImage2.style.display = 'none';
  }
}

window.addEventListener('load', updateImageVisibility);
window.addEventListener('resize', updateImageVisibility);
