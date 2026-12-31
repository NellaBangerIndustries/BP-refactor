import { prochainesDabord } from '../public/js/repli.js';

describe('prochainesDabord', () => {
  const date = (l: { d: string | null }) => (l.d ? new Date(l.d) : null);
  const trier = (jours: (string | null)[]) =>
    prochainesDabord(jours.map((d) => ({ d })), date, new Date('2027-01-10T12:00:00')).map((l: { d: string | null }) => l.d);

  it('met les prochaines en tête, puis les passées les plus récentes', () => {
    expect(trier(['2027-06-01', '2026-12-01', '2027-01-11', '2027-01-09'])).toEqual(['2027-01-11', '2027-06-01', '2027-01-09', '2026-12-01']);
  });

  it('laisse les fiches sans date à la fin', () => {
    expect(trier([null, '2026-12-01', '2027-02-01', null])).toEqual(['2027-02-01', '2026-12-01', null, null]);
  });
});
