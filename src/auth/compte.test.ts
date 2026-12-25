import { aLaPermission, type Compte, decoderIdentifiant, encoderIdentifiant } from './compte.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';

describe('identifiant de session', () => {
  it('fait l’aller-retour pour les deux types de compte', () => {
    for (const identifiant of [
      { type: 'super_admin', id: ID },
      { type: 'utilisateur', organisationId: ORG, id: ID },
    ] as const) {
      expect(decoderIdentifiant(encoderIdentifiant(identifiant))).toEqual(identifiant);
    }
  });

  it('refuse tout ce qui n’est pas exactement au format attendu', () => {
    for (const valeur of ['', 'sa:', `sa:${ID}x`, `u:${ORG}`, `u:${ORG}:${ID}:extra`, `x:${ID}`, 'sa:../../etc']) {
      expect(decoderIdentifiant(valeur)).toBeNull();
    }
  });
});

describe('aLaPermission', () => {
  const utilisateur: Compte = {
    type: 'utilisateur',
    id: ID,
    email: 'a@b.fr',
    organisation: { id: ORG, nom: 'Org' },
    permissions: ['personnes.lire'],
    personnel: true,
    personneId: null,
    eleve: false,
  };
  const superAdmin: Compte = { type: 'super_admin', id: ID, email: 'a@b.fr', nom: 'SA', organisation: null };

  it('suit les permissions des rôles pour un utilisateur', () => {
    expect(aLaPermission(utilisateur, 'personnes.lire')).toBe(true);
    expect(aLaPermission(utilisateur, 'administration')).toBe(false);
  });

  it('accorde tout au super administrateur, rien à un visiteur', () => {
    expect(aLaPermission(superAdmin, 'administration')).toBe(true);
    expect(aLaPermission(null, 'personnes.lire')).toBe(false);
  });
});
