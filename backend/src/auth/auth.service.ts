import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  randomBytes,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual,
  createHash,
} from 'node:crypto';
import { promisify } from 'node:util';
import type { Request } from 'express';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { DatabaseService } from '../database/database.service';
import type { Language } from '../common/language';
import type { Currency } from '../common/currency';

const scrypt = promisify(scryptCallback);
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class AuthService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async hashPassword(password: string) {
    const salt = randomBytes(16).toString('hex');
    const derived = (await scrypt(password, salt, 64)) as Buffer;
    return `${salt}:${derived.toString('hex')}`;
  }

  async register(name: string, email: string, password: string, language: Language = 'pt-BR') {
    const id = randomUUID();
    const passwordHash = await this.hashPassword(password);
    await this.database.query(
      'INSERT INTO users(id,email,name,password_hash,language) VALUES($1,$2,$3,$4,$5)',
      [id, email, name, passwordHash, language],
    );
    return this.createSession({ id, email, name, language, currency: 'BRL' });
  }

  async login(email: string, password: string) {
    const users = await this.database.query(
      'SELECT id,email,name,password_hash,language,currency FROM users WHERE email=$1',
      [email],
    );
    const user = users[0];
    const stored = user ? String(user.password_hash) : `${'0'.repeat(32)}:${'0'.repeat(128)}`;
    const [salt, expected] = stored.split(':');
    const actual = (await scrypt(password, salt, 64)) as Buffer;
    let result;
    if (user && timingSafeEqual(Buffer.from(expected, 'hex'), actual)) {
      result = await this.createSession({
        id: String(user.id),
        email: String(user.email),
        name: String(user.name),
        language: String(user.language),
        currency: String(user.currency),
      });
    } else {
      throw new UnauthorizedException('E-mail ou senha inválidos.');
    }
    return result;
  }

  private async createSession(user: {
    id: string;
    email: string;
    name: string;
    language: string;
    currency: string;
  }) {
    const token = randomBytes(32).toString('hex');
    await this.database.query('DELETE FROM sessions WHERE expires_at < NOW()');
    await this.database.query(
      "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '7 days')",
      [hashToken(token), user.id],
    );
    return { user, token };
  }

  requestUser(request: Request) {
    return this.findUser(request.cookies.finance_session, request.get('X-Expected-User'));
  }

  async findUser(token: string | undefined, expectedUserId?: string) {
    const users = await this.database.query(
      'SELECT u.id,u.email,u.name,u.language,u.currency FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>NOW()',
      [hashToken(token || '')],
    );
    let user: { id: string; name: string; email: string; language: string; currency: Currency };
    if (users[0] && (expectedUserId === undefined || users[0].id === expectedUserId)) {
      user = users[0] as typeof user;
    } else {
      throw new UnauthorizedException('Entre na sua conta para continuar.');
    }
    return user;
  }

  async updateLanguage(token: string | undefined, language: 'pt-BR' | 'en-US') {
    return this.updatePreferences(token, { language });
  }

  async updatePreferences(
    token: string | undefined,
    preferences: { language?: Language; currency?: Currency },
    expectedUserId?: string,
  ) {
    const user = await this.findUser(token, expectedUserId);
    const rows = await this.database.query(
      'UPDATE users SET language=COALESCE($1,language),currency=COALESCE($2,currency) WHERE id=$3 RETURNING id,name,email,language,currency',
      [preferences.language ?? null, preferences.currency ?? null, user.id],
    );
    return rows[0];
  }

  async logout(token: string, expectedUserId?: string) {
    if (expectedUserId !== undefined) {
      await this.findUser(token, expectedUserId);
    }
    await this.database.query('DELETE FROM sessions WHERE token_hash=$1', [hashToken(token)]);
  }

  async requestReset(email: string) {
    if (process.env.SMTP_HOST && process.env.SMTP_FROM) {
      setImmediate(() => {
        void this.deliverReset(email).catch(() => {
          console.warn('Password recovery email could not be sent.');
        });
      });
    } else {
      throw new ServiceUnavailableException('O envio de e-mail ainda não foi configurado.');
    }
    return {
      message:
        'Se o e-mail estiver cadastrado, confira sua caixa de entrada e a pasta de spam. Aguarde 10 minutos antes de pedir outro link.',
    };
  }

  private async deliverReset(email: string) {
    const token = randomBytes(32).toString('hex');
    const recipient = await this.database.transaction(async (database) => {
      const [user] = await database.query(
        'SELECT id,language FROM users WHERE email=$1 FOR UPDATE',
        [email],
      );
      let eligible;
      if (user) {
        const recent = await database.query(
          "SELECT 1 FROM password_resets WHERE user_id=$1 AND expires_at > NOW() + INTERVAL '20 minutes'",
          [user.id],
        );
        if (!recent.length) {
          await database.query('DELETE FROM password_resets WHERE user_id=$1 OR expires_at<NOW()', [
            user.id,
          ]);
          await database.query(
            "INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '30 minutes')",
            [hashToken(token), user.id],
          );
          eligible = user;
        }
      }
      return eligible;
    });
    if (recipient) {
      const transport = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_PORT === '465',
        requireTLS: process.env.NODE_ENV === 'production',
        disableFileAccess: true,
        disableUrlAccess: true,
        auth: process.env.SMTP_USER
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
          : undefined,
      });
      const origin = z.url().parse(process.env.APP_ORIGIN?.split(',')[0].trim());
      const resetUrl = new URL('/reset-password', origin);
      resetUrl.searchParams.set('token', token);
      await transport.sendMail({
        from: process.env.SMTP_FROM,
        to: email,
        subject:
          recipient.language === 'en-US'
            ? 'Password recovery — Finance Space'
            : 'Recuperação de senha — Finance Space',
        text:
          recipient.language === 'en-US'
            ? `Set a new password at ${resetUrl.toString()}\nThis link expires in 30 minutes.`
            : `Defina uma nova senha em ${resetUrl.toString()}\nO link expira em 30 minutos.`,
      });
    }
  }

  async resetPassword(token: string, password: string) {
    const passwordHash = await this.hashPassword(password);
    await this.database.transaction(async (database) => {
      const resets = await database.query(
        'DELETE FROM password_resets WHERE token_hash=$1 AND expires_at>NOW() RETURNING user_id',
        [hashToken(token)],
      );
      if (resets[0]) {
        await database.query('UPDATE users SET password_hash=$1 WHERE id=$2', [
          passwordHash,
          resets[0].user_id,
        ]);
        await database.query('DELETE FROM sessions WHERE user_id=$1', [resets[0].user_id]);
        await database.query('DELETE FROM password_resets WHERE user_id=$1', [resets[0].user_id]);
      } else {
        throw new BadRequestException('Link inválido ou expirado.');
      }
    });
    return { message: 'Senha alterada. Entre novamente.' };
  }
}
