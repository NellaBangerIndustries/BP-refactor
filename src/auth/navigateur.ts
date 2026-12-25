/** « Firefox sur Windows » : de quoi reconnaître ses appareils, sans garder l'en-tête complet ni l'adresse IP. */
export function decrireNavigateur(agent: string | undefined): string {
  const a = agent ?? '';
  const trouver = (paires: [RegExp, string][]) => paires.find(([re]) => re.test(a))?.[1];
  const nom = trouver([[/Edg\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox\//, 'Firefox'], [/Chrome\//, 'Chrome'], [/Safari\//, 'Safari']]);
  const systeme = trouver([[/Windows/, 'Windows'], [/Android/, 'Android'], [/iPhone|iPad/, 'iOS'], [/Mac OS X/, 'macOS'], [/Linux/, 'Linux']]);
  return nom ? `${nom}${systeme ? ` sur ${systeme}` : ''}` : 'Appareil inconnu';
}
