import { valeursPermises } from './gestion.service.js';

describe('valeursPermises', () => {
  it('lit les valeurs d’un CHECK « colonne in (...) » tel que PostgreSQL l’écrit', () => {
    expect(valeursPermises("CHECK ((civilite = ANY (ARRAY['M'::text, 'Mme'::text, 'Mx'::text])))")).toEqual(['M', 'Mme', 'Mx']);
    expect(valeursPermises("CHECK ((lien = ANY (ARRAY['l''autre'::text])))")).toEqual(["l'autre"]);
  });

  it('ignore les autres formes de contrainte', () => {
    expect(valeursPermises('CHECK (((jour_semaine >= 1) AND (jour_semaine <= 7)))')).toBeNull();
    expect(valeursPermises("CHECK (((type <> 'cours'::text) OR (cours_id IS NOT NULL)))")).toBeNull();
    expect(valeursPermises(null)).toBeNull();
  });
});
