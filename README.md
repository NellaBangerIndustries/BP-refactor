# Scolarité — version refactorisée

Gestion d'écoles et de conservatoires : NestJS 12, PostgreSQL (RLS), pages web sans compilation.
Copie de travail indépendante de l'application du dossier parent : sa propre base (`scolarite_refactor`), son propre port (3100).

## Démarrer

```bash
pnpm install
pnpm db:migrate
pnpm build && pnpm start:prod     # http://localhost:3100
```

Compte de démonstration : admin@demo.test, mot de passe dans `.env` (`DEMO_MOT_DE_PASSE`).

## Vérifier

```bash
pnpm lint && pnpm test            # style et tests unitaires
pnpm db:test && pnpm test:e2e     # règles SQL, puis API complète sur la base de test
```

## Organisation

| Dossier | Contenu |
|---|---|
| `src/auth` | connexion, sessions, droits, jetons à usage unique, règles de mot de passe |
| `src/profil`, `src/utilisateurs` | son propre compte ; comptes de l'établissement et invitations |
| `src/mail` | tous les e-mails (`courriels.service.ts`) |
| `src/commun` | schémas et client HTTP partagés |
| `pages` | pages HTML, servies par `src/pages.ts` avec les réglages d'affichage |
| `public/js` | `application.js` (menu, adresses), `ecrans/`, `fiches/`, `pages/` (accès) |
| `public/styles` | `moderne.css`, `classique.css`, et `commun.css` pour les deux |

**Deux interfaces, un seul code** : les écrans sont les mêmes, seuls la feuille de styles, le menu et l'accueil changent. Le choix (Paramètres) est un cookie du navigateur ; toute fonction ajoutée existe donc dans les deux.

## E-mails

Mot de passe oublié (lien d'une heure), invitation (3 jours), changement d'adresse (24 heures). Liens à usage unique, seule leur empreinte est en base. Sans `SMTP_URL`, chaque message est un fichier `.eml` dans `var/mail`. En production, `SMTP_URL` et `APP_URL` (https) sont obligatoires : l'application refuse de démarrer sans eux. Le super administrateur ne se réinitialise qu'en ligne de commande.

## RGPD : à faire avant la mise en ligne

- Compléter les passages entre crochets de `pages/confidentialite.html` et les faire valider par le DPO.
- Fixer les durées de conservation. `pnpm rgpd:purger` compte puis, avec `--appliquer`, efface l'ancien journal d'audit et les sessions expirées. Rien n'est planifié automatiquement.
- Décider de l'effacement et de l'anonymisation des anciens dossiers : non développé.

## Base de données (PostgreSQL 16+)

La structure de la base est écrite en SQL dans `db/migrations/` (source de vérité) et testée par `db/tests/`.

| Rôle | Sert à |
|---|---|
| `scolarite_owner` | propriétaire des tables, lance les migrations (`DATABASE_ADMIN_URL`) |
| `api` | connexion de l'API, hérite de `scolarite_app`, soumis à la RLS (`DATABASE_URL`) |

```bash
# 1. Une fois par serveur, en superutilisateur : rôles et base vide
psql -U postgres -v owner_password='...' -v api_password='...' -f db/setup-roles.sql
# 2. Recopier .env.example en .env avec ces mots de passe, puis créer les tables
pnpm db:migrate
# 3. Tests : recrée scolarite_refactor_test, y applique les migrations, lance db/tests puis les tests e2e
pnpm db:test && pnpm test:e2e
```

- Données de démonstration : `pnpm db:seed` crée un établissement complet et cohérent (foyers, élèves, enseignants, planning de l'année, absences, évaluations, examens, factures émises et règlements, matériel, médiathèque, ENT). Options : `--nom`, `--familles` (40), `--graine` (même graine = mêmes données), `--mot-de-passe` (sinon généré et affiché), `--test` (base `_test`). Une seule transaction, rien d'existant n'est modifié, refus si le nom est déjà pris. Pour retirer ces données : recréer la base (les factures émises ne se suppriment pas, par principe).
- `pnpm db:seed:complement [--nom …] [--test]` complète un établissement existant (lu dans la base) : répare les élèves inscrits à deux cours en même temps, ouvre des cours à la prochaine période (musique de chambre, atelier jazz, culture musicale, harpe) sans conflit de salle, de professeur ni d'élève, ajoute matériel, prêts, entretiens, notices, exemplaires et emprunts. Refus s'il a déjà été appliqué ; `--reparer-seulement` ne fait que la réparation (rejouable). `pnpm db:seed` l'inclut.
- Nouvelle évolution : un nouveau fichier `db/migrations/0003_description.sql` (avec `begin; … commit;`). Ne jamais modifier une migration déjà appliquée : `db:migrate` le refuse.
- Les tables Drizzle (`pgSchema('socle').table(...)`) sont déclarées à la main dans le module métier qui les utilise, en recopiant le SQL. Ne pas utiliser `drizzle-kit generate/migrate/push/pull` (voir `drizzle.config.ts`).
- Dans le code, tout accès aux données passe par `OrganisationDb.withOrganisation()`, qui pose l'établissement courant pour la RLS.
- `psql` doit être dans le PATH (sinon, variable `PSQL` avec son chemin complet).

## Connexion, droits et pages de test

```bash
pnpm admin:creer --email admin@exemple.fr --nom "Admin"     # super administrateur (mot de passe demandé)
pnpm admin:creer --email admin@exemple.fr --reinitialiser   # nouveau mot de passe, ferme ses sessions
pnpm start:dev                                              # puis http://localhost:3100
```

- **Super administrateur** (`authentification.super_administrateur`) : compte plateforme, créé seulement en ligne de commande. Voit et crée les établissements, « entre » dans n'importe lequel avec tous les droits.
- **Utilisateur d'établissement** (`socle.utilisateur`) : droits donnés par ses rôles (`socle.attribution_role` → `socle.role_permission`). Chaque établissement est créé avec les rôles administration, secrétariat et consultation.
- Sessions côté serveur (`@nestjs/authentication`, cookie `__Host-sid` HttpOnly), stockées dans `authentification.session` (empreinte du jeton seulement). Mots de passe hachés en scrypt (12 caractères minimum). Connexion limitée à 10 essais par quart d'heure et par IP, et à 10 échecs par quart d'heure et par e-mail.
- Droits : `@nestjs/authorization`, politique `AccesPolicy` (`src/auth/acces.policy.ts`). Une route sans `@Connecte()`, `@SuperAdmin()`, `@Permission('…')` ou `@Public()` est refusée.
- Fiches (`/api/fiches`, `src/fiches/`) : saisie complète de l'établissement (sites, années, salles, communes…), des personnes (foyers, élèves, enseignants, personnel, partenaires…) et des cours (disciplines, cours, séances, inscriptions…). Les tables accessibles, leurs permissions et leurs libellés sont dans `src/fiches/catalogue.ts` ; les formulaires se construisent depuis le catalogue PostgreSQL (types, obligatoire, valeurs des CHECK, clés étrangères). Les fiches avec `deleted_at` sont supprimées logiquement. Écrans : `public/js/fiches/` (onglets, colonnes, sous-listes).
- Matériel d'une salle (`public/js/materiel-salle.js`) : on y range un matériel existant, ou on en crée un après confirmation ; saisi dans l'inventaire (`ressources.materiel`, avec une quantité depuis la migration 0015). `ressources.equipement`, l'ancienne saisie, y a été transférée par la migration 0016 et ne sert plus.
- Infobulles (`public/js/infobulles.js`, textes dans `public/js/infos.js`) : tout élément avec `data-info` montre son texte au survol et au focus clavier ; Échap la ferme.
- Nouvelle inscription (`/api/inscriptions/nouvelle`, `src/eleves/nouvelle-inscription.*`, `public/js/nouvelle-inscription.js`) : l'élève, sa famille, l'adresse, l'inscription à l'année et les cours en un seul formulaire, dans une seule transaction (tout ou rien). Permissions `inscriptions.gerer` et `personnes.modifier`. Un homonyme est refusé (409 `homonyme`) tant que l'utilisateur n'a pas dit s'il s'agit de la même personne ; un mineur doit avoir un responsable ; un adulte seul est son propre payeur.
- Fiches abandonnées (`/api/fiches-abandonnees`, onglet de Personnes) : personnes sans famille ni catégorie ni autre usage, familles sans membre, élèves jamais inscrits à une année.
- Réinscriptions (`/api/reinscriptions`, `src/eleves/`, `public/js/reinscriptions.js`) : reconduisent vers l'année suivante les élèves de l'année en cours dont l'inscription est complétée (`dossier_complet`) ; foyer, cursus et site sont repris, pas les cours. Elles remplacent l'écran des préinscriptions : un nouvel élève passe par « Inscriptions ». Les tables `pedagogie.preinscription` et `pedagogie.voeu` restent en base, sans écran.
- Numéro d'élève : affiché seulement dans la liste des élèves, à la création et sur la fiche de l'élève (`discrets` dans `ecrans.js`) ; la recherche le trouve toujours. Deux élèves de même nom sont distingués par leur date de naissance (`nomEleve` dans `catalogue.ts`).
- Salles : surface, capacité d'accueil et informations de sécurité facultatives (migration 0014), vides = non renseignées. Aide-mémoire, qui ne remplace pas le registre de sécurité. La fiche est repliée (`public/js/repli.js`, `replie` et `groupes` dans `ecrans.js`) : matériel, planning, cours, prêts, entretiens et interventions en menus déroulants fermés, avec leur nombre et dix lignes au départ ; séances à venir en premier.
- Périodes d'activité : `site_ids` liste les sites concernés, vide = tous les sites, y compris ceux créés plus tard (migration 0013). Cases à cocher : `public/js/fiches/choix-multiple.js`, déclarées par `referencesMultiples` dans `catalogue.ts`.
- Cours d'un élève (`/api/eleves/:id/cours`, `src/eleves/`, `public/js/cours-eleve.js`) : ajout et retrait depuis sa fiche. Le premier cours crée l'inscription à l'année ; un cours complet (capacité + marge) demande confirmation, ici comme sur les fiches du cours et de l'inscription ; un cours aux mêmes heures est signalé ; un cours déjà suivi est arrêté, pas effacé. Département de l'élève : `personnes.eleve.departement_id` (migration 0012).
- Horaires d'un site (migration 0011) : `horaires_accueil` (accueil du public) et `horaires_frequentation` (présence des élèves), au format `{"lundi": "9h-12h, 14h-18h30"}`, un jour absent = fermé. Saisie jour par jour : `public/js/fiches/horaires.js`.
- Rôles livrés avec chaque établissement (`src/organisations/roles-par-defaut.ts`, migration 0008) : **Administration** (tout), **Secrétariat** (tout sauf `administration`, c'est-à-dire sauf comptes, rôles et journal d'audit), **Consultation** (lecture des personnes). Les paramètres de l'établissement (informations, sites, années, calendrier, jours fermés, listes, communes, zones, pièces requises) relèvent de `etablissement.parametrer`. Un compte appartient à un seul établissement, pour toujours (`socle.utilisateur.organisation_id`, inscrit dans la session ; la RLS refuse toute lecture ou écriture ailleurs) ; seul le super administrateur change d'établissement. Tests : `test/secretariat.e2e.ts`.
- Espace élève (`/api/espace`, `src/espace/`, page « Mon espace ») : un compte **sans rôle** lié à la personne d'un élève (`socle.utilisateur.personne_id`) ne lit que ses propres informations : cours suivis, séances des 4 prochaines semaines, absences et retards, matériel prêté, emprunts à la médiathèque. Toutes les requêtes partent de sa personne. Les fiches « lisibles par tout compte » sont réservées au **personnel** (au moins un rôle, ou super administrateur) : un élève n'y a pas accès (`estPersonnel`, `fiches.service.ts`). L'administration crée l'accès depuis la fiche de l'élève (`POST /api/utilisateurs/eleve`). Tests : `test/espace.e2e.ts`.
- Statistiques (`/api/statistiques`, `src/statistiques/`, `public/js/ecrans/statistiques.js`, `public/js/statistiques/`) : nombre d'élèves inscrits à une année par discipline, département, classe, commune, site (s'il y en a plusieurs), âge, sexe, tarif, zone tarifaire, tranche de quotient ou cursus, seul ou croisé avec un second critère ; camembert, barres ou tableau, filtres et export CSV. Des nombres seulement, aucun nom. Droit `personnes.lire`, et `facturation.lire` pour le tarif. Un élève compte une fois par catégorie : par cours ou par tarif, la somme peut dépasser le total. Discipline (musique, danse, théâtre, autre) : `pedagogie.departement.discipline` (migration 0017), à choisir sur la fiche du département. Nouveau critère : une entrée dans `criteres.ts`. Réglages gardés dans le navigateur. Tests : `test/statistiques.e2e.ts`, `test/statistiques.test.ts`.
- Appel (`/api/appel`, `src/appel/`, `public/js/ecrans/appel.js`) : avec `evaluations.saisir` ; un enseignant (rôle livré `enseignant`, compte créé depuis sa fiche) ne voit que ses séances, le secrétariat (`personnes.lire` en plus) les voit toutes, valide et justifie les absences. L'élève voit une absence le lendemain de l'appel, ou dès sa validation. Valider envoie un e-mail à la famille (élève majeur : à lui seul ; mineur : à chaque responsable de ses foyers), sans motif ; ni un retard ni une absence justifiée n'en envoient. `seance.appel_le` distingue « aucun absent » de « appel non fait ». Les séances de l'année sont créées d'après les cours, hors vacances et jours fermés (`plannings.gerer`).
- Recherche des listes et des menus déroulants (`src/commun/texte-sql.ts`) : tous les mots, dans n'importe quel ordre, sans tenir compte des accents. Un foyer se trouve par le nom d'un de ses membres, un élève par celui de son foyer ou d'un responsable (`recherche` et `rechercheListe` dans `catalogue.ts`). Les personnes n'ont pas d'onglet : elles se créent avec « Nouvelle personne » dans les formulaires (élève, membre d'un foyer…).
- Recherche de l'accueil et de la barre du haut (Ctrl+K) (`public/js/recherche.js`, `/api/recherche`, `src/recherche/`) : retrouve un écran par son titre, sa description ou un synonyme (`SYNONYMES`, à compléter pour tout nouvel écran), et avec `personnes.lire` une personne ou une famille, sans tenir compte des accents ni de l'ordre nom/prénom. Seuls les écrans ouverts au compte sont proposés. Tests : `test/recherche.test.ts`, `test/recherche.e2e.ts`.
- Tarifs (`/api/tarifs`, `src/tarifs/`, `public/js/ecrans/tarifs.js`, migration 0020) : grille de l'année (tranches de quotient, forfaits, frais, majoration, réduction) et tarif calculé de chaque élève. Lecture `facturation.lire`, choix de la situation `facturation.emettre`, grille `etablissement.parametrer`. La grille est rangée dans `finance.tarif`, `montant_tarif`, `tranche_qf` et `reduction` sous des codes `GRILLE_…`. Le montant n'est jamais stocké : `calcul.ts` (en centimes) le recalcule, et dit ce qui manque au lieu de deviner. Règles : adulte à 18 ans à la rentrée, ou à l'inscription si elle est plus tardive ; arrivée en cours d'année au prorata des trimestres (1er janvier, 1er avril), départ dû en entier ; discipline supplémentaire au prorata de sa propre date de début (migration 0021) ; majoration et réduction « plus de 10 km » sur les cours seulement, ni sur la location ni sur les frais. Rien n'est encore facturé depuis cet écran. Tests : `test/tarifs.test.ts`, `test/tarifs.e2e.ts`.
- Dossiers des personnes (`/api/dossiers`, `src/dossiers/`, `public/js/dossiers/`) : en tête des fiches élève, enseignant, personnel et foyer. Coordonnées, famille, niveau, assiduité, pièces manquantes, planning imprimable. Tarif et compte du foyer seulement avec `facturation.lire` ; motif des absences seulement avec `evaluations.saisir`. Le reste à payer déduit les avoirs (la vue `finance.solde_facture` ne le fait pas).
- Planning des salles (`/api/plannings/salles`, `src/plannings/`, `public/js/ecrans/planning.js`, `public/js/planning/calculs.js`) : emploi du temps par salle ou par jour, en semaine type (cours réguliers) ou pour une semaine précise (séances réelles, sans les annulées ni les reportées). Réservé au personnel ; imprimé en A4 paysage, une page par salle.
- Code d'une nouvelle classe, d'un nouveau département, cycle ou cursus (`public/js/fiches/codes.js`, option `codeDepuis` dans `ecrans.js`) : proposé d'après le libellé (Violon → VIO, « Premier cycle, 1re année » → 1C1), sans reprendre un code existant, et modifiable. Le code d'une fiche existante ne change jamais tout seul.
- Communes (`/api/communes`, `src/communes/`) : recherche dans le référentiel officiel (API Géo de la DINUM, `geo.api.gouv.fr`, sans clé, 50 appels/s par IP), appelé par le serveur avec délai de 5 s et cache de 24 h. Seul le nom ou le code postal tapé part vers l'API, depuis le serveur : ni l'identité ni l'adresse IP de la personne. Code postal et ville se remplissent l'un l'autre (`public/js/communes.js`), avec une liste s'il y a plusieurs possibilités ; la saisie libre reste permise. L'ajout à l'établissement n'accepte qu'un couple code INSEE / code postal vérifié auprès de l'API (droit `personnes.modifier` ou `administration`) ; la zone tarifaire se règle ensuite par l'administration. Les tests remplacent l'API par un faux (`overrideProvider`).
- Calendrier officiel (`/api/calendrier`, `src/calendrier/`, fiche d'une année scolaire) : vacances de l'académie choisie, lues dans le jeu « fr-en-calendrier-scolaire » du ministère de l'Éducation nationale (`data.education.gouv.fr`, API Opendatasoft v2.1, sans clé ; délai 8 s, cache 24 h ; `CALENDRIER_SCOLAIRE_URL` pour changer d'adresse), et jours fériés calculés (Pâques par Meeus/Jones/Butcher, option Alsace-Moselle). Périodes d'activité (entre deux vacances) et ponts sont proposés au choix ; les jours fériés sont, eux, fermés d'office par la base dès la création de l'année (migration 0006 : `socle.jours_feries()`, même calcul que `jours-feries.ts`, vérifié par un test e2e sur deux siècles ; dates changées : seuls les fériés nouvellement couverts s'ajoutent ; réglage Alsace-Moselle de l'établissement) et restent modifiables ; appliquer le calendrier rajoute ceux qui auraient été retirés, sans doublon (mêmes dates). Si l'établissement a une académie (Informations, migration 0007), une année créée par l'API reçoit aussi ses périodes d'activité (l'année moins les vacances de l'académie) et ses ponts en jours fermés (`CalendrierService.completerAnnee`) ; sans académie, calendrier non publié ou API injoignable, l'année est créée sans périodes et la réponse (`calendrier.statut`) le dit. Le formulaire d'une nouvelle année est pré-rempli (`GET /api/calendrier/annee-suivante`) : première année, à partir de l'année en cours, que l'établissement n'a pas, avec les dates nationales (métropole, zones A, B et C, identiques) : début = rentrée des élèves, fin = veille des grandes vacances ; rien si elles ne sont pas publiées. Les tests remplacent l'API par un faux.
- Disponibilité à la médiathèque : jamais stockée, déduite des emprunts non rendus (`apercu` dans `src/fiches/catalogue.ts`), affichée sur les notices et les exemplaires ; un nouvel emprunt ne propose que les exemplaires disponibles (`propositions`). `exemplaire.etat` est l'état physique. Règles en base (migration 0023) : ni emprunt ni retour dans le futur, pas d'emprunts qui se chevauchent, pas de retrait ni de suppression pendant un emprunt. Le retour d'un emprunt demande confirmation, comme celui d'un prêt ou d'une location de matériel ou de salle (`confirmerRetour` dans `public/js/fiches/ecrans.js`). Tests : `test/ressources.e2e.ts`.
- Rappels du matériel (`/api/materiel/rappels`, `src/materiel/`, `public/js/rappels-materiel.js`) : entretiens et interventions non réalisés, prêts et locations non rendus, dès que l'échéance approche ou est dépassée. Délai par type (1 mois par défaut) et e-mails réglés dans Matériel › Rappels et gardé dans `socle.organisation.parametres.rappels_materiel`. Affichés dans l'application (onglet, inventaire, accueil) et envoyés par e-mail (`envoi-rappels.service.ts`, `@nestjs/schedule`) : récapitulatif des nouvelles échéances aux comptes du secrétariat, et message à l'emprunteur avant la fin du prêt (responsables d'un élève mineur). Vérification toutes les heures et une minute après le démarrage, entre 7 h et 20 h ; `ressources.rappel_envoye` (migration 0022) évite les doublons ; rien ne part pour un établissement de démonstration quand `SMTP_URL` est réglé. Un entretien périodique marqué réalisé crée le suivant (déclencheur, migration 0022). Droit `materiel.gerer`. Tests : `test/rappels.e2e.ts`, `test/rappels.test.ts`.
- Interventions (`ressources.prestation`) : faites quand `date_realisation` est remplie (migration 0024), par la fiche ou le bouton « Marquer réalisée », après confirmation. Règle en base, dans les deux sens : un matériel ou une salle n'a pas de prêt en cours pendant une intervention non réalisée. Disponibilité du matériel dans l'inventaire : jamais stockée, déduite des prêts, des interventions et de l'état (`disponibiliteMateriel` dans `src/fiches/catalogue.ts`). Tests : `test/ressources.e2e.ts`.
- Sections Classes, Cours, Salles, Matériel (inventaire, prêts et locations, entretiens, interventions) et Médiathèque (catalogue, exemplaires, emprunts, artistes). Règles en base (migration 0003) : pas de prêt d'un matériel à réparer, hors service, réformé ou non ouvert au prêt ou à la location ; pas d'emprunt d'un exemplaire perdu, retiré ou en consultation sur place ; prêts et emprunts journalisés. Prêts et emprunts ne sont visibles qu'avec `materiel.gerer` ou `mediatheque.gerer`. Les messages des contraintes connues sont dans `src/messages-contraintes.ts`.
- Pages (`pages/`, `public/js/`) : connexion, établissements, mon établissement, personnes, inscriptions (avec réinscriptions et pièces requises), cours, utilisateurs et rôles, gestion globale (lecture et écriture de toutes les tables, sous RLS, établissement actif), journal d'audit. Pour tout voir d'un coup : pgAdmin en `postgres` ; la structure ne change que par une migration. API sous `/api`, documentation sur `/docs`.

## Déploiement gratuit : Render + Cloudflare (workers.dev) + Supabase

- **Base** : projet Supabase (région UE). Installation une fois avec le compte `postgres` du projet (URL « Session pooler ») : `psql "<url>" -v owner_password=… -v api_password=… -f db/setup-supabase.sql`, puis `pnpm db:migrate` avec `DATABASE_ADMIN_URL=postgresql://scolarite_owner.<ref>:…@<pooler>:5432/postgres`. Identifiants dans `.env.supabase` (ignoré par git). Après un changement de mot de passe, le pooler peut refuser la connexion quelques minutes (cache). Offre gratuite : projet mis en pause après une semaine sans activité (relance depuis le tableau de bord).
- **Application** : service web Render gratuit décrit par `render.yaml` (Blueprint), construit depuis le `Dockerfile` à chaque push sur `main`, région Francfort, vérification `/api/sante`. Secret à saisir dans Render : `DATABASE_URL` = URL du rôle `api` (`postgresql://api.<ref>:…@<pooler>:5432/postgres`). S'endort après 15 min sans visite (réveil ≈ 1 min).
- **Adresse publique** : Worker Cloudflare gratuit (`cloudflare/worker.js`, `wrangler.jsonc`) qui relaie `https://scolarite.<compte>.workers.dev` vers Render (variable `ORIGINE`). Déploiement : `npx wrangler login` puis `npx wrangler deploy`.

