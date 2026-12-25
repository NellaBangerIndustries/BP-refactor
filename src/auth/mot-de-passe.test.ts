import { defautMotDePasse } from './mot-de-passe.js';

describe('defautMotDePasse', () => {
  it('accepte une phrase de passe, espaces compris', () => {
    expect(defautMotDePasse('trois violons au fond du couloir', 'lea@exemple.fr')).toBeNull();
    expect(defautMotDePasse('mot-de-passe-super-admin')).toBeNull();
  });
  it.each(['court', 'aaaaaaaaaaaaaaa', 'MotDePasse123!', 'password2026!', 'lea.martin-2026-x'])('refuse « %s »', (mdp) => {
    expect(defautMotDePasse(mdp, 'lea.martin@exemple.fr')).not.toBeNull();
  });
});
