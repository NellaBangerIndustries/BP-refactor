/** Compte d'un foyer, en centimes (pas d'arrondi flottant sur l'argent). */
export interface FactureLue {
  id: string;
  numero: string | null;
  type: 'facture' | 'avoir';
  statut: 'brouillon' | 'emise';
  annee: string | null;
  emission: string | null;
  limite: string | null;
  total: number;
  /** Avoirs émis sur cette facture, et règlements (non annulés) qui lui sont affectés. */
  avoirs: number;
  regle: number;
  echeances: { date: string; montant: number }[];
}

/**
 * Reste à payer d'une facture émise, part déjà exigible et prochaine échéance.
 * Avoirs et règlements couvrent les échéances de la plus ancienne à la plus récente.
 */
export function situationFacture(f: FactureLue, aujourdhui: string) {
  if (f.type !== 'facture' || f.statut !== 'emise') return { reste: 0, retard: 0, prochaine: null };
  const reste = Math.max(0, f.total - f.avoirs - f.regle);
  let couvert = f.avoirs + f.regle;
  let retard = 0;
  let prochaine: { date: string; montant: number } | null = null;
  const echeances = f.echeances.length ? f.echeances : f.limite ? [{ date: f.limite, montant: f.total }] : [];
  for (const e of [...echeances].sort((a, b) => a.date.localeCompare(b.date))) {
    const du = Math.max(0, e.montant - couvert);
    couvert = Math.max(0, couvert - e.montant);
    if (!du) continue;
    if (e.date < aujourdhui) retard += du;
    else prochaine ??= { date: e.date, montant: du };
  }
  return { reste, retard: Math.min(retard, reste), prochaine };
}

/**
 * Totaux du foyer, toutes années. `avance` : règlements reçus mais pas encore affectés à une facture.
 * `tropPercu` : factures payées puis corrigées par un avoir, l'établissement doit cette somme au foyer.
 */
export function compteFoyer(lues: FactureLue[], avance: number, aujourdhui: string) {
  const factures = lues.map(({ echeances: _echeances, ...f }) => ({ ...f, ...situationFacture({ ...f, echeances: _echeances }, aujourdhui) }));
  const emises = factures.filter((f) => f.type === 'facture' && f.statut === 'emise');
  const somme = (cle: 'total' | 'avoirs' | 'regle' | 'reste' | 'retard') => emises.reduce((s, f) => s + f[cle], 0);
  const prochaine = emises.map((f) => f.prochaine).filter((e) => e !== null).sort((a, b) => a.date.localeCompare(b.date))[0] ?? null;
  const tropPercu = emises.reduce((s, f) => s + Math.max(0, f.avoirs + f.regle - f.total), 0);
  return { facture: somme('total'), avoirs: somme('avoirs'), regle: somme('regle'), reste: somme('reste'), retard: somme('retard'), avance, tropPercu, prochaine, factures };
}
