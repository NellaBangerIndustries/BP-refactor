import { choixParDefaut } from '../public/js/fiches/valeurs.js';

describe('Valeur par défaut d’un menu déroulant', () => {
  it.each([
    ["'collectif'::text", 'collectif'],
    ["'l''autre'::character varying", "l'autre"],
    ['true', 'true'],
    ['false', 'false'],
    [null, null],
    ['CURRENT_DATE', null],
    ["CASE WHEN x THEN 'prive'::text ELSE 'public'::text END", null],
  ])('%s → %s', (defaut, attendu) => expect(choixParDefaut(defaut)).toBe(attendu));
});
