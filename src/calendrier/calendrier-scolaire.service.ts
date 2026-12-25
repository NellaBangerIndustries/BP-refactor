import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { ClientJson } from '../commun/client-json.js';
import { ajouterJours, jourAParis } from './dates.js';

/** Une période de vacances, du premier au dernier jour sans cours (inclus), à Paris. */
export interface Vacances {
  libelle: string;
  debut: string;
  fin: string;
  /** Pont (de l'Ascension) : quelques jours, pas de vraies vacances. */
  pont: boolean;
}

const EnregistrementSchema = z.object({
  description: z.string(),
  population: z.string().nullable().optional(),
  start_date: z.string(),
  end_date: z.string(),
});
const RecordsSchema = z.object({ results: z.array(EnregistrementSchema) });
const ResultatsNationauxSchema = z.object({
  results: z.array(EnregistrementSchema.extend({ annee_scolaire: z.string() })),
});
const FacettesSchema = z.object({
  facets: z.array(z.object({ name: z.string(), facets: z.array(z.object({ name: z.string() })) })),
});

/**
 * Calendrier scolaire officiel : jeu de données « fr-en-calendrier-scolaire » du ministère
 * de l'Éducation nationale (data.education.gouv.fr, API Opendatasoft v2.1, sans clé).
 * Chaque ligne = des vacances pour une académie. Les dates y sont des instants UTC qui
 * valent minuit à Paris : start_date = premier jour sans cours, end_date = jour de reprise
 * (égal à start_date pour un pont d'un seul jour). Réponses gardées 24 h en mémoire.
 */
@Injectable()
export class CalendrierScolaireService {
  private readonly logger = new Logger(CalendrierScolaireService.name);
  private readonly client: ClientJson;

  constructor(config: ConfigService) {
    this.client = new ClientJson({
      base:
        config.get<string>('CALENDRIER_SCOLAIRE_URL') ||
        'https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-calendrier-scolaire',
      nom: 'Le calendrier scolaire officiel',
      delaiMs: 8_000,
      tailleCache: 200,
    });
  }

  /** Académies présentes dans le calendrier des dernières années, par ordre alphabétique. */
  async academies(): Promise<string[]> {
    const depuis = `${new Date().getUTCFullYear() - 2}-01-01`;
    const brut = await this.client.lire(`/facets?facet=location&where=${encodeURIComponent(`end_date >= date'${depuis}'`)}`);
    const noms = FacettesSchema.parse(brut).facets.find((f) => f.name === 'location')?.facets.map((f) => f.name) ?? [];
    return noms.sort((a, b) => a.localeCompare(b, 'fr'));
  }

  /** Vacances des élèves de cette académie qui touchent la période [debut, fin]. */
  async vacances(academie: string, debut: string, fin: string): Promise<Vacances[]> {
    // academie vient de la liste officielle (vérifiée par l'appelant) ; les guillemets sont tout de même doublés.
    const ou = `location = "${academie.replaceAll('"', '""')}" and end_date >= date'${debut}' and start_date <= date'${ajouterJours(fin, 1)}'`;
    const brut = await this.client.lire(`/records?where=${encodeURIComponent(ou)}&order_by=start_date&limit=100`);
    const vues = new Set<string>();
    const resultat: Vacances[] = [];
    for (const e of RecordsSchema.parse(brut).results) {
      // Les dates des enseignants (pré-rentrée) ne concernent pas les cours.
      if (e.population?.startsWith('Enseignants')) continue;
      const premier = jourAParis(e.start_date);
      const reprise = jourAParis(e.end_date);
      const dernier = reprise > premier ? ajouterJours(reprise, -1) : premier;
      const precision = e.population && !['-', 'Élèves'].includes(e.population) ? ` (${e.population})` : '';
      const libelle = e.description + precision;
      const cle = `${libelle}|${premier}|${dernier}`;
      if (vues.has(cle)) continue;
      vues.add(cle);
      resultat.push({ libelle, debut: premier, fin: dernier, pont: /^pont\b/i.test(e.description) });
    }
    return resultat.sort((a, b) => a.debut.localeCompare(b.debut));
  }

  /**
   * Dates nationales d'une année scolaire (« 2026-2027 ») : métropole, zones A, B et C, qui ont
   * la même rentrée et les mêmes grandes vacances (la Corse et l'outre-mer ont les leurs).
   *  - debut = jour de la rentrée des élèves (fin des grandes vacances de l'année précédente) ;
   *  - fin = dernier jour avant les grandes vacances.
   * null si la date n'est pas (encore) publiée, ou si les trois zones ne sont pas d'accord.
   */
  async datesNationales(anneeScolaire: string): Promise<{ debut: string | null; fin: string | null }> {
    const [a] = anneeScolaire.split('-').map(Number);
    const precedente = `${a - 1}-${a}`;
    const ou = `annee_scolaire in ("${precedente}", "${anneeScolaire}") and zones in ("Zone A", "Zone B", "Zone C")`;
    const champs = 'description,annee_scolaire,zones,population,start_date,end_date';
    const brut = await this.client.lire(
      `/records?select=${champs}&group_by=${champs}&where=${encodeURIComponent(ou)}&limit=200`,
    );
    const ete = ResultatsNationauxSchema.parse(brut).results.filter(
      (e) => /vacances d.été$/i.test(e.description.normalize('NFC')) && !e.population?.startsWith('Enseignants'),
    );
    const unique = (valeurs: string[]) => {
      const distinctes = [...new Set(valeurs)];
      if (distinctes.length > 1) this.logger.warn(`Calendrier national : dates différentes selon les zones (${distinctes.join(', ')})`);
      return distinctes.length === 1 ? distinctes[0] : null;
    };
    // « Début des vacances d'été » a la même date de début et de fin : la rentrée n'y est pas encore.
    const rentrees = ete.filter((e) => e.annee_scolaire === precedente && e.end_date !== e.start_date).map((e) => jourAParis(e.end_date));
    const departs = ete.filter((e) => e.annee_scolaire === anneeScolaire).map((e) => ajouterJours(jourAParis(e.start_date), -1));
    return { debut: unique(rentrees), fin: unique(departs) };
  }
}
