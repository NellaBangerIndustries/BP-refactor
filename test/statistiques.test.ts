import { criteres, libelleAge } from '../src/statistiques/criteres.js';
import { AgesSchema } from '../src/statistiques/statistiques.controller.js';
import { arc, AUTRES, couleurs, csv, lireBornes, regrouper, trier } from '../public/js/statistiques/calculs.js';

const cat = (cle: string, n: number, ordre: number | null = null) => ({ cle, libelle: cle || 'Vide', ordre, n });
const cles = (l: { cle: string }[]) => l.map((c) => c.cle);

describe('Statistiques : calculs', () => {
  it('nomme les tranches d’âge', () => {
    const b = [6, 11, 18, 19];
    expect([0, 1, 2, 3, 4].map((c) => libelleAge(c, b))).toEqual(['Moins de 6 ans', '6 à 10 ans', '11 à 17 ans', '18 ans', '19 ans et plus']);
    expect([0, 1, 7].map((c) => libelleAge(c, null))).toEqual(['Moins d’un an', '1 an', '7 ans']);
  });

  it('n’accepte que des tranches croissantes', () => {
    expect(AgesSchema.parse('6,11')).toEqual([6, 11]);
    expect(AgesSchema.parse('annee')).toBeNull();
    for (const v of ['11,6', '0,5', '6,6', '6;drop', '']) expect(AgesSchema.safeParse(v).success).toBe(false);
    expect(lireBornes('6, 11 15')).toEqual([6, 11, 15]);
    for (const v of ['11, 6', 'abc', '', '6.5']) expect(lireBornes(v)).toBeNull();
  });

  it('trie, les élèves sans valeur toujours en dernier', () => {
    const l = [cat('', 9, null), cat('b', 1, 1), cat('a', 5, 2)];
    expect(cles(trier(l, 'naturel'))).toEqual(['b', 'a', '']);
    expect(cles(trier(l, 'effectif'))).toEqual(['a', 'b', '']);
    expect(cles(trier(l, 'nom'))).toEqual(['a', 'b', '']);
  });

  it('réunit les plus petites catégories sans perdre d’élèves', () => {
    const l = Array.from({ length: 12 }, (_, i) => cat(`c${i}`, i + 1));
    const { visibles, reunies } = regrouper(l, 8);
    expect(visibles).toHaveLength(8);
    expect(visibles.at(-1)).toMatchObject({ cle: AUTRES, n: 1 + 2 + 3 + 4 + 5 });
    expect(reunies).toHaveLength(5);
    expect(regrouper(l.slice(0, 8), 8).visibles).toHaveLength(8);
  });

  it('garde la couleur d’une catégorie quand un filtre en retire d’autres', () => {
    const memoire = new Map();
    const avant = couleurs([cat('a', 3), cat('b', 2), cat('c', 1), cat('', 1)], memoire);
    const apres = couleurs([cat('c', 1), cat('d', 1)], memoire);
    expect(apres('c')).toBe(avant('c'));
    expect(apres('d')).not.toBe(apres('c'));
    expect(avant('')).toBe(0);
  });

  it('dessine une part unique et protège le CSV des formules', () => {
    expect(arc(0, 1, 10, 5, 10)).not.toContain('NaN');
    expect(csv([['=1+1', 'a;b', 'dit "x"', -3]])).toBe('\ufeff\'=1+1;"a;b";"dit ""x""";-3\r\n');
  });

  it('réserve les tarifs à qui peut lire la facturation', () => {
    expect(criteres(null).tarif.permission).toBe('facturation.lire');
  });
});
