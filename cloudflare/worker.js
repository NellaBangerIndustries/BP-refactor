// Adresse publique gratuite sur Cloudflare (https://scolarite.<compte>.workers.dev) :
// ce Worker relaie chaque requête vers l'API hébergée sur Render (variable ORIGINE).
// Il ne fait que transmettre : très loin des limites de l'offre Workers gratuite.
//
// Cookie de session : posé sans Domain, il reste attaché à l'adresse workers.dev.
// Écritures (CSRF) : le navigateur envoie Sec-Fetch-Site: same-origin, que l'API accepte.

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cible = new URL(url.pathname + url.search, env.ORIGINE);
    // Même méthode, en-têtes et corps ; l'hôte devient celui de Render (qui en a besoin pour router).
    const transmise = new Request(cible, request);
    transmise.headers.set('x-forwarded-host', url.host);
    transmise.headers.set('x-forwarded-proto', 'https');
    try {
      // Redirections renvoyées telles quelles au navigateur, sans être suivies ici.
      return await fetch(transmise, { redirect: 'manual' });
    } catch {
      return new Response(
        'Le serveur de l’application ne répond pas pour le moment (il se réveille peut-être). Réessayez dans une minute.',
        { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } },
      );
    }
  },
};
