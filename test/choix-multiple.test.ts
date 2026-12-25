import { ecrireTableau, lireTableau } from '../public/js/fiches/choix-multiple.js';

describe('Tableau d’identifiants PostgreSQL', () => {
  it('se lit et s’écrit dans un ordre stable', () => expect(ecrireTableau(lireTableau('{b,a}'))).toBe('{a,b}'));
  it.each([[null], [''], ['{}']])('%s : aucun identifiant, donc valeur vide', (v) => {
    expect(lireTableau(v)).toEqual([]);
    expect(ecrireTableau([])).toBe('');
  });
});
