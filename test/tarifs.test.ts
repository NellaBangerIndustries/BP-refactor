import { calculer, estAdulte, type Situation, trancheDe, trimestresDus } from '../src/tarifs/calcul.js';
import { MODELE } from '../src/tarifs/modele.js';

const base: Situation = {
  formule: 'parcours', supplements: [], location: false, trajet: false, premiereInscription: false, mdphVueLe: null,
  naissance: '2015-03-02', inscription: '2026-06-20', rentree: '2026-09-01', quotient: 120000, horsTerritoire: false,
};
const tarif = (s: Partial<Situation> = {}) => calculer(MODELE, { ...base, ...s });
const total = (s: Partial<Situation> = {}) => tarif(s).total / 100;

describe('Tarif selon la grille 2026-2027', () => {
  it('choisit la tranche du quotient, la plus haute sans justificatif', () => {
    const lettres = [0, 100000, 100001, 100050, 150000, 200000, 250000, 250001, null].map((q) => trancheDe(MODELE.seuils, q));
    expect(lettres).toEqual([0, 0, 1, 1, 1, 2, 3, 4, 4]);
    expect(total()).toBe(294);
    expect(tarif({ quotient: null })).toMatchObject({ total: 42200, tranche: 'E', manques: [] });
  });

  it('adulte à 18 ans, à la rentrée ou à l’inscription si elle est plus tardive', () => {
    expect(estAdulte('2008-09-01', '2026-09-01', '2026-06-20')).toBe(true);
    expect(estAdulte('2008-09-02', '2026-09-01', '2026-06-20')).toBe(false);
    expect(estAdulte('2008-11-15', '2026-09-01', '2026-11-15')).toBe(true);
    expect(total({ naissance: '2006-01-01' })).toBe(422);
    expect(total({ formule: 'atelier', naissance: '2006-01-01' })).toBe(177);
  });

  it('arrivée en cours d’année : trimestre entamé dû, frais entiers', () => {
    expect(['2026-12-31', '2027-01-01', '2027-03-31', '2027-04-01'].map((d) => trimestresDus('2026-09-01', d))).toEqual([3, 2, 2, 1]);
    expect(total({ inscription: '2027-01-10' })).toBe(196);
    expect(total({ inscription: '2027-01-10', premiereInscription: true })).toBe(226);
    expect(total({ inscription: '2027-01-10', quotient: 0 })).toBe(150.67);
  });

  it('majoration de 15 % sur les cours, ni sur les frais ni sur la location', () => {
    expect(total({ horsTerritoire: true })).toBe(338.1);
    expect(total({ horsTerritoire: true, location: true, premiereInscription: true })).toBe(484.1); // 294 + 44,10 + 116 + 30
    expect(total({ horsTerritoire: true, formule: 'inclusif', mdphVueLe: '2026-06-20' })).toBe(226);
  });

  it('réduction de 10 % sur les cours, ni sur les frais ni sur la location, jamais hors territoire ni pour les CHAMD', () => {
    expect(total({ trajet: true, premiereInscription: true, location: true })).toBe(410.6); // 294 − 29,40 + 116 + 30
    expect(total({ trajet: true, horsTerritoire: true })).toBe(338.1);
    expect(total({ trajet: true, formule: 'chamd', location: true })).toBe(166);
  });

  it('CHAMD : 50 € par an, sans frais de première inscription', () => {
    expect(tarif({ formule: 'chamd', premiereInscription: true, inscription: '2027-05-01' })).toMatchObject({ total: 5000, manques: [] });
  });

  it('compte les disciplines supplémentaires', () => {
    expect(total({ supplements: [null, null] })).toBe(504);
    expect(total({ supplements: [null], naissance: '2006-01-01' })).toBe(612);
    expect(total({ formule: 'initiation' })).toBe(168);
  });

  it('discipline ajoutée en cours d’année : prorata de sa propre date', () => {
    expect(total({ supplements: ['2026-10-05'] })).toBe(399);
    expect(total({ supplements: ['2027-01-10', '2027-04-02'] })).toBe(399); // 294 + 70 + 35
    // Élève arrivé en janvier : jamais plus que ses propres trimestres.
    expect(total({ inscription: '2027-01-10', supplements: [null, '2026-10-05', '2027-05-01'] })).toBe(371); // 196 + 70 + 70 + 35
    expect(tarif({ supplements: ['2027-01-10'] }).lignes[1].libelle).toContain('depuis le 10/01/2027');
  });

  it('dit ce qui manque au lieu de deviner', () => {
    expect(tarif({ formule: null }).manques).toHaveLength(1);
    expect(tarif({ naissance: null, horsTerritoire: null }).manques).toHaveLength(2);
    expect(tarif({ formule: 'initiation', naissance: null }).manques).toEqual([]);
    expect(tarif({ formule: 'inclusif' }).manques).toHaveLength(1);
  });
});
