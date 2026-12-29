import { ECRANS } from '../public/js/fiches/ecrans.js';
import { INFOS_COLONNES, INFOS_ONGLETS, infoColonne } from '../public/js/infos.js';

describe('Textes des infobulles', () => {
  it('décrit des onglets et des entités qui existent', () => {
    const entites = [...Object.keys(INFOS_ONGLETS), ...Object.keys(INFOS_COLONNES).filter((c) => c.includes('.')).map((c) => c.split('.').slice(0, 2).join('.'))];
    expect(entites.filter((e) => !(e in ECRANS))).toEqual([]);
  });

  it('préfère le texte propre à l’entité', () => {
    expect(infoColonne('pedagogie.inscription', 'foyer_id')).toMatch(/paie/);
    expect(infoColonne('personnes.membre_foyer', 'foyer_id')).toBeUndefined();
  });
});
