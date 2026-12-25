import { Controller, Get } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

@Controller('sante')
export class SanteController {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  /** Répond si l'API tourne et joint la base. */
  @Public()
  @Get()
  async verifier() {
    await this.db.execute(sql`select 1`);
    return { statut: 'ok' };
  }
}
