import { delaiRestant, resume } from '../public/js/rappels-materiel.js';

describe('Rappels du matériel : textes', () => {
  it.each([[12, 'Dans 12 jours'], [1, 'Demain'], [0, 'Aujourd’hui'], [-1, 'En retard de 1 jour'], [-3, 'En retard de 3 jours']])(
    '%i → %s', (jours, attendu) => expect(delaiRestant(jours)).toBe(attendu));
  it('résume le nombre et les retards', () => {
    expect(resume([{ jours: 4 }])).toBe('1 rappel');
    expect(resume([{ jours: 4 }, { jours: -2 }])).toBe('2 rappels, dont 1 en retard');
  });
});
