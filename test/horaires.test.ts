import { normaliserPlages } from '../public/js/fiches/horaires.js';

describe('Horaires d’un site : saisie d’un jour', () => {
  it.each([
    ['', ''],
    ['9h-12h, 14h-18h30', '9h-12h, 14h-18h30'],
    ['14:00 à 18:30 / 09:00-12:00', '9h-12h, 14h-18h30'],
    ['9h-12h et 13h–24h', '9h-12h, 13h-24h'],
    ['9h05 - 12h', '9h05-12h'],
  ])('« %s » → « %s »', (saisie, attendu) => expect(normaliserPlages(saisie)).toBe(attendu));

  it.each([
    ['matin', /n’est pas un horaire/],
    ['9h-', /n’est pas un horaire/],
    ['9h-12h,', /n’est pas un horaire/],
    ['9h-25h', /n’existe pas/],
    ['9h75-12h', /n’existe pas/],
    ['12h-9h', /après le début/],
    ['9h-13h, 12h-18h', /se chevauchent/],
  ])('refuse « %s »', (saisie, message) => expect(() => normaliserPlages(saisie)).toThrow(message));
});
