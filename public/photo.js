// Photo de caméra en grand, dans l'app. Toucher la photo l'agrandit ; un bouton l'enregistre.
import { el, icon } from './chart.js';
import { tr } from './lang.js';

// Sur iPhone et iPad, seul le menu de partage peut mettre une image dans Photos. Ailleurs, un téléchargement suffit.
const APPLE = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** « Rivière du Gouffre », 1766610000 -> « riviere-du-gouffre-2025-12-24-16h00.jpg » */
export function fileName(name, t) {
  const slug = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const date = new Date(t * 1000);
  const two = (value) => String(value).padStart(2, '0');
  return `${slug || 'camera'}-${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}-${two(date.getHours())}h${two(date.getMinutes())}.jpg`;
}

/** `opener()` : le bouton qui reprend le focus à la fermeture, même si la page a été redessinée. */
export function openPhoto({ url, title, since, opener }) {
  const name = fileName(title, since);
  let file = null;
  const image = el('img', { src: url, alt: tr('Caméra : {name}', { name: title }) });
  const zoom = el('button', { type: 'button', class: 'photo-zoom', 'aria-pressed': 'false', 'aria-label': tr('Agrandir ou réduire la photo') }, image);
  const save = el('a', { class: 'plain', href: url, download: name }, tr('Enregistrer la photo'));
  const close = el('button', { type: 'button', class: 'close', 'aria-label': tr('Fermer') }, icon('close'));
  const status = el('p', { class: 'when warn', role: 'status', hidden: '' });
  const dialog = el('dialog', { class: 'photo', 'aria-label': title },
    el('div', { class: 'photo-view' }, zoom), el('div', { class: 'photo-bar' }, el('strong', {}, title), status, save, close));

  image.addEventListener('error', () => {
    status.textContent = tr('Image indisponible pour le moment.');
    status.hidden = false;
    zoom.hidden = true;
    save.hidden = true;
  });
  zoom.addEventListener('click', () => zoom.setAttribute('aria-pressed', String(zoom.getAttribute('aria-pressed') !== 'true')));
  if (APPLE && navigator.canShare) {
    // Lue d'avance : le menu de partage doit s'ouvrir tout de suite après le toucher.
    fetch(url).then((response) => (response.ok ? response.blob() : null))
      .then((blob) => { if (blob) file = new File([blob], name, { type: 'image/jpeg' }); }).catch(() => {});
    save.addEventListener('click', (event) => {
      if (!file || !navigator.canShare({ files: [file] })) return;
      event.preventDefault();
      navigator.share({ files: [file] }).catch(() => {}); // menu fermé sans choisir
    });
  }
  const end = () => dialog.close();
  close.addEventListener('click', end);
  dialog.addEventListener('click', (event) => { if (event.target === dialog || event.target.className === 'photo-view') end(); });
  window.addEventListener('hashchange', end);
  dialog.addEventListener('close', () => {
    window.removeEventListener('hashchange', end);
    dialog.remove();
    opener()?.focus({ preventScroll: true });
  });
  document.body.append(dialog);
  dialog.showModal();
  close.focus();
}
