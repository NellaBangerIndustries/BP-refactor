import type { NextFunction, Request, Response } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PAGES: Record<string, string> = {
  '/': 'application.html',
  '/connexion': 'connexion.html',
  '/mot-de-passe-oublie': 'mot-de-passe-oublie.html',
  '/reinitialiser': 'reinitialiser.html',
  '/confirmer-email': 'confirmer-email.html',
  '/confidentialite': 'confidentialite.html',
};

/** Réglages d'affichage, gardés dans le navigateur ; la première valeur est celle par défaut. */
const REGLAGES = {
  interface: ['moderne', 'classique'],
  theme: ['auto', 'clair', 'sombre'],
  taille: ['normale', 'grande'],
} as const;

/** Lit les cookies de réglage : seule une valeur de la liste est retenue, rien d'autre n'entre dans la page. */
export function lireReglages(cookie: string | undefined): Record<keyof typeof REGLAGES, string> {
  const recus = new Map((cookie ?? '').split(';').map((c) => c.trim().split('=') as [string, string]));
  const choisir = (nom: keyof typeof REGLAGES) => (REGLAGES[nom] as readonly string[]).find((v) => v === recus.get(nom)) ?? REGLAGES[nom][0];
  return { interface: choisir('interface'), theme: choisir('theme'), taille: choisir('taille') };
}

/**
 * Pages HTML : le serveur y inscrit l'interface choisie (moderne ou classique), le thème et la
 * taille du texte, pour qu'elles s'affichent directement comme il faut.
 */
export function servirPages(dossier: string) {
  const modeles = new Map<string, string>();
  const modele = (fichier: string) => {
    const connu = modeles.get(fichier);
    if (connu) return connu;
    const html = readFileSync(join(dossier, fichier), 'utf8');
    if (process.env.NODE_ENV === 'production') modeles.set(fichier, html);
    return html;
  };
  return (req: Request, res: Response, next: NextFunction) => {
    const fichier = Object.hasOwn(PAGES, req.path) ? PAGES[req.path] : undefined;
    if (!fichier || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
    const r = lireReglages(req.headers.cookie);
    const html = modele(fichier)
      .replace('<html lang="fr">', `<html lang="fr" data-interface="${r.interface}" data-theme="${r.theme}" data-taille="${r.taille}">`)
      .replace('/styles/moderne.css', `/styles/${r.interface}.css`);
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(html);
  };
}
