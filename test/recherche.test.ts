import { ECRANS, SECTIONS_FICHES } from '../public/js/fiches/ecrans.js';
import { AUTRES_ECRANS, chercherEcrans, ecransAccessibles, SYNONYMES } from '../public/js/recherche.js';

const section = (id: string, titre: string, groupe = '', description = '') => ({ id, titre, groupe, description });
const SECTIONS = [
  section('accueil', 'Accueil'), section('appel', 'Appel', 'Scolarité', 'Noter les présents, les absents et les retards de chaque séance.'),
  section('planning', 'Planning des salles', 'Scolarité'), section('tarifs', 'Tarifs', 'Administration', 'La grille tarifaire de l’année et le tarif de chaque élève.'),
  section('statistiques', 'Statistiques', 'Administration'), section('utilisateurs', 'Utilisateurs et rôles', 'Administration'), section('profil', 'Mon profil', 'Mon compte'),
  ...Object.keys(SECTIONS_FICHES).map((id) => section(id, id)),
];
const TOUTES = new Set(Object.keys(ECRANS));
const ecrans = ecransAccessibles(SECTIONS, TOUTES, () => true);
const chercher = (texte: string, dans = ecrans) => chercherEcrans(dans, texte).map((e: { adresse: string }) => e.adresse);

describe('Recherche d’un écran', () => {
  it('« infos de facturation » mène aux tarifs et à la grille', () => {
    expect(chercher('je recherche les infos de facturation').slice(0, 2)).toEqual(['tarifs', 'tarifs/grille']);
    expect(chercher('grille tarifaire')[0]).toBe('tarifs/grille');
    expect(chercher('GRILLES TARIFAIRES')[0]).toBe('tarifs/grille');
  });

  it.each([
    ['vacances', 'etablissement/socle.annee_scolaire'], ['emploi du temps', 'planning'], ['réinscrire', 'inscriptions/reinscriptions'],
    ['reste à payer', 'personnes/personnes.foyer'], ['justifier une absence', 'appel/absences'], ['partition', 'mediatheque/ressources.notice_media'],
  ])('« %s » trouve %s', (texte, adresse) => expect(chercher(texte)).toContain(adresse));

  it('ne propose que ce que le compte peut ouvrir', () => {
    const limites = ecransAccessibles(SECTIONS.filter((s) => s.id !== 'tarifs'), new Set(['personnes.eleve']), () => false);
    const adresses = limites.map((e: { adresse: string }) => e.adresse);
    expect(chercher('grille tarifaire', limites)).not.toContain('tarifs/grille');
    expect(adresses).not.toContain('appel/absences');
    expect(adresses.filter((a: string) => a.startsWith('personnes/'))).toEqual(['personnes/personnes.eleve']);
  });

  it('rien pour un mot inconnu ou une recherche vide', () => {
    expect(chercher('xylophage')).toEqual([]);
    expect(chercher(' ? ')).toEqual([]);
  });

  it('chaque onglet a ses synonymes, et aucun synonyme ne vise un écran disparu', () => {
    const adresses = [...Object.entries(SECTIONS_FICHES).flatMap(([s, liste]) => (liste as string[]).map((e) => `${s}/${e}`)), ...AUTRES_ECRANS.map(([a]: string[]) => a)];
    expect(adresses.filter((a) => !(a in SYNONYMES))).toEqual([]);
    expect(Object.keys(SYNONYMES).filter((a) => a.includes('/') && !adresses.includes(a))).toEqual([]);
  });
});
