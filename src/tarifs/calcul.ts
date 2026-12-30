/** Tarif d'un élève d'après la grille de l'année. Montants en centimes (pas d'arrondi flottant sur l'argent). */

export const FORMULES = ['initiation', 'parcours', 'atelier', 'inclusif', 'chamd'] as const;
export type Formule = (typeof FORMULES)[number];

/** Prix par tranche de quotient, de la plus basse à la plus haute. */
export const PRIX_PAR_TRANCHE = ['initiation', 'parcoursEnfant', 'parcoursAdulte', 'atelierEnfant', 'atelierAdulte', 'supplementEnfant', 'supplementAdulte', 'location'] as const;
export const PRIX_FIXES = ['inclusif', 'fraisPremiere', 'fraisChamd'] as const;
export const POURCENTAGES = ['reductionTrajet', 'majorationHors'] as const;

export type Grille = {
  /** Quotient maximum (inclus) de chaque tranche, sauf la dernière qui n'en a pas. */
  seuils: number[];
} & Record<(typeof PRIX_PAR_TRANCHE)[number], number[]> &
  Record<(typeof PRIX_FIXES)[number] | (typeof POURCENTAGES)[number], number>;

export interface Situation {
  formule: Formule | null;
  /** Une date de début par discipline supplémentaire ; null = depuis l'inscription. */
  supplements: (string | null)[];
  location: boolean;
  trajet: boolean;
  premiereInscription: boolean;
  mdphVueLe: string | null;
  naissance: string | null;
  /** Dates AAAA-MM-JJ. */
  inscription: string;
  rentree: string;
  /** null = pas de justificatif. */
  quotient: number | null;
  /** null = foyer ou commune inconnus. */
  horsTerritoire: boolean | null;
}
export interface Ligne { code: string; libelle: string; montant: number }
export interface Tarif {
  lignes: Ligne[];
  total: number;
  tranche: string;
  adulte: boolean | null;
  /** Trimestres dus, sur 3. */
  trimestres: number;
  /** Tant qu'il en reste, le total est provisoire. */
  manques: string[];
}

export const lettre = (tranche: number) => String.fromCharCode(65 + tranche);

/** Sans justificatif, la tranche la plus haute. */
export const trancheDe = (seuils: number[], quotient: number | null) => {
  const i = quotient === null ? -1 : seuils.findIndex((s) => quotient <= s);
  return i < 0 ? seuils.length : i;
};

/** 18 ans révolus à la rentrée, ou à l'inscription si elle est plus tardive. */
export function estAdulte(naissance: string, rentree: string, inscription: string) {
  const reference = inscription > rentree ? inscription : rentree;
  return `${Number(naissance.slice(0, 4)) + 18}${naissance.slice(4)}` <= reference;
}

/** Une arrivée en cours d'année paie le trimestre entamé et les suivants (2e : 1er janvier, 3e : 1er avril). */
export function trimestresDus(rentree: string, inscription: string) {
  const suivante = Number(rentree.slice(0, 4)) + 1;
  return inscription >= `${suivante}-04-01` ? 1 : inscription >= `${suivante}-01-01` ? 2 : 3;
}

export function calculer(g: Grille, s: Situation): Tarif {
  const t = trancheDe(g.seuils, s.quotient);
  const adulte = s.naissance ? estAdulte(s.naissance, s.rentree, s.inscription) : null;
  const trimestres = trimestresDus(s.rentree, s.inscription);
  const manques: string[] = [];
  const lignes: Ligne[] = [];
  const prorata = (prix: number, dus = trimestres) => Math.round((prix * dus) / 3);
  const ajouter = (code: string, libelle: string, montant: number) => {
    if (montant) lignes.push({ code, libelle, montant });
    return montant;
  };
  const resultat = () => ({ lignes, total: lignes.reduce((n, l) => n + l.montant, 0), tranche: lettre(t), adulte, trimestres, manques });
  if (!s.formule) {
    manques.push('Formule à choisir');
    return resultat();
  }

  const selonAge = s.formule === 'parcours' || s.formule === 'atelier' || s.supplements.length > 0;
  if (selonAge && adulte === null) manques.push('Date de naissance à renseigner');
  if (s.horsTerritoire === null) manques.push('Foyer payeur ou commune à renseigner');
  if (s.formule === 'inclusif' && !s.mdphVueLe) manques.push('Attestation MDPH à voir');

  const public_ = adulte ? 'Adulte' : 'Enfant';
  const nomPublic = adulte ? 'adulte' : 'enfant';
  let cours = 0;
  if (s.formule === 'initiation') cours += ajouter('initiation', 'Initiation artistique', prorata(g.initiation[t]));
  if (s.formule === 'parcours') cours += ajouter(`parcours${public_}`, `Parcours ${nomPublic}`, prorata(g[`parcours${public_}`][t]));
  if (s.formule === 'atelier') cours += ajouter(`atelier${public_}`, `Atelier ${nomPublic}`, prorata(g[`atelier${public_}`][t]));
  if (s.formule === 'inclusif') cours += ajouter('inclusif', 'Parcours inclusif', prorata(g.inclusif));
  for (const debut of s.supplements) {
    // Ajoutée après l'arrivée de l'élève : son propre prorata.
    const plusTard = debut !== null && debut > s.inscription;
    const dus = plusTard ? trimestresDus(s.rentree, debut) : trimestres;
    cours += ajouter(`supplement${public_}`, `Discipline supplémentaire ${nomPublic}${dus < trimestres ? `, depuis le ${debut!.split('-').reverse().join('/')}` : ''}`, prorata(g[`supplement${public_}`][t], dus));
  }
  if (s.location) ajouter('location', 'Location d’instrument', prorata(g.location[t]));

  // La majoration porte sur les cours seulement, la réduction aussi : ni location, ni frais administratifs.
  if (s.horsTerritoire && s.formule !== 'inclusif') {
    ajouter('majorationHors', `Hors communauté de communes (+${g.majorationHors} %)`, Math.round((cours * g.majorationHors) / 100));
  }
  if (s.trajet && s.horsTerritoire === false && s.formule !== 'chamd') {
    ajouter('reductionTrajet', `Taux d’effort, plus de 10 km (−${g.reductionTrajet} %)`, -Math.round((cours * g.reductionTrajet) / 100));
  }
  if (s.formule === 'chamd') ajouter('fraisChamd', 'Frais administratifs CHAMD', g.fraisChamd);
  else if (s.premiereInscription) ajouter('fraisPremiere', 'Frais administratifs, 1re inscription', g.fraisPremiere);
  return resultat();
}
