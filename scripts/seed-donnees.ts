/**
 * Données de référence du jeu de démonstration (scripts/seed.ts). Tout est fictif, sauf :
 *  - les communes : noms, codes INSEE et codes postaux réels, vérifiés auprès de l'API Géo
 *    (geo.api.gouv.fr) ; les zones tarifaires qui leur sont associées sont inventées ;
 *  - les compositeurs : personnages historiques du domaine public (dates de vie exactes).
 * Adresses électroniques en .test (domaine réservé, jamais distribué) : aucun envoi réel possible.
 */

export const NOMS = [
  'Martin', 'Bernard', 'Thomas', 'Petit', 'Robert', 'Richard', 'Durand', 'Dubois', 'Moreau', 'Laurent',
  'Simon', 'Michel', 'Lefebvre', 'Leroy', 'Roux', 'David', 'Bertrand', 'Morel', 'Fournier', 'Girard',
  'Bonnet', 'Dupont', 'Lambert', 'Fontaine', 'Rousseau', 'Vincent', 'Muller', 'Lefèvre', 'Faure', 'André',
  'Mercier', 'Blanc', 'Guérin', 'Boyer', 'Garnier', 'Chevalier', 'François', 'Legrand', 'Gauthier', 'Garcia',
  'Perrin', 'Robin', 'Clément', 'Morin', 'Nicolas', 'Henry', 'Roussel', 'Mathieu', 'Gautier', 'Masson',
  'Diallo', 'Nguyen', 'Benali', 'Traoré', 'Haddad', 'Da Silva', 'Kowalski', 'Ferreira', 'Mendy', 'Lemoine',
];

export const PRENOMS_F = [
  'Emma', 'Jade', 'Louise', 'Alice', 'Chloé', 'Lina', 'Léa', 'Rose', 'Anna', 'Mila',
  'Inès', 'Ambre', 'Julia', 'Mia', 'Léna', 'Manon', 'Juliette', 'Lou', 'Zoé', 'Camille',
  'Agathe', 'Sarah', 'Lucie', 'Nina', 'Romane', 'Margaux', 'Clara', 'Aya', 'Salomé', 'Iris',
];
export const PRENOMS_M = [
  'Gabriel', 'Léo', 'Raphaël', 'Louis', 'Arthur', 'Jules', 'Adam', 'Maël', 'Lucas', 'Hugo',
  'Noah', 'Liam', 'Gabin', 'Sacha', 'Paul', 'Nathan', 'Aaron', 'Mohamed', 'Ethan', 'Tom',
  'Éden', 'Victor', 'Martin', 'Nolan', 'Théo', 'Axel', 'Timéo', 'Malo', 'Samuel', 'Yanis',
];
export const PRENOMS_ADULTES_F = ['Claire', 'Sophie', 'Isabelle', 'Nathalie', 'Céline', 'Aurélie', 'Émilie', 'Julie', 'Hélène', 'Sandrine', 'Karima', 'Fatou', 'Marion', 'Anne', 'Laure'];
export const PRENOMS_ADULTES_M = ['Nicolas', 'Julien', 'Sébastien', 'Thomas', 'Olivier', 'Christophe', 'Mathieu', 'Stéphane', 'Karim', 'David', 'Laurent', 'Frédéric', 'Antoine', 'Moussa', 'Vincent'];

export const RUES = [
  'rue de Paris', 'avenue de la République', 'rue Victor-Hugo', 'boulevard Chanzy', 'rue des Lilas',
  'rue de la Paix', 'allée des Tilleuls', 'rue du Moulin', 'avenue Jean-Jaurès', 'rue Pasteur',
  'rue des Écoles', 'place de la Mairie', 'rue de l’Église', 'impasse des Rosiers', 'rue Voltaire',
  'chemin des Vignes', 'rue du Marché', 'avenue Gambetta', 'rue Danton', 'rue des Jardins',
];

/** Zone tarifaire (fictive) : la commune de l'établissement, les communes voisines, l'extérieur. */
export type CodeZone = 'COMMUNE' | 'VOISINES' | 'EXTERIEUR';
export const ZONES: { code: CodeZone; libelle: string }[] = [
  { code: 'COMMUNE', libelle: 'Habitants de la commune' },
  { code: 'VOISINES', libelle: 'Communes voisines' },
  { code: 'EXTERIEUR', libelle: 'Extérieur' },
];

/** Codes vérifiés auprès de l'API Géo ; `poids` = part des familles qui y habitent. */
export const COMMUNES: { nom: string; insee: string; cp: string; zone: CodeZone; poids: number }[] = [
  { nom: 'Montreuil', insee: '93048', cp: '93100', zone: 'COMMUNE', poids: 12 },
  { nom: 'Bagnolet', insee: '93006', cp: '93170', zone: 'VOISINES', poids: 2 },
  { nom: 'Romainville', insee: '93063', cp: '93230', zone: 'VOISINES', poids: 2 },
  { nom: 'Rosny-sous-Bois', insee: '93064', cp: '93110', zone: 'VOISINES', poids: 1 },
  { nom: 'Vincennes', insee: '94080', cp: '94300', zone: 'VOISINES', poids: 2 },
  { nom: 'Fontenay-sous-Bois', insee: '94033', cp: '94120', zone: 'VOISINES', poids: 1 },
  { nom: 'Saint-Mandé', insee: '94067', cp: '94160', zone: 'VOISINES', poids: 1 },
  { nom: 'Paris', insee: '75056', cp: '75020', zone: 'EXTERIEUR', poids: 2 },
];

export const ETABLISSEMENTS_SCOLAIRES = [
  'École élémentaire des Tilleuls', 'École élémentaire du Parc', 'Collège des Platanes',
  'Collège Jean-Moulin', 'Lycée des Arts', 'École élémentaire de la Fontaine',
];
export const BANQUES = ['Banque Populaire', 'BNP Paribas', 'Caisse d’Épargne', 'Crédit Agricole', 'Crédit Mutuel', 'La Banque Postale', 'Société Générale', 'LCL'];
export const MOTIFS_ABSENCE = [
  { code: 'maladie', libelle: 'Maladie' },
  { code: 'familial', libelle: 'Raison familiale' },
  { code: 'scolaire', libelle: 'Sortie ou examen scolaire' },
  { code: 'transport', libelle: 'Problème de transport' },
];
export const CATEGORIES_MATERIEL = [
  { code: 'cordes', libelle: 'Cordes' },
  { code: 'vents', libelle: 'Vents' },
  { code: 'claviers', libelle: 'Claviers' },
  { code: 'percussions', libelle: 'Percussions' },
  { code: 'sono', libelle: 'Sonorisation' },
];

export type TypeCours = 'individuel' | 'collectif' | 'ensemble';
export interface Discipline {
  code: string;
  libelle: string;
  departement: string;
  type: TypeCours;
  /** Part des élèves instrumentistes qui choisissent cet instrument. */
  poids?: number;
  /** Instrument que le conservatoire prête ou loue en début de cursus (catégorie de matériel). */
  parc?: string;
  /** Nombre de professeurs. */
  professeurs?: number;
}

export const DEPARTEMENTS = [
  { code: 'CORDES', libelle: 'Cordes' },
  { code: 'VENTS', libelle: 'Vents' },
  { code: 'CLAVIERS', libelle: 'Claviers' },
  { code: 'PERCUS', libelle: 'Percussions' },
  { code: 'FM', libelle: 'Formation musicale' },
  { code: 'COLLECTIF', libelle: 'Pratiques collectives' },
  { code: 'DANSE', libelle: 'Danse' },
];

export const DISCIPLINES: Discipline[] = [
  { code: 'VLN', libelle: 'Violon', departement: 'CORDES', type: 'individuel', poids: 6, parc: 'cordes', professeurs: 2 },
  { code: 'ALT', libelle: 'Alto', departement: 'CORDES', type: 'individuel', poids: 1, parc: 'cordes' },
  { code: 'VLC', libelle: 'Violoncelle', departement: 'CORDES', type: 'individuel', poids: 3, parc: 'cordes' },
  { code: 'GUI', libelle: 'Guitare', departement: 'CORDES', type: 'individuel', poids: 4 },
  { code: 'FLT', libelle: 'Flûte traversière', departement: 'VENTS', type: 'individuel', poids: 3, parc: 'vents' },
  { code: 'CLA', libelle: 'Clarinette', departement: 'VENTS', type: 'individuel', poids: 2, parc: 'vents' },
  { code: 'SAX', libelle: 'Saxophone', departement: 'VENTS', type: 'individuel', poids: 2, parc: 'vents' },
  { code: 'TPT', libelle: 'Trompette', departement: 'VENTS', type: 'individuel', poids: 2, parc: 'vents' },
  { code: 'PNO', libelle: 'Piano', departement: 'CLAVIERS', type: 'individuel', poids: 7, professeurs: 2 },
  { code: 'BAT', libelle: 'Batterie', departement: 'PERCUS', type: 'individuel', poids: 2 },
  { code: 'FM', libelle: 'Formation musicale', departement: 'FM', type: 'collectif', professeurs: 2 },
  { code: 'EVE', libelle: 'Éveil musical', departement: 'FM', type: 'collectif' },
  { code: 'ORC', libelle: 'Orchestre', departement: 'COLLECTIF', type: 'ensemble' },
  { code: 'CHO', libelle: 'Chorale', departement: 'COLLECTIF', type: 'ensemble' },
  { code: 'DCL', libelle: 'Danse classique', departement: 'DANSE', type: 'collectif' },
];

/** Cycles d'enseignement artistique : durée du cours individuel, mode de passage. */
export const CYCLES = [
  { code: '1C1', libelle: 'Premier cycle, 1re année', duree: 30, passage: 'evaluation' },
  { code: '1C2', libelle: 'Premier cycle, 2e année', duree: 30, passage: 'evaluation' },
  { code: '1C3', libelle: 'Premier cycle, 3e année', duree: 30, passage: 'evaluation' },
  { code: '1C4', libelle: 'Premier cycle, 4e année', duree: 30, passage: 'examen' },
  { code: '2C1', libelle: 'Deuxième cycle, 1re année', duree: 45, passage: 'evaluation' },
  { code: '2C2', libelle: 'Deuxième cycle, 2e année', duree: 45, passage: 'evaluation' },
  { code: '2C3', libelle: 'Deuxième cycle, 3e année', duree: 45, passage: 'examen' },
  { code: '3C1', libelle: 'Troisième cycle, 1re année', duree: 60, passage: 'evaluation' },
  { code: '3C2', libelle: 'Troisième cycle, 2e année', duree: 60, passage: 'examen' },
] as const;

/** Compositeurs du domaine public et œuvres réelles ; éditions et cotes inventées. */
export const COMPOSITEURS = [
  { nom: 'Bach', prenom: 'Johann Sebastian', dates: '1685-1750', oeuvres: [['Suites pour violoncelle seul', 'VLC'], ['Inventions à deux voix', 'PNO']] },
  { nom: 'Mozart', prenom: 'Wolfgang Amadeus', dates: '1756-1791', oeuvres: [['Sonate pour piano K. 545', 'PNO'], ['Concerto pour clarinette K. 622', 'CLA']] },
  { nom: 'Vivaldi', prenom: 'Antonio', dates: '1678-1741', oeuvres: [['Les Quatre Saisons', 'VLN']] },
  { nom: 'Debussy', prenom: 'Claude', dates: '1862-1918', oeuvres: [['Children’s Corner', 'PNO'], ['Syrinx', 'FLT']] },
  { nom: 'Satie', prenom: 'Erik', dates: '1866-1925', oeuvres: [['Gymnopédies', 'PNO']] },
  { nom: 'Fauré', prenom: 'Gabriel', dates: '1845-1924', oeuvres: [['Sicilienne', 'VLC']] },
  { nom: 'Saint-Saëns', prenom: 'Camille', dates: '1835-1921', oeuvres: [['Le Carnaval des animaux', 'ORC']] },
  { nom: 'Schumann', prenom: 'Robert', dates: '1810-1856', oeuvres: [['Album pour la jeunesse', 'PNO']] },
  { nom: 'Telemann', prenom: 'Georg Philipp', dates: '1681-1767', oeuvres: [['Fantaisies pour flûte seule', 'FLT']] },
  { nom: 'Haydn', prenom: 'Joseph', dates: '1732-1809', oeuvres: [['Concerto pour trompette', 'TPT']] },
  { nom: 'Sor', prenom: 'Fernando', dates: '1778-1839', oeuvres: [['Études pour guitare', 'GUI']] },
];

/** Méthodes et ouvrages : titres génériques, éditeur fictif. */
export const OUVRAGES: { titre: string; type: 'methode' | 'livre' | 'enregistrement' | 'partition'; niveau?: string; formation?: string }[] = [
  { titre: 'Méthode de violon, volume 1', type: 'methode', niveau: '1C1', formation: 'Violon' },
  { titre: 'Méthode de piano pour débutants', type: 'methode', niveau: '1C1', formation: 'Piano' },
  { titre: 'Formation musicale, 1er cycle', type: 'methode', niveau: '1C2', formation: 'Formation musicale' },
  { titre: 'Petite histoire de la musique', type: 'livre' },
  { titre: 'Découvrir l’orchestre', type: 'livre' },
  { titre: 'Les grands concertos pour violon', type: 'enregistrement' },
  { titre: 'Chants traditionnels pour chœur d’enfants', type: 'partition', formation: 'Chœur à deux voix' },
];

export const MORCEAUX_REPERTOIRE = [
  ['Menuet en sol', 'Petzold'], ['Ode à la joie', 'Beethoven'], ['Gymnopédie n° 1', 'Satie'],
  ['Sicilienne', 'Fauré'], ['Le Cygne', 'Saint-Saëns'], ['Gavotte', 'Gossec'],
  ['Prélude en do', 'Bach'], ['Romance', 'Anonyme'], ['Petite valse', 'Schumann'],
];
