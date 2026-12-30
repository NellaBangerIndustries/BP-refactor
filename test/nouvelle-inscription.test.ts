import { chevauchements, estMajeur } from '../public/js/nouvelle-inscription.js';

describe('Nouvelle inscription : aides du formulaire', () => {
  it('majeur le jour de ses 18 ans, pas la veille', () => {
    expect(estMajeur('2008-09-02', '2026-09-01')).toBe(false);
    expect(estMajeur('2008-09-01', '2026-09-01')).toBe(true);
  });

  it('signale les cours qui se chevauchent, pas ceux qui se suivent', () => {
    const c = (nom: string, jour: number | null, debut: string | null, fin: string | null) => ({ nom, jour, debut, fin });
    const noms = (l: { nom: string }[][]) => l.map((p) => p.map((x) => x.nom));
    const [a, b, d, e, f] = [c('A', 1, '17:00', '18:00'), c('B', 1, '17:30', '18:30'), c('D', 1, '18:30', '19:00'), c('E', 2, '17:00', '18:00'), c('F', null, null, null)];
    expect(noms(chevauchements([a, b, d, e, f, f]))).toEqual([['A', 'B']]);
  });
});
