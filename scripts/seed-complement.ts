/**
 * Complément de démonstration pour un établissement existant :
 *  1. répare les élèves inscrits à deux cours en même temps (ordre de passage, ou retrait d'un ensemble) ;
 *  2. ouvre de nouveaux cours au début de la prochaine période d'activité, dans des salles adaptées,
 *     sans conflit de salle, de professeur ni d'élève, en évitant les événements déjà prévus ;
 *  3. ajoute du matériel (instruments, percussions, sonorisation, accessoires), des prêts et des entretiens ;
 *  4. ajoute des compositeurs, des notices, des exemplaires et des emprunts à la médiathèque.
 *
 *   pnpm db:seed:complement                                   (« Conservatoire de démonstration »)
 *   pnpm db:seed:complement --nom "Mon école" --test --graine 3
 *   pnpm db:seed:complement --reparer-seulement               (étape 1 seule, rejouable)
 *
 * Tout est lu dans la base : salles, cours, élèves, professeurs, numérotation existante.
 * Une seule transaction, contraintes et déclencheurs actifs ; refus s'il a déjà été appliqué.
 * Également appelé par seed.ts : chaque nouvel établissement de démonstration le contient.
 */
import { parseArgs } from 'node:util';
import type pg from 'pg';
import {
  afficherComptes, AUJ, choisir, connecter, d, email, entier, FENETRES, hhmm, ins, iso, jourSemaine,
  maintenant, melanger, minutes, plus, proba, semer, travaillerDans, instant,
} from './seed-outils.ts';

export interface Resume {
  conflitsRepares: string[];
  conflitsRestants: string[];
  nouveauxCours: string[];
  seancesEvitees: number;
  materiel: number;
  notices: number;
}

interface Creneau { jour: number; debut: number; fin: number }
interface Salle { id: string; nom: string; site_id: string; capacite: number | null; piano: boolean; genre: 'individuel' | 'collectif' | 'ensemble' | 'danse' }
interface Cours { id: string; salle_id: string | null; enseignant_id: string | null; jour: number; debut: number; fin: number; capacite: number; code: string; type: string; libelle: string }
/** Créneau d'un élève dans un cours ; `actif` = pas encore sorti (démission, changement de cours). */
interface Passage { id: string; cours_id: string; eleve_id: string; inscription_id: string; debut: number; fin: number; individuel: boolean; jour: number; cycle: string | null; absences: number; actif: boolean }
interface EleveInfo { id: string; inscription_id: string; personne_id: string; age: number | null; dominante: string | null; dominante_type: string | null; departement: string | null; cycle: string | null }

export async function completer(client: pg.Client, { reparerSeulement = false } = {}): Promise<Resume> {
  const q = async <T>(sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows as T[];
  const resume: Resume = { conflitsRepares: [], conflitsRestants: [], nouveauxCours: [], seancesEvitees: 0, materiel: 0, notices: 0 };
  /** Salle de la classe de harpe, si elle a pu ouvrir (pour y ranger les harpes). */
  let salleHarpe: string | null = null;

  if (!reparerSeulement && (await q(`select 1 from pedagogie.classe where code = 'MCH'`)).length) {
    throw new Error('Le complément a déjà été appliqué à cet établissement (la classe MCH existe).');
  }
  const annee = (await q<{ id: string; date_debut: string; date_fin: string }>(
    `select id, date_debut::text, date_fin::text from socle.annee_scolaire where etat = 'en_cours' order by date_debut desc limit 1`))[0];
  if (!annee) throw new Error('Aucune année scolaire « en cours » dans cet établissement.');

  // --- État actuel ---------------------------------------------------------------------------
  const periodesLues = await q<{ d1: string; d2: string }>(
    `select date_debut::text d1, date_fin::text d2 from socle.periode_activite where annee_scolaire_id = $1 and site_ids is null order by 1`, [annee.id]);
  const periodes = periodesLues.length ? periodesLues : [{ d1: annee.date_debut, d2: annee.date_fin }];
  const fermes = new Set((await q<{ j: string }>(`select date_fermeture::text j from socle.jour_ferme where annee_scolaire_id = $1`, [annee.id])).map((x) => x.j));
  const salles: Salle[] = (await q<Omit<Salle, 'genre'>>(`
      select s.id, s.nom, s.site_id, s.capacite,
             exists (select 1 from ressources.materiel m where m.salle_id = s.id and m.deleted_at is null and m.libelle ilike '%piano%') piano
        from ressources.salle s where s.actif and s.deleted_at is null order by s.nom`))
    .map((s) => ({
      ...s,
      genre: /studio/i.test(s.nom) ? 'individuel' : /danse/i.test(s.nom) ? 'danse' : /auditorium/i.test(s.nom) ? 'ensemble' : (s.capacite ?? 10) <= 6 ? 'individuel' : 'collectif',
    }));
  const cours = (await q<Omit<Cours, 'debut' | 'fin'> & { hd: string; hf: string }>(`
      select c.id, c.salle_id, c.enseignant_id, c.jour_semaine jour, c.heure_debut::text hd, c.heure_fin::text hf, c.capacite, cl.code, cl.type_cours type, coalesce(c.libelle, cl.libelle) libelle
        from pedagogie.cours c join pedagogie.classe cl on cl.id = c.classe_id
       where c.annee_scolaire_id = $1 and c.deleted_at is null and c.jour_semaine is not null`, [annee.id]))
    .map(({ hd, hf, ...c }) => ({ ...c, debut: minutes(hd), fin: minutes(hf) }));
  const passages: Passage[] = (await q<Omit<Passage, 'debut' | 'fin' | 'individuel' | 'jour'> & { hp: string | null; dm: number | null }>(`
      select ic.id, ic.cours_id, i.eleve_id, i.id inscription_id, ic.heure_passage::text hp, ic.duree_minutes dm, cy.code cycle,
             (select count(*)::int from suivi.absence a where a.inscription_cours_id = ic.id) absences, ic.date_sortie is null actif
        from pedagogie.inscription_cours ic
        join pedagogie.inscription i on i.id = ic.inscription_id
        left join pedagogie.cycle cy on cy.id = ic.cycle_id
       where i.annee_scolaire_id = $1`, [annee.id]))
    .flatMap(({ hp, dm, ...p }) => {
      const c = cours.find((x) => x.id === p.cours_id);
      if (!c) return [];
      const individuel = hp !== null && dm !== null;
      return [{ ...p, jour: c.jour, debut: individuel ? minutes(hp) : c.debut, fin: individuel ? minutes(hp) + dm : c.fin, individuel }];
    });
  const eleves = await q<EleveInfo>(`
      select e.id, i.id inscription_id, e.personne_id, date_part('year', age($2::date, p.date_naissance))::int age,
             cl.code dominante, cl.type_cours dominante_type, dep.code departement,
             (select cy.code from pedagogie.inscription_cours ic join pedagogie.cycle cy on cy.id = ic.cycle_id
               join pedagogie.cours c on c.id = ic.cours_id where ic.inscription_id = i.id and c.classe_id = e.dominante_classe_id limit 1) cycle
        from personnes.eleve e
        join personnes.personne p on p.id = e.personne_id
        join pedagogie.inscription i on i.eleve_id = e.id and i.annee_scolaire_id = $1 and i.statut not in ('demission', 'annule')
        left join pedagogie.classe cl on cl.id = e.dominante_classe_id
        left join pedagogie.departement dep on dep.id = cl.departement_id
       where e.deleted_at is null and e.statut = 'actif'`, [annee.id, annee.date_debut]);
  const ponctuelles = await q<{ salle_id: string; debut: Date; fin: Date }>(
    `select salle_id, debut, fin from pedagogie.seance where cours_id is null and salle_id is not null and statut in ('prevue', 'realisee')`);
  const enseignants = await q<{ id: string; personne_id: string; nom: string; sexe: string | null; codes: string[] }>(`
      select en.id, p.id personne_id, p.nom, p.sexe, coalesce(array_agg(cl.code) filter (where cl.code is not null), '{}') codes
        from personnes.enseignant en join personnes.personne p on p.id = en.personne_id
        left join pedagogie.enseignant_discipline ed on ed.enseignant_id = en.id
        left join pedagogie.classe cl on cl.id = ed.classe_id
       where en.deleted_at is null group by en.id, p.id`);
  const departements = new Map((await q<{ code: string; id: string }>(`select code, id from pedagogie.departement`)).map((x) => [x.code, x.id]));

  // --- Occupation : salles, professeurs, élèves --------------------------------------------------
  const occupe = new Map<string, Creneau[]>();
  const libre = (cle: string, c: Creneau) => !(occupe.get(cle) ?? []).some((x) => x.jour === c.jour && x.debut < c.fin && c.debut < x.fin);
  const prendre = (cle: string, c: Creneau) => occupe.set(cle, [...(occupe.get(cle) ?? []), c]);
  const recalculerEleves = () => {
    for (const cle of [...occupe.keys()]) if (cle.startsWith('eleve:')) occupe.delete(cle);
    for (const p of passages.filter((x) => x.actif)) prendre(`eleve:${p.eleve_id}`, { jour: p.jour, debut: p.debut, fin: p.fin });
  };
  for (const c of cours) {
    if (c.salle_id) prendre(`salle:${c.salle_id}`, c);
    if (c.enseignant_id) prendre(`prof:${c.enseignant_id}`, c);
  }
  recalculerEleves();
  // Grandes salles : samedi après-midi (examens, auditions) et vendredi soir (concerts) restent libres.
  for (const s of salles.filter((x) => x.genre === 'ensemble')) {
    prendre(`salle:${s.id}`, { jour: 6, debut: 14 * 60, fin: 18 * 60 });
    prendre(`salle:${s.id}`, { jour: 5, debut: 19 * 60, fin: 23 * 60 });
  }

  // --- 1. Élèves inscrits à deux cours en même temps --------------------------------------------
  // Toutes les inscriptions de l'année, closes comprises : l'historique doit lui aussi être cohérent.
  const chevauchent = (a: Passage, b: Passage) => a.eleve_id === b.eleve_id && a.jour === b.jour && a.debut < b.fin && b.debut < a.fin;
  const autresQue = (eleveId: string, coursId: string) => passages.filter((p) => p.eleve_id === eleveId && p.cours_id !== coursId);
  /** Nouvel ordre de passage d'un cours individuel où chaque élève est libre par ailleurs. */
  const reordonner = async (coursId: string) => {
    const c = cours.find((x) => x.id === coursId)!;
    const sesPassages = passages.filter((p) => p.cours_id === coursId && p.individuel);
    const reste = [...sesPassages];
    const plan = new Map<Passage, number>();
    for (let t = c.debut; reste.length; ) {
      const i = reste.findIndex((p) => !autresQue(p.eleve_id, coursId).some((o) => o.jour === c.jour && o.debut < t + (p.fin - p.debut) && t < o.fin));
      if (i < 0) return false;
      const [p] = reste.splice(i, 1);
      plan.set(p, t);
      t += p.fin - p.debut;
    }
    for (const [p, t] of plan) {
      if (t === p.debut) continue;
      await client.query('update pedagogie.inscription_cours set heure_passage = $1 where id = $2', [hhmm(t), p.id]);
      p.fin = t + (p.fin - p.debut);
      p.debut = t;
    }
    return true;
  };
  const libelleConflit = (a: Passage, b: Passage) =>
    `${cours.find((c) => c.id === a.cours_id)!.libelle} / ${cours.find((c) => c.id === b.cours_id)!.libelle} (${['', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'][a.jour]} ${hhmm(Math.max(a.debut, b.debut))})`;
  const ignores = new Set<string>();
  for (let tour = 0; tour < 500; tour++) {
    let paire: [Passage, Passage] | undefined;
    for (const a of passages) {
      const b = passages.find((x) => x !== a && chevauchent(a, x) && !ignores.has([a.id, x.id].sort().join()));
      if (b) {
        paire = [a, b];
        break;
      }
    }
    if (!paire) break;
    const [a, b] = paire;
    const texte = libelleConflit(a, b);
    // a) un cours individuel : on change l'ordre de passage ;
    if ((a.individuel && (await reordonner(a.cours_id))) || (b.individuel && (await reordonner(b.cours_id)))) {
      resume.conflitsRepares.push(`${texte} : ordre de passage revu`);
      continue;
    }
    // b) un ensemble (pratique collective facultative) : l'élève n'y est plus inscrit.
    const ensemble = [a, b].find((p) => cours.find((c) => c.id === p.cours_id)!.type === 'ensemble');
    if (ensemble) {
      await client.query('delete from pedagogie.inscription_cours where id = $1', [ensemble.id]);
      passages.splice(passages.indexOf(ensemble), 1);
      resume.conflitsRepares.push(`${texte} : retrait de « ${cours.find((c) => c.id === ensemble.cours_id)!.libelle} »`);
      continue;
    }
    ignores.add([a.id, b.id].sort().join());
    resume.conflitsRestants.push(texte);
  }
  recalculerEleves();
  if (reparerSeulement) return resume;

  // --- 2. Nouveaux cours -------------------------------------------------------------------------
  const prochaine = periodes.find((p) => d(p.d1) > AUJ);
  const debutNouveaux = prochaine ? d(prochaine.d1) : null;
  const finAnnee = d(periodes.at(-1)!.d2);
  if (debutNouveaux && salles.length) {
    const departement = async (code: string, libelle: string) =>
      departements.get(code) ?? departements.set(code, await ins('pedagogie.departement', { code, libelle, discipline: 'musique' })).get(code)!;
    const classe = async (code: string, libelle: string, dep: string, type: string) =>
      ins('pedagogie.classe', { departement_id: dep, code, libelle, type_cours: type });
    const nomsPris = new Set(enseignants.map((e) => e.nom));
    const nouveauProf = async (classeId: string) => {
      const sexe = proba(0.5) ? 'F' : 'M';
      const prenom = choisir(sexe === 'F' ? ['Agnès', 'Bérénice', 'Elsa', 'Maud', 'Inès'] : ['Bastien', 'Félix', 'Jérôme', 'Rémi', 'Yann']);
      // Un nom que ne porte encore aucun professeur : « M. Barbier » désigne une seule personne.
      const nom = choisir(['Arnaud', 'Barbier', 'Carpentier', 'Delmas', 'Leclerc', 'Marchand', 'Picard', 'Renaud', 'Tessier', 'Vidal'].filter((n) => !nomsPris.has(n)));
      nomsPris.add(nom);
      const personneId = await ins('personnes.personne', { civilite: sexe === 'F' ? 'Mme' : 'M', nom, prenom, sexe, email: email(prenom, nom) });
      const id = await ins('personnes.enseignant', { personne_id: personneId, type: 'enseignant', statut: 'vacataire', date_entree: iso(debutNouveaux) });
      await ins('pedagogie.enseignant_discipline', { enseignant_id: id, classe_id: classeId });
      return { id, personne_id: personneId, nom, sexe, codes: [] as string[] };
    };
    const nomProf = (p: { nom: string; sexe: string | null }) => `${p.sexe === 'F' ? 'Mme' : 'M.'} ${p.nom}`;
    const sallesDe = (...genres: Salle['genre'][]) => genres.flatMap((g) => salles.filter((s) => s.genre === g));

    /** Premier créneau où une salle, l'un des professeurs proposés et tout le groupe sont libres. */
    const placer = (possibles: Salle[], profs: { id: string }[], duree: number, jours: number[], groupe: EleveInfo[], taille: number) => {
      for (const jour of jours) {
        for (const [ouverture, fermeture] of FENETRES[jour]) {
          for (let debut = ouverture; debut + duree <= fermeture; debut += 30) {
            const c = { jour, debut, fin: debut + duree };
            if (!groupe.every((e) => libre(`eleve:${e.id}`, c))) continue;
            const prof = profs.find((p) => libre(`prof:${p.id}`, c));
            const salle = prof && possibles.find((s) => (s.capacite ?? 99) >= taille && libre(`salle:${s.id}`, c));
            if (!prof || !salle) continue;
            prendre(`salle:${salle.id}`, c);
            prendre(`prof:${prof.id}`, c);
            for (const e of groupe) prendre(`eleve:${e.id}`, c);
            return { c, salle, prof };
          }
        }
      }
      return null;
    };
    /** Le cours, ses inscriptions et ses séances hebdomadaires jusqu'à la fin de l'année. */
    const ouvrir = async (classeId: string, libelle: string, place: NonNullable<ReturnType<typeof placer>>, groupe: EleveInfo[], capacite: number) => {
      const { c, salle, prof } = place;
      const id = await ins('pedagogie.cours', {
        annee_scolaire_id: annee.id, classe_id: classeId, site_id: salle.site_id, enseignant_id: prof.id, salle_id: salle.id,
        libelle, jour_semaine: c.jour, heure_debut: hhmm(c.debut), heure_fin: hhmm(c.fin), capacite, date_debut: iso(debutNouveaux),
      });
      for (const e of groupe) {
        await ins('pedagogie.inscription_cours', { inscription_id: e.inscription_id, cours_id: id, date_entree: iso(debutNouveaux) });
      }
      for (const p of periodes) {
        for (let jour = d(p.d1 > iso(debutNouveaux) ? p.d1 : iso(debutNouveaux)); jour <= d(p.d2) && jour <= finAnnee; jour = plus(jour, 1)) {
          if (jourSemaine(jour) !== c.jour || fermes.has(iso(jour))) continue;
          const debut = instant(jour, c.debut), fin = instant(jour, c.fin);
          // Un concert, un examen ou une location occupe déjà la salle ce jour-là : pas de séance.
          if (ponctuelles.some((x) => x.salle_id === salle.id && x.debut < fin && debut < x.fin)) {
            resume.seancesEvitees++;
            continue;
          }
          await ins('pedagogie.seance', {
            cours_id: id, type: 'cours', salle_id: salle.id, enseignant_id: prof.id,
            debut: `${iso(jour)} ${hhmm(c.debut)}`, fin: `${iso(jour)} ${hhmm(c.fin)}`, statut: fin < maintenant ? 'realisee' : 'prevue',
          });
        }
      }
      resume.nouveauxCours.push(`${libelle} — ${['', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'][c.jour]} ${hhmm(c.debut)}-${hhmm(c.fin)}, ${salle.nom}, ${groupe.length} élève(s)`);
    };
    const cycleAvance = (e: EleveInfo) => /^(2C|3C)/.test(e.cycle ?? '');

    // Musique de chambre : petits groupes d'élèves de 2e et 3e cycles, encadrés par leurs professeurs d'instrument.
    const collectif = await departement('COLLECTIF', 'Pratiques collectives');
    const mch = await classe('MCH', 'Musique de chambre', collectif, 'ensemble');
    const chambristes = melanger(eleves.filter((e) => e.dominante_type === 'individuel' && cycleAvance(e) && ['CORDES', 'VENTS', 'CLAVIERS'].includes(e.departement ?? '')));
    const coachs = enseignants.filter((p) => p.codes.some((code) => ['VLN', 'ALT', 'VLC', 'PNO', 'FLT', 'CLA'].includes(code)));
    for (const ens of coachs) await ins('pedagogie.enseignant_discipline', { enseignant_id: ens.id, classe_id: mch });
    for (let k = 0, n = 1; k < chambristes.length && n <= 3; k += 4, n++) {
      const groupe = chambristes.slice(k, k + 4);
      if (groupe.length < 2) break;
      const place = placer(sallesDe('collectif', 'individuel', 'ensemble'), coachs, 90, [6, 3, 2, 4, 1], groupe, groupe.length);
      if (place) await ouvrir(mch, `Musique de chambre — ${groupe.length === 4 ? 'quatuor' : groupe.length === 3 ? 'trio' : 'duo'} ${String.fromCharCode(64 + n)}`, place, groupe, groupe.length);
    }
    // Atelier jazz : vents, claviers, guitare et batterie, à partir de la 3e année.
    const jaz = await classe('JAZ', 'Atelier jazz et improvisation', collectif, 'ensemble');
    const jazzmen = eleves.filter((e) => ['SAX', 'TPT', 'PNO', 'BAT', 'GUI'].includes(e.dominante ?? '') && !/^1C[12]$/.test(e.cycle ?? '') && (e.age ?? 99) >= 11).slice(0, 10);
    if (jazzmen.length >= 3) {
      const prof = await nouveauProf(jaz);
      const place = placer(sallesDe('ensemble', 'collectif'), [prof], 120, [2, 4, 1, 5], jazzmen, jazzmen.length);
      if (place) await ouvrir(jaz, `Atelier jazz — ${nomProf(prof)}`, place, jazzmen, Math.max(10, jazzmen.length));
    }
    // Culture musicale : écoute, histoire et analyse pour les grands élèves.
    const culture = await classe('CUL', 'Culture musicale', await departement('FM', 'Formation musicale'), 'collectif');
    const grands = eleves.filter((e) => /^(2C3|3C)/.test(e.cycle ?? '')).slice(0, 16);
    if (grands.length >= 3) {
      const profsFM = enseignants.filter((p) => p.codes.includes('FM'));
      const profs = profsFM.length ? profsFM : [await nouveauProf(culture)];
      for (const p of profsFM) await ins('pedagogie.enseignant_discipline', { enseignant_id: p.id, classe_id: culture });
      const place = placer(sallesDe('collectif'), profs, 60, [3, 6, 1, 2, 4], grands, grands.length);
      if (place) await ouvrir(culture, 'Culture musicale — 2e et 3e cycles', place, grands, 16);
    }
    // Classe de harpe : nouvelle classe, ouverte aux inscriptions (pas encore d'élève).
    const harpe = await classe('HAR', 'Harpe', await departement('CORDES', 'Cordes'), 'individuel');
    const profHarpe = await nouveauProf(harpe);
    const placeHarpe = placer(sallesDe('individuel'), [profHarpe], 180, [3, 6], [], 2);
    if (placeHarpe) {
      await ouvrir(harpe, `Harpe — ${nomProf(profHarpe)} (ouverture de classe)`, placeHarpe, [], 6);
      salleHarpe = placeHarpe.salle.id;
    }
  }

  // --- 3. Matériel ---------------------------------------------------------------------------------
  const categories = new Map((await q<{ code: string; id: string }>(`select code, id from socle.liste_valeur where type_liste = 'categorie_materiel'`)).map((x) => [x.code, x.id]));
  for (const [code, libelle] of [['cordes', 'Cordes'], ['vents', 'Vents'], ['claviers', 'Claviers'], ['percussions', 'Percussions'], ['sono', 'Sonorisation'], ['accessoires', 'Accessoires']]) {
    if (!categories.has(code)) categories.set(code, await ins('socle.liste_valeur', { type_liste: 'categorie_materiel', code, libelle, ordre: categories.size }));
  }
  const dernier = async (sql: string) => Number((await q<{ n: number | null }>(sql))[0].n ?? 0);
  let inventaire = await dernier(`select max(substring(numero_inventaire from '^INV-([0-9]+)$')::int) n from ressources.materiel`);
  let codeBarres = await dernier(`select max(substring(code_barres from '^MAT([0-9]+)$')::int) n from ressources.materiel`);
  const premiere = (genre: Salle['genre']) => salles.find((s) => s.genre === genre)?.id ?? null;
  const site = salles[0]?.site_id ?? null;
  const parLibelle = new Map<string, string[]>();
  const ARTICLES: [string, string, number, number, Record<string, unknown>][] = [
    // libellé, catégorie, valeur, quantité, détails
    ['Harpe celtique 34 cordes', 'cordes', 2200, 2, { louable: true, empruntable: true, salle: 'harpe' }],
    ['Harpe à pédales', 'cordes', 18000, 1, { salle: 'harpe' }],
    ['Contrebasse 3/4', 'cordes', 3500, 1, { louable: true }],
    ['Violoncelle 4/4', 'cordes', 2500, 1, { louable: true, empruntable: true }],
    ['Alto 40 cm', 'cordes', 1200, 1, { louable: true, empruntable: true }],
    ['Ukulélé soprano', 'cordes', 60, 6, { salle: 'collectif', empruntable: true }],
    ['Hautbois', 'vents', 2800, 1, { louable: true, empruntable: true }],
    ['Basson', 'vents', 6500, 1, { louable: true, etat: 'a_reparer' }],
    ['Cor d’harmonie', 'vents', 3200, 1, { louable: true, empruntable: true }],
    ['Trombone ténor', 'vents', 1100, 1, { louable: true, empruntable: true }],
    ['Saxophone ténor', 'vents', 2600, 1, { louable: true }],
    ['Piano numérique', 'claviers', 1200, 2, { empruntable: true }],
    ['Clavier MIDI 49 touches', 'claviers', 250, 2, { empruntable: true, salle: 'collectif' }],
    ['Timbales (jeu de 4)', 'percussions', 9000, 1, { salle: 'ensemble' }],
    ['Xylophone', 'percussions', 2400, 1, { salle: 'ensemble' }],
    ['Djembé', 'percussions', 120, 4, { salle: 'collectif', etat: 'usage' }],
    ['Métallophone', 'percussions', 180, 2, { salle: 'collectif' }],
    ['Amplificateur guitare', 'sono', 400, 1, { empruntable: true }],
    ['Amplificateur basse', 'sono', 450, 1, { salle: 'ensemble' }],
    ['Microphone dynamique', 'sono', 110, 4, { salle: 'ensemble', empruntable: true }],
    ['Enceinte amplifiée', 'sono', 600, 2, { louable: true, salle: 'ensemble' }],
    ['Pupitre pliant', 'accessoires', 45, 10, { salle: 'ensemble' }],
    ['Métronome', 'accessoires', 35, 5, { empruntable: true }],
    ['Accordeur électronique', 'accessoires', 25, 3, { empruntable: true }],
  ];
  for (const [libelle, categorie, valeur, quantite, { salle, ...details }] of ARTICLES) {
    for (let k = 1; k <= quantite; k++) {
      const salleId = salle === 'harpe' ? (salleHarpe ?? premiere('individuel')) : salle ? premiere(salle as Salle['genre']) : null;
      const id = await ins('ressources.materiel', {
        libelle: quantite > 1 ? `${libelle} n° ${k}` : libelle, categorie_id: categories.get(categorie),
        numero_inventaire: `INV-${String(++inventaire).padStart(4, '0')}`, code_barres: `MAT${String(++codeBarres).padStart(6, '0')}`,
        valeur_achat: valeur, date_achat: iso(plus(AUJ, -entier(60, 3000))), site_id: site, salle_id: salleId,
        marque: choisir(['Atelier Durand', 'Maison Lebrun', 'Facture Morel', 'Ateliers du Nord']), etat: 'bon', ...details,
      });
      parLibelle.set(libelle, [...(parLibelle.get(libelle) ?? []), id]);
      resume.materiel++;
    }
  }
  // Prêts en cours ou rendus, à des élèves et des professeurs (matériel empruntable, en bon état).
  const emprunteurs = melanger(eleves.map((e) => e.personne_id));
  const pret = (materiel: string, personne: string, debut: Date, duree: number, rendu: boolean) =>
    ins('ressources.pret', {
      materiel_id: materiel, emprunteur_id: personne, type: 'pret', date_debut: iso(debut), date_fin_prevue: iso(plus(debut, duree)),
      // Rendu à la date prévue, ou hier si cette date n'est pas encore passée : jamais dans le futur.
      date_retour: rendu ? iso(new Date(Math.min(plus(debut, duree).getTime(), plus(AUJ, -1).getTime()))) : null,
      etat_depart: 'Bon état',
    });
  if (emprunteurs.length >= 4) {
    for (const [k, id] of (parLibelle.get('Métronome') ?? []).slice(0, 3).entries()) await pret(id, emprunteurs[k], plus(AUJ, -entier(10, 40)), 60, k === 2);
    for (const [k, id] of (parLibelle.get('Piano numérique') ?? []).slice(0, 1).entries()) await pret(id, emprunteurs[3 + k], plus(AUJ, -entier(15, 45)), 120, false);
    const accordeur = parLibelle.get('Accordeur électronique')?.[0];
    if (accordeur) await pret(accordeur, emprunteurs[0], plus(AUJ, -entier(50, 80)), 30, true);
  }
  // Entretiens réguliers et réparation en attente.
  const prestataire = (await q<{ id: string }>(`select id from personnes.organisation_externe where type = 'prestataire' and deleted_at is null limit 1`))[0]?.id ?? null;
  for (const id of parLibelle.get('Harpe à pédales') ?? []) await ins('ressources.maintenance', { materiel_id: id, libelle: 'Changement des cordes et réglage', periodicite_mois: 12, date_prevue: iso(plus(AUJ, 45)) });
  for (const id of parLibelle.get('Timbales (jeu de 4)') ?? []) await ins('ressources.maintenance', { materiel_id: id, libelle: 'Changement des peaux', periodicite_mois: 24, date_prevue: iso(plus(AUJ, 120)) });
  for (const id of parLibelle.get('Basson') ?? []) {
    const m = await ins('ressources.maintenance', { materiel_id: id, libelle: 'Révision complète (clétage et tampons)', date_prevue: iso(plus(AUJ, 15)) });
    await ins('ressources.prestation', { maintenance_id: m, materiel_id: id, prestataire_id: prestataire, date_intervention: iso(plus(AUJ, -5)), date_realisation: iso(plus(AUJ, -5)), description: 'Diagnostic et devis : remplacement des tampons', cout: 60 });
  }

  // --- 4. Médiathèque --------------------------------------------------------------------------------
  const ARTISTES: { nom: string; prenom: string; dates: string; oeuvres: [string, string, string?][] }[] = [
    // [titre, type de notice, formation]
    { nom: 'Haendel', prenom: 'Georg Friedrich', dates: '1685-1759', oeuvres: [['Water Music', 'partition', 'Orchestre'], ['Le Messie', 'partition', 'Chœur et orchestre']] },
    { nom: 'Beethoven', prenom: 'Ludwig van', dates: '1770-1827', oeuvres: [['Sonate pour piano « Pathétique », op. 13', 'partition', 'Piano'], ['Romances pour violon et orchestre', 'partition', 'Violon']] },
    { nom: 'Chopin', prenom: 'Frédéric', dates: '1810-1849', oeuvres: [['Nocturnes', 'partition', 'Piano'], ['Valses', 'partition', 'Piano']] },
    { nom: 'Schubert', prenom: 'Franz', dates: '1797-1828', oeuvres: [['Impromptus, D. 899', 'partition', 'Piano'], ['Sonate « Arpeggione »', 'partition', 'Violoncelle et piano']] },
    { nom: 'Grieg', prenom: 'Edvard', dates: '1843-1907', oeuvres: [['Peer Gynt, suite n° 1', 'enregistrement', 'Orchestre'], ['Pièces lyriques', 'partition', 'Piano']] },
    { nom: 'Tchaïkovski', prenom: 'Piotr Ilitch', dates: '1840-1893', oeuvres: [['Casse-Noisette', 'enregistrement', 'Orchestre'], ['Album pour enfants, op. 39', 'partition', 'Piano']] },
    { nom: 'Dvořák', prenom: 'Antonín', dates: '1841-1904', oeuvres: [['Symphonie n° 9 « Du Nouveau Monde »', 'enregistrement', 'Orchestre'], ['Danses slaves', 'partition', 'Piano à quatre mains']] },
    { nom: 'Brahms', prenom: 'Johannes', dates: '1833-1897', oeuvres: [['Danses hongroises', 'partition', 'Piano à quatre mains']] },
    { nom: 'Mendelssohn', prenom: 'Felix', dates: '1809-1847', oeuvres: [['Romances sans paroles', 'partition', 'Piano'], ['Concerto pour violon en mi mineur', 'partition', 'Violon et piano']] },
    { nom: 'Bizet', prenom: 'Georges', dates: '1838-1875', oeuvres: [['Carmen', 'video', 'Opéra'], ['Jeux d’enfants', 'partition', 'Piano à quatre mains']] },
    { nom: 'Rameau', prenom: 'Jean-Philippe', dates: '1683-1764', oeuvres: [['Pièces de clavecin', 'partition', 'Clavecin ou piano']] },
    { nom: 'Couperin', prenom: 'François', dates: '1668-1733', oeuvres: [['Les Barricades mystérieuses', 'partition', 'Clavecin ou piano']] },
    { nom: 'Purcell', prenom: 'Henry', dates: '1659-1695', oeuvres: [['Didon et Énée', 'video', 'Opéra']] },
    { nom: 'Albéniz', prenom: 'Isaac', dates: '1860-1909', oeuvres: [['Asturias (transcription pour guitare)', 'partition', 'Guitare']] },
    { nom: 'Tárrega', prenom: 'Francisco', dates: '1852-1909', oeuvres: [['Recuerdos de la Alhambra', 'partition', 'Guitare']] },
    { nom: 'Weber', prenom: 'Carl Maria von', dates: '1786-1826', oeuvres: [['Concertino pour clarinette, op. 26', 'partition', 'Clarinette et piano']] },
    { nom: 'Arban', prenom: 'Jean-Baptiste', dates: '1825-1889', oeuvres: [['Grande méthode complète de cornet à pistons et de saxhorn', 'methode', 'Trompette']] },
    { nom: 'Klosé', prenom: 'Hyacinthe', dates: '1808-1880', oeuvres: [['Méthode complète de clarinette', 'methode', 'Clarinette']] },
  ];
  const OUVRAGES: [string, string, string?][] = [
    ['Méthode de harpe celtique, volume 1', 'methode', 'Harpe'], ['Apprendre à improviser', 'methode', 'Tous instruments'],
    ['Le piano, histoire d’un instrument', 'livre'], ['Guide de l’orchestre symphonique', 'livre'],
    ['La musique baroque expliquée aux enfants', 'livre'], ['Grands airs d’opéra', 'enregistrement', 'Voix et orchestre'],
    ['Jazz : les standards incontournables', 'partition', 'Instruments en ut'], ['Chansons pour la chorale', 'partition', 'Chœur d’enfants'],
  ];
  const artistes = new Map((await q<{ nom: string; id: string }>(`select nom, id from ressources.artiste`)).map((x) => [x.nom, x.id]));
  let media = await dernier(`select max(substring(code_barres from '^MED([0-9]+)$')::int) n from ressources.exemplaire`);
  let cote = await dernier(`select count(*)::int n from ressources.notice_media`);
  const lecteurs = eleves.map((e) => e.personne_id);
  const notice = async (titre: string, type: string, formation?: string) => {
    const id = await ins('ressources.notice_media', {
      type, titre, formation, editeur: type === 'enregistrement' || type === 'video' ? 'Label de démonstration' : 'Éditions de démonstration',
      annee_edition: entier(1990, AUJ.getUTCFullYear() - 1), cote: `${type.slice(0, 3).toUpperCase()}-${String(++cote).padStart(3, '0')}`,
      niveau: type === 'partition' || type === 'methode' ? choisir(['1er cycle', '2e cycle', '3e cycle']) : undefined,
    });
    resume.notices++;
    for (let k = 0; k < entier(1, 3); k++) {
      const exemplaire = await ins('ressources.exemplaire', {
        notice_media_id: id, site_id: site, code_barres: `MED${String(++media).padStart(6, '0')}`, etat: proba(0.1) ? 'abime' : 'disponible',
      });
      // Historique d'emprunts : un emprunt rendu, parfois suivi d'un emprunt en cours (21 jours).
      if (!lecteurs.length || !proba(0.55)) continue;
      const debut1 = plus(AUJ, -entier(30, 90));
      const retour1 = plus(debut1, entier(7, 25));
      await ins('ressources.emprunt_media', { exemplaire_id: exemplaire, emprunteur_id: choisir(lecteurs), date_emprunt: iso(debut1), date_retour_prevue: iso(plus(debut1, 21)), date_retour: iso(retour1), relances: retour1 > plus(debut1, 21) ? 1 : 0 });
      if (proba(0.4)) {
        const debut2 = plus(AUJ, -entier(2, 25));
        if (debut2 > retour1) await ins('ressources.emprunt_media', { exemplaire_id: exemplaire, emprunteur_id: choisir(lecteurs), date_emprunt: iso(debut2), date_retour_prevue: iso(plus(debut2, 21)), relances: plus(debut2, 21) < AUJ ? 1 : 0 });
      }
    }
    return id;
  };
  for (const a of ARTISTES) {
    const artiste = artistes.get(a.nom) ?? (await ins('ressources.artiste', { nom: a.nom, prenom: a.prenom, dates: a.dates }));
    for (const [titre, type, formation] of a.oeuvres) {
      const n = await notice(titre, type, formation);
      await ins('ressources.notice_artiste', { notice_media_id: n, artiste_id: artiste, role: type === 'methode' ? 'auteur' : 'compositeur' });
    }
  }
  for (const [titre, type, formation] of OUVRAGES) await notice(titre, type, formation);
  return resume;
}


/** Résumé lisible du complément. */
export function afficherResume(r: Resume) {
  console.log(`\nConflits d'élèves réparés : ${r.conflitsRepares.length}${r.conflitsRestants.length ? `, restants : ${r.conflitsRestants.length}` : ''}`);
  for (const x of r.conflitsRepares) console.log(`  ✓ ${x}`);
  for (const x of r.conflitsRestants) console.log(`  ✗ ${x}`);
  console.log(`Nouveaux cours (${r.nouveauxCours.length}), à partir de la prochaine période :`);
  for (const x of r.nouveauxCours) console.log(`  + ${x}`);
  if (r.seancesEvitees) console.log(`  (${r.seancesEvitees} séance(s) non créée(s) : salle déjà prise par un événement ce jour-là)`);
  console.log(`Matériel ajouté : ${r.materiel} articles ; médiathèque : ${r.notices} notices.`);
}

// --- Lancement direct ----------------------------------------------------------------------------

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      nom: { type: 'string', default: 'Conservatoire de démonstration' },
      graine: { type: 'string', default: '2027' },
      test: { type: 'boolean', default: false },
      'reparer-seulement': { type: 'boolean', default: false },
    },
  });
  semer(Number(values.graine));
  const { client, url } = connecter(values.test);
  try {
    await client.connect();
    const org = (await client.query('select id from authentification.lister_organisations() where lower(nom) = lower($1)', [values.nom])).rows[0]?.id as string | undefined;
    if (!org) throw new Error(`Aucun établissement « ${values.nom} » dans ${url.pathname.slice(1)}.`);
    await client.query('begin');
    await client.query(`set local timezone = 'Europe/Paris'`);
    await travaillerDans(org);
    const resume = await completer(client, { reparerSeulement: values['reparer-seulement'] });
    await client.query('commit');
    console.log(`${values['reparer-seulement'] ? 'Réparation appliquée' : 'Complément appliqué'} à « ${values.nom} » (${url.pathname.slice(1)}).`);
    afficherResume(resume);
    console.log('\nLignes ajoutées :');
    afficherComptes();
  } catch (erreur) {
    await client.query('rollback').catch(() => undefined);
    console.error(`\nÉchec, rien n'a été écrit : ${erreur instanceof Error ? erreur.message : String(erreur)}`);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}
