import { compteFoyer, type FactureLue, situationFacture } from '../src/dossiers/compte-foyer.js';
import { dureeHebdo } from '../public/js/planning/calculs.js';

const facture = (plus: Partial<FactureLue> = {}): FactureLue => ({
  id: 'f', numero: 'F1', type: 'facture', statut: 'emise', annee: null, emission: '2026-10-01', limite: null, total: 30000, avoirs: 0, regle: 0,
  echeances: [{ date: '2026-10-15', montant: 10000 }, { date: '2026-12-15', montant: 10000 }, { date: '2027-02-15', montant: 10000 }], ...plus,
});
const JOUR = '2026-12-30';

describe('Compte d’un foyer', () => {
  it('distingue ce qui est en retard de ce qui reste à venir', () => {
    expect(situationFacture(facture({ regle: 10000 }), JOUR)).toEqual({ reste: 20000, retard: 10000, prochaine: { date: '2027-02-15', montant: 10000 } });
    expect(situationFacture(facture({ regle: 25000 }), JOUR)).toEqual({ reste: 5000, retard: 0, prochaine: { date: '2027-02-15', montant: 5000 } });
  });

  it('déduit les avoirs du reste à payer', () => {
    expect(situationFacture(facture({ regle: 15000, avoirs: 15000 }), JOUR)).toEqual({ reste: 0, retard: 0, prochaine: null });
  });

  it('signale ce que l’établissement doit au foyer : facture payée puis corrigée par un avoir', () => {
    expect(compteFoyer([facture({ regle: 30000, avoirs: 21000 }), facture()], 0, JOUR)).toMatchObject({ reste: 30000, tropPercu: 21000 });
  });

  it('une échéance du jour n’est pas en retard ; sans échéancier, la date limite fait foi', () => {
    expect(situationFacture(facture({ echeances: [], limite: JOUR }), JOUR)).toMatchObject({ retard: 0, prochaine: { date: JOUR } });
    expect(situationFacture(facture({ echeances: [], limite: '2026-12-29' }), JOUR)).toMatchObject({ retard: 30000, prochaine: null });
  });

  it('ne compte ni les brouillons ni les avoirs comme des factures', () => {
    const c = compteFoyer([facture({ regle: 10000, avoirs: 5000 }), facture({ statut: 'brouillon' }), facture({ type: 'avoir', total: 5000 })], 2000, JOUR);
    expect(c).toMatchObject({ facture: 30000, avoirs: 5000, regle: 10000, reste: 15000, retard: 5000, avance: 2000 });
    expect(c.factures).toHaveLength(3);
  });
});

it('compte les heures de cours d’un professeur, cours sans horaire à part', () => {
  expect(dureeHebdo([{ debut: '16:30', fin: '20:00' }, { debut: '09:00', fin: '09:45' }, { debut: null, fin: null }])).toEqual({ total: 255, inconnus: 1 });
});
