import type { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException } from '@nestjs/common';
import { CalendrierScolaireService } from './calendrier-scolaire.service.js';
import { anneeScolaire, jourAParis } from './dates.js';
import { calculerJoursFeriesFrance, joursFeriesEntre } from './jours-feries.js';
import { proposer } from './propositions.js';

const paques = (annee: number) => {
  const lundi = calculerJoursFeriesFrance(annee).find((j) => j.nom === 'Lundi de Pâques')!.date;
  const d = new Date(`${lundi}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

describe('Jours fériés', () => {
  it('trouve le dimanche de Pâques, y compris aux dates extrêmes (22 mars, 25 avril)', () => {
    expect(paques(2024)).toBe('2024-03-31');
    expect(paques(2025)).toBe('2025-04-20');
    expect(paques(2026)).toBe('2026-04-05');
    expect(paques(2027)).toBe('2027-03-28');
    expect(paques(2008)).toBe('2008-03-23');
    expect(paques(2038)).toBe('2038-04-25');
    expect(paques(2285)).toBe('2285-03-22');
  });

  it('donne les 11 jours fériés nationaux, triés, et 13 en Alsace-Moselle', () => {
    const f = calculerJoursFeriesFrance(2026);
    expect(f.map((j) => `${j.date} ${j.nom}`)).toEqual([
      '2026-01-01 Jour de l’an', '2026-04-06 Lundi de Pâques', '2026-05-01 Fête du Travail', '2026-05-08 Victoire 1945',
      '2026-05-14 Ascension', '2026-05-25 Lundi de Pentecôte', '2026-07-14 Fête nationale', '2026-08-15 Assomption',
      '2026-11-01 Toussaint', '2026-11-11 Armistice 1918', '2026-12-25 Noël',
    ]);
    const am = calculerJoursFeriesFrance(2026, true);
    expect(am).toHaveLength(13);
    expect(am).toContainEqual({ date: '2026-04-03', nom: 'Vendredi saint' });
    expect(am).toContainEqual({ date: '2026-12-26', nom: 'Saint-Étienne' });
  });

  it('couvre une année scolaire à cheval sur deux années civiles', () => {
    const f = joursFeriesEntre('2026-09-01', '2027-07-03');
    expect(f[0]).toEqual({ date: '2026-11-01', nom: 'Toussaint' });
    expect(f.at(-1)).toEqual({ date: '2027-05-17', nom: 'Lundi de Pentecôte' });
    expect(f).toHaveLength(9);
  });
});

describe('Dates', () => {
  it('convertit les instants UTC de l’API en jours à Paris (heure d’été comme d’hiver)', () => {
    expect(jourAParis('2026-10-16T22:00:00+00:00')).toBe('2026-10-17');
    expect(jourAParis('2026-12-18T23:00:00+00:00')).toBe('2026-12-19');
  });
  it('nomme l’année scolaire d’après son début', () => {
    expect(anneeScolaire('2026-09-01')).toBe('2026-2027');
    expect(anneeScolaire('2027-01-04')).toBe('2026-2027');
  });
});

/** Extrait réel de l'API (académie de Paris, 2026-2027), plus l'été précédent. */
const PARIS_2026 = [
  { description: "Vacances d'Été", population: 'Élèves', start_date: '2026-07-03T22:00:00+00:00', end_date: '2026-08-31T22:00:00+00:00' },
  { description: 'Vacances de la Toussaint', population: '-', start_date: '2026-10-16T22:00:00+00:00', end_date: '2026-11-01T23:00:00+00:00' },
  { description: 'Vacances de Noël', population: '-', start_date: '2026-12-18T23:00:00+00:00', end_date: '2027-01-03T23:00:00+00:00' },
  { description: "Vacances d'Hiver", population: '-', start_date: '2027-02-05T23:00:00+00:00', end_date: '2027-02-21T23:00:00+00:00' },
  { description: 'Vacances de Printemps', population: '-', start_date: '2027-04-02T22:00:00+00:00', end_date: '2027-04-18T22:00:00+00:00' },
  { description: "Pont de l'Ascension", population: '-', start_date: '2027-05-06T22:00:00+00:00', end_date: '2027-05-06T22:00:00+00:00' },
  { description: "Vacances d'Été", population: 'Enseignants', start_date: '2027-07-02T22:00:00+00:00', end_date: '2027-08-31T22:00:00+00:00' },
  { description: "Vacances d'Été", population: 'Élèves', start_date: '2027-07-02T22:00:00+00:00', end_date: '2027-09-01T22:00:00+00:00' },
];
const reponse = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status });

describe('CalendrierScolaireService', () => {
  const fetchSimule = vi.fn<typeof fetch>();
  let service: CalendrierScolaireService;

  beforeEach(() => {
    fetchSimule.mockReset();
    vi.stubGlobal('fetch', fetchSimule);
    service = new CalendrierScolaireService({ get: () => 'https://cal.test' } as unknown as ConfigService);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('donne les vacances des élèves, du premier au dernier jour sans cours', async () => {
    fetchSimule.mockResolvedValueOnce(reponse({ results: PARIS_2026 }));
    const v = await service.vacances('Paris', '2026-09-01', '2027-07-03');
    expect(v.map((x) => `${x.debut}→${x.fin} ${x.libelle}${x.pont ? ' (pont)' : ''}`)).toEqual([
      "2026-07-04→2026-08-31 Vacances d'Été",
      '2026-10-17→2026-11-01 Vacances de la Toussaint',
      '2026-12-19→2027-01-03 Vacances de Noël',
      "2027-02-06→2027-02-21 Vacances d'Hiver",
      '2027-04-03→2027-04-18 Vacances de Printemps',
      "2027-05-07→2027-05-07 Pont de l'Ascension (pont)",
      "2027-07-03→2027-09-01 Vacances d'Été",
    ]);
    const url = decodeURIComponent(fetchSimule.mock.calls[0][0] as string);
    expect(url).toContain('location = "Paris"');
    expect(url).toContain("end_date >= date'2026-09-01'");
  });

  it('garde la liste des académies en cache, et signale une API indisponible', async () => {
    fetchSimule.mockResolvedValueOnce(reponse({ facets: [{ name: 'location', facets: [{ name: 'Lyon' }, { name: 'Créteil' }, { name: 'Amiens' }] }] }));
    expect(await service.academies()).toEqual(['Amiens', 'Créteil', 'Lyon']);
    await service.academies();
    expect(fetchSimule).toHaveBeenCalledTimes(1);

    fetchSimule.mockResolvedValueOnce(reponse({}, 503));
    await expect(service.vacances('Lyon', '2026-09-01', '2027-07-03')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  /** Grandes vacances des zones A, B et C (extrait réel), pour les élèves et les enseignants. */
  const ete = (annee: string, debut: string, fin: string, finEnseignants: string, description = "Vacances d'Été") =>
    ['Zone A', 'Zone B', 'Zone C'].flatMap((zones) => [
      { description, annee_scolaire: annee, zones, population: 'Élèves', start_date: debut, end_date: fin },
      { description, annee_scolaire: annee, zones, population: 'Enseignants', start_date: debut, end_date: finEnseignants },
    ]);

  it('donne les dates nationales : rentrée des élèves et veille des grandes vacances', async () => {
    fetchSimule.mockResolvedValueOnce(reponse({ results: [
      ...ete('2025-2026', '2026-07-03T22:00:00+00:00', '2026-08-31T22:00:00+00:00', '2026-08-30T22:00:00+00:00'),
      ...ete('2026-2027', '2027-07-02T22:00:00+00:00', '2027-09-01T22:00:00+00:00', '2027-08-31T22:00:00+00:00'),
    ] }));
    expect(await service.datesNationales('2026-2027')).toEqual({ debut: '2026-09-01', fin: '2027-07-02' });
    const url = decodeURIComponent(fetchSimule.mock.calls[0][0] as string);
    expect(url).toContain('annee_scolaire in ("2025-2026", "2026-2027")');
    expect(url).toContain('zones in ("Zone A", "Zone B", "Zone C")');
  });

  it('laisse vide ce qui n’est pas publié, ou ce sur quoi les zones divergent', async () => {
    // Seul le début des grandes vacances 2028 est connu : pas de rentrée 2028.
    fetchSimule.mockResolvedValueOnce(reponse({ results: [
      ...ete('2027-2028', '2028-07-03T22:00:00+00:00', '2028-07-03T22:00:00+00:00', '2028-07-03T22:00:00+00:00', "Début des Vacances d'Été"),
    ] }));
    expect(await service.datesNationales('2028-2029')).toEqual({ debut: null, fin: null });

    const divergent = ete('2025-2026', '2026-07-03T22:00:00+00:00', '2026-08-31T22:00:00+00:00', '2026-08-30T22:00:00+00:00');
    divergent[0] = { ...divergent[0], end_date: '2026-09-02T22:00:00+00:00' };
    fetchSimule.mockResolvedValueOnce(reponse({ results: [
      ...divergent,
      ...ete('2026-2027', '2027-07-02T22:00:00+00:00', '2027-09-01T22:00:00+00:00', '2027-08-31T22:00:00+00:00'),
    ] }));
    expect(await service.datesNationales('2026-2027')).toEqual({ debut: null, fin: '2027-07-02' });
  });
});

describe('Propositions pour une année scolaire', () => {
  it('découpe l’année entre les vacances et ferme les fériés hors vacances et le pont', async () => {
    const fetchSimule = vi.fn<typeof fetch>().mockResolvedValueOnce(reponse({ results: PARIS_2026 }));
    vi.stubGlobal('fetch', fetchSimule);
    const service = new CalendrierScolaireService({ get: () => 'https://cal.test' } as unknown as ConfigService);
    const annee = { debut: '2026-09-01', fin: '2027-07-03' };
    const vacances = await service.vacances('Paris', annee.debut, annee.fin);
    vi.unstubAllGlobals();

    const { periodes, feries, ponts } = proposer(annee, vacances, joursFeriesEntre(annee.debut, annee.fin));
    expect(periodes).toEqual([
      { libelle: 'Période 1 (jusqu’aux vacances de la Toussaint)', debut: '2026-09-01', fin: '2026-10-16' },
      { libelle: 'Période 2 (jusqu’aux vacances de Noël)', debut: '2026-11-02', fin: '2026-12-18' },
      { libelle: 'Période 3 (jusqu’aux vacances d\'Hiver)', debut: '2027-01-04', fin: '2027-02-05' },
      { libelle: 'Période 4 (jusqu’aux vacances de Printemps)', debut: '2027-02-22', fin: '2027-04-02' },
      { libelle: 'Période 5 (jusqu’aux vacances d\'Été)', debut: '2027-04-19', fin: '2027-07-02' },
    ]);
    // Tous les fériés de l'année, y compris ceux qui tombent pendant les vacances.
    expect(feries).toEqual([
      { date: '2026-11-01', libelle: 'Toussaint' },
      { date: '2026-11-11', libelle: 'Armistice 1918' },
      { date: '2026-12-25', libelle: 'Noël' },
      { date: '2027-01-01', libelle: 'Jour de l’an' },
      { date: '2027-03-29', libelle: 'Lundi de Pâques' },
      { date: '2027-05-01', libelle: 'Fête du Travail' },
      { date: '2027-05-06', libelle: 'Ascension' },
      { date: '2027-05-08', libelle: 'Victoire 1945' },
      { date: '2027-05-17', libelle: 'Lundi de Pentecôte' },
    ]);
    expect(ponts).toEqual([{ date: '2027-05-07', libelle: "Pont de l'Ascension" }]);
  });

  it('nomme la dernière période d’après les vacances qui suivent la fin de l’année', () => {
    const { periodes } = proposer(
      { debut: '2027-04-19', fin: '2027-07-02' },
      [
        { libelle: 'Vacances de Printemps', debut: '2027-04-03', fin: '2027-04-18', pont: false },
        { libelle: "Vacances d'Été", debut: '2027-07-03', fin: '2027-09-01', pont: false },
      ],
      [],
    );
    expect(periodes).toEqual([{ libelle: 'Période 1 (jusqu’aux vacances d\'Été)', debut: '2027-04-19', fin: '2027-07-02' }]);
  });

  it('commence après des vacances qui débordent sur le début de l’année', () => {
    const { periodes } = proposer(
      { debut: '2026-09-01', fin: '2026-12-31' },
      [{ libelle: "Vacances d'Été", debut: '2026-07-04', fin: '2026-09-06', pont: false }],
      [],
    );
    expect(periodes).toEqual([{ libelle: 'Période 1 (après les vacances d\'Été)', debut: '2026-09-07', fin: '2026-12-31' }]);
  });
});
