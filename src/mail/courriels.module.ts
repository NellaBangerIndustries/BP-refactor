import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileMailTransport, MailModule, SmtpTransport } from '@nestjs/mail';
import { CourrielsService } from './courriels.service.js';

@Module({
  imports: [
    MailModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const url = config.get<string>('SMTP_URL');
        return {
          // Sans SMTP_URL (jamais en production, voir configuration.ts) : un fichier .eml par message dans var/mail.
          transport: url ? new SmtpTransport({ url }) : new FileMailTransport({ directory: 'var/mail' }),
          from: config.getOrThrow<string>('MAIL_FROM'),
        };
      },
    }),
  ],
  providers: [CourrielsService],
  exports: [CourrielsService],
})
export class CourrielsModule {}
