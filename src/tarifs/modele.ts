import type { Grille } from './calcul.js';

const euros = (...prix: number[]) => prix.map((p) => p * 100);

/** Grille 2026-2027 du conservatoire : proposée à la saisie quand aucune année n'a encore de grille. */
export const MODELE: Grille = {
  seuils: euros(1000, 1500, 2000, 2500),
  initiation: euros(116, 168, 200, 243, 285),
  parcoursEnfant: euros(226, 294, 326, 358, 422),
  parcoursAdulte: euros(358, 422, 486, 527, 591),
  atelierEnfant: euros(95, 121, 153, 180, 205),
  atelierAdulte: euros(137, 177, 225, 275, 323),
  supplementEnfant: euros(85, 105, 126, 148, 173),
  supplementAdulte: euros(158, 190, 232, 274, 316),
  location: euros(85, 116, 126, 137, 173),
  inclusif: 22600,
  fraisPremiere: 3000,
  fraisChamd: 5000,
  reductionTrajet: 10,
  majorationHors: 15,
};
