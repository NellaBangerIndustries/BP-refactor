import { decider, memeNom } from '../public/js/communes.js';

const commune = (nom: string, codePostal: string) => ({ nom, codePostal });
const HYERES = commune('Hyères', '83400');
const [FARLEDE, SOLLIES] = [commune('La Farlède', '83210'), commune('Solliès-Pont', '83210')];
const ville = (v: string) => (c: { nom: string }) => memeNom(c.nom, v);

describe('Code postal et ville qui se remplissent l’un l’autre', () => {
  it.each([['hyeres', 'Hyères', true], ['ST DENIS', 'Saint-Denis', true], ['Ste-Maxime', 'Sainte-Maxime', true], ['L’Haÿ les Roses', "L'Haÿ-les-Roses", true], ['Paris', 'Parisot', false]])(
    '%s / %s : %s', (a, b, attendu) => expect(memeNom(a, b)).toBe(attendu));

  it('remplit quand il n’y a qu’une possibilité', () => expect(decider([HYERES], ville(''), true)).toEqual({ retenir: HYERES }));
  it('propose quand il y en a plusieurs', () => expect(decider([FARLEDE, SOLLIES], ville(''), true)).toEqual({ proposer: [FARLEDE, SOLLIES] }));
  it('garde la commune déjà saisie si elle convient', () => expect(decider([FARLEDE, SOLLIES], ville('sollies pont'), false)).toEqual({ retenir: SOLLIES }));
  it('n’écrase pas une saisie libre', () => expect(decider([HYERES], ville('Berlin'), false)).toEqual({ proposer: [HYERES] }));
  it('ne fait rien pour un code inconnu', () => expect(decider([], ville('Berlin'), true)).toBeNull());
});
