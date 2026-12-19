import { Injectable, OnApplicationBootstrap, ServiceUnavailableException } from '@nestjs/common';
import type { BotReply } from './integration.schema';
import { telegramCommands } from './telegram-commands';

@Injectable()
export class TelegramClient implements OnApplicationBootstrap {
  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'production' && this.available()) {
      // Keep startup independent of Telegram when the host wakes from sleep.
      void this.publishCommands('');
      void this.publishCommands('en');
    }
  }

  private async publishCommands(language: '' | 'en') {
    try {
      const response = await fetch(
        `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/setMyCommands`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scope: { type: 'all_private_chats' },
            language_code: language,
            commands: telegramCommands(language === 'en'),
          }),
          signal: AbortSignal.timeout(10000),
          redirect: 'error',
        },
      );
      const body = (await response.json()) as { ok?: boolean; result?: boolean };
      if (!response.ok || body.ok !== true || body.result !== true) {
        throw new Error('Telegram rejected the command menu.');
      }
    } catch {
      console.warn(
        `Telegram command menu sync failed (${language || 'default'}). Will retry on next startup.`,
      );
    }
  }

  available() {
    return Boolean(
      process.env.TELEGRAM_BOT_TOKEN &&
      /^[A-Za-z0-9_]{5,32}$/.test(process.env.TELEGRAM_BOT_USERNAME || '') &&
      /^[A-Za-z0-9_-]{32,256}$/.test(process.env.TELEGRAM_WEBHOOK_SECRET || ''),
    );
  }

  async acknowledge(callbackId: string) {
    try {
      await fetch(
        `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/answerCallbackQuery`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ callback_query_id: callbackId }),
          signal: AbortSignal.timeout(5000),
          redirect: 'error',
        },
      );
    } catch {
      // A callback can expire while a sleeping host starts; the durable operation still runs.
    }
  }

  async send(reply: BotReply) {
    let success = false;
    if (this.available()) {
      try {
        const response = await fetch(
          `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: reply.chatId,
              text: reply.text,
              link_preview_options: { is_disabled: true },
              ...(reply.buttons ? { reply_markup: { inline_keyboard: reply.buttons } } : {}),
            }),
            signal: AbortSignal.timeout(15000),
            redirect: 'error',
          },
        );
        success = response.ok && ((await response.json()) as { ok?: boolean }).ok === true;
      } catch {
        success = false;
      }
    } else {
      throw new ServiceUnavailableException('Integrações não configuradas no servidor.');
    }
    if (!success) {
      throw new ServiceUnavailableException('Não foi possível responder no Telegram.');
    }
  }
}
