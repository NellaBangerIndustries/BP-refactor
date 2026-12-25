/**
 * Crée un super administrateur, ou réinitialise son mot de passe.
 *
 *   pnpm admin:creer --email admin@exemple.fr --nom "Admin"            (mot de passe demandé, masqué)
 *   pnpm admin:creer --email admin@exemple.fr --reinitialiser          (nouveau mot de passe)
 *   echo "motdepasse" | pnpm admin:creer --email ...                   (mot de passe lu sur l'entrée)
 *
 * Passe par DATABASE_ADMIN_URL (propriétaire des tables) : l'API, elle, n'a pas le droit
 * de créer de compte plateforme.
 */
import 'dotenv/config';
import { PasswordHasher } from '@nestjs/authentication';
import { parseArgs } from 'node:util';
import pg from 'pg';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function lireMotDePasseMasque(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let saisie = '';
    const fin = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', surTouche);
      process.stdout.write('\n');
    };
    const surTouche = (touches: string) => {
      for (const c of touches) {
        if (c === '\r' || c === '\n') {
          fin();
          return resolve(saisie);
        }
        if (c === '\u0003') {
          fin();
          return reject(new Error('Annulé.'));
        }
        if (c === '\u007f' || c === '\b') saisie = saisie.slice(0, -1);
        else if (c >= ' ') saisie += c;
      }
    };
    stdin.on('data', surTouche);
  });
}

async function lireEntree(): Promise<string> {
  let texte = '';
  for await (const morceau of process.stdin) texte += String(morceau);
  return texte.split(/\r?\n/)[0] ?? '';
}

async function motDePasse(): Promise<string> {
  if (!process.stdin.isTTY) return lireEntree();
  const premier = await lireMotDePasseMasque('Mot de passe (12 caractères minimum) : ');
  const second = await lireMotDePasseMasque('Confirmation : ');
  if (premier !== second) throw new Error('Les deux saisies diffèrent.');
  return premier;
}

async function main() {
  const { values } = parseArgs({
    options: {
      email: { type: 'string' },
      nom: { type: 'string', default: 'Super administrateur' },
      reinitialiser: { type: 'boolean', default: false },
    },
  });
  const email = values.email?.trim() ?? '';
  if (!EMAIL_RE.test(email)) throw new Error('Indiquez --email avec une adresse valide.');
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url) throw new Error('DATABASE_ADMIN_URL absente (voir .env.example).');

  const mdp = await motDePasse();
  if (mdp.length < 12 || mdp.length > 128) throw new Error('Le mot de passe doit faire entre 12 et 128 caractères.');
  const hash = await new PasswordHasher().hash(mdp);

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const existant = await client.query<{ id: string }>(
      'select id from authentification.super_administrateur where lower(email) = lower($1)',
      [email],
    );
    if (existant.rows[0]) {
      if (!values.reinitialiser) {
        throw new Error(`${email} existe déjà. Ajoutez --reinitialiser pour changer son mot de passe.`);
      }
      await client.query(
        'update authentification.super_administrateur set mot_de_passe_hash = $2, actif = true where id = $1',
        [existant.rows[0].id, hash],
      );
      // Un nouveau mot de passe ferme les sessions ouvertes avec l'ancien.
      await client.query('delete from authentification.session where compte = $1', [`sa:${existant.rows[0].id}`]);
      console.log(`Mot de passe de ${email} réinitialisé, sessions fermées.`);
    } else {
      await client.query(
        'insert into authentification.super_administrateur (email, nom, mot_de_passe_hash) values ($1, $2, $3)',
        [email, values.nom, hash],
      );
      console.log(`Super administrateur ${email} créé.`);
    }
  } finally {
    await client.end();
  }
}

try {
  await main();
} catch (err) {
  console.error(`Erreur : ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
