// Infobulles : tout élément qui porte `data-info` montre son texte au survol ou au focus clavier.
// Accessibilité (WCAG 1.4.13) : Échap la ferme, le pointeur peut passer dessus, elle reste tant qu'on
// ne quitte pas l'élément. Les lecteurs d'écran la lisent grâce à aria-describedby.

import { el } from './commun.js';

const DELAI_OUVERTURE = 350;
const DELAI_FERMETURE = 150;
const MARGE = 8;

let bulle;
let cible = null;
let descriptionInitiale = null;
let minuterie;
let dernierAppui = 0;

function placer() {
  const { clientWidth: largeur, clientHeight: hauteur } = document.documentElement; // sans la barre de défilement
  const c = cible.getBoundingClientRect();
  const b = bulle.getBoundingClientRect();
  const borner = (v, max) => Math.max(MARGE, Math.min(v, max - MARGE));
  // Dans le menu, à droite : dessous, elle cacherait l'entrée suivante. Ailleurs, au-dessus s'il y a la place.
  const aDroite = cible.closest('.menu') && c.right + MARGE + b.width + MARGE <= largeur;
  const x = aDroite ? c.right + MARGE : c.left + c.width / 2 - b.width / 2;
  const y = aDroite ? c.top + c.height / 2 - b.height / 2 : c.top - b.height - MARGE >= 0 ? c.top - b.height - MARGE : c.bottom + MARGE;
  bulle.style.left = `${borner(x, largeur - b.width)}px`;
  bulle.style.top = `${borner(y, hauteur - b.height)}px`;
}

function fermer() {
  clearTimeout(minuterie);
  if (!cible) return;
  if (descriptionInitiale) cible.setAttribute('aria-describedby', descriptionInitiale);
  else cible.removeAttribute('aria-describedby');
  cible = null;
  bulle.hidePopover();
}

function ouvrir(element) {
  if (element === cible) return clearTimeout(minuterie);
  fermer();
  if (!element.isConnected) return;
  cible = element;
  descriptionInitiale = element.getAttribute('aria-describedby');
  element.setAttribute('aria-describedby', [descriptionInitiale, bulle.id].filter(Boolean).join(' '));
  bulle.textContent = element.dataset.info;
  bulle.showPopover();
  placer();
}

const plusTard = (action, delai) => {
  clearTimeout(minuterie);
  minuterie = setTimeout(action, delai);
};
const porteur = (noeud) => (noeud instanceof Element ? noeud.closest('[data-info]') : null);

/** À appeler une fois par page. */
export function activerInfobulles() {
  // Navigateur sans « popover » : les écrans marchent sans infobulles.
  if (!('showPopover' in HTMLElement.prototype)) return;
  bulle = el('div', { id: 'infobulle', class: 'infobulle', role: 'tooltip', popover: 'manual' });
  document.body.append(bulle);

  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    if (bulle.contains(e.target)) return clearTimeout(minuterie);
    const element = porteur(e.target);
    if (element) return element === cible ? clearTimeout(minuterie) : plusTard(() => ouvrir(element), DELAI_OUVERTURE);
    // Un élément qui a le focus clavier garde sa bulle quand la souris bouge ailleurs.
    return plusTard(() => { if (!cible?.matches(':focus-visible')) fermer(); }, DELAI_FERMETURE);
  });
  document.documentElement.addEventListener('pointerleave', () => plusTard(fermer, DELAI_FERMETURE));
  document.addEventListener('focusin', (e) => {
    // Le focus donné par un clic n'ouvre rien : la souris a déjà montré l'info.
    if (Date.now() - dernierAppui < 300) return;
    const element = porteur(e.target);
    if (element === e.target && element.matches(':focus-visible')) ouvrir(element);
    else fermer();
  });
  document.addEventListener('focusout', fermer);
  document.addEventListener('pointerdown', () => { dernierAppui = Date.now(); fermer(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fermer(); }, true);
  document.addEventListener('input', fermer);
  document.addEventListener('scroll', fermer, true);
  addEventListener('hashchange', fermer);
  addEventListener('resize', fermer);
}
