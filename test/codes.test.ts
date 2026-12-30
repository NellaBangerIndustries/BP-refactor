import { proposerCode } from '../public/js/fiches/codes.js';

describe('Code proposé d’après le libellé', () => {
  it.each([
    ['Violon', 'VIO'],
    ['Éveil', 'EVE'],
    ['Formation musicale', 'FM'],
    ['Musique de chambre', 'MC'],
    ['Classe d’orchestre', 'CO'],
    ['Premier cycle, 1re année', '1C1'],
    ['2ème cycle 3e année', '2C3'],
    ['Cycle 1', 'C1'],
    ['3e année', '3A'],
    ['Or', 'OR'],
    ['', ''],
    [' — ', ''],
  ])('« %s » → « %s »', (libelle, attendu) => expect(proposerCode(libelle)).toBe(attendu));

  it('évite un code déjà pris', () => {
    expect(proposerCode('Violoncelle', ['VIO'])).toBe('VIOL');
    expect(proposerCode('Danse contemporaine', ['dc', 'DC2'])).toBe('DC3');
    expect(proposerCode('Alto', ['ALT', 'ALTO'])).toBe('ALT2');
    expect(proposerCode('Premier cycle, 1re année', ['1C1'])).toBe('1C1-2');
  });
});
