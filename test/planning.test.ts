import { amplitude, conflits, decaler, disposer, heureLisible } from '../public/js/planning/calculs.js';

const o = (id: string, debut: string, fin: string, plus: object = {}) => ({ id, salle_id: 's', jour: 3, debut, fin, du: null, au: null, ...plus });

describe('Planning des salles : calculs', () => {
  it('écrit les heures à la française', () => {
    expect(['16:30', '20:00', '09:05'].map(heureLisible)).toEqual(['16h30', '20h', '9h05']);
  });

  it('cadre la grille sur les occupations', () => {
    expect(amplitude([o('a', '13:30', '20:15')])).toEqual({ debut: 13, fin: 21 });
    expect(amplitude([o('a', '16:30', '17:00')])).toEqual({ debut: 16, fin: 20 });
    expect(amplitude([o('a', '22:30', '24:00')])).toEqual({ debut: 20, fin: 24 });
    expect(amplitude([])).toEqual({ debut: 8, fin: 20 });
  });

  it('met côte à côte ce qui se croise, et rend toute la largeur au reste', () => {
    const places = disposer([o('c', '16:00', '17:00'), o('a', '14:00', '16:00'), o('b', '15:00', '16:00'), o('d', '16:30', '18:00')]);
    const voir = Object.fromEntries(places.map((p: { o: { id: string }; voie: number; voies: number }) => [p.o.id, [p.voie, p.voies]]));
    expect(voir).toEqual({ a: [0, 2], b: [1, 2], c: [0, 2], d: [1, 2] });
  });

  it('ne signale que les vrais conflits de salle', () => {
    const a = o('a', '14:00', '16:00');
    expect([...conflits([a, o('b', '15:00', '17:00')])]).toEqual(['a', 'b']);
    expect(conflits([a, o('b', '16:00', '17:00')]).size).toBe(0);
    expect(conflits([a, o('b', '15:00', '17:00', { salle_id: 'x' })]).size).toBe(0);
    expect(conflits([o('a', '14:00', '16:00', { au: '2026-12-31' }), o('b', '14:00', '16:00', { du: '2027-01-04' })]).size).toBe(0);
  });

  it('change de semaine sans se perdre au changement d’heure', () => {
    expect(decaler('2027-03-22', 7)).toBe('2027-03-29');
    expect(decaler('2026-12-28', 7)).toBe('2027-01-04');
  });
});
