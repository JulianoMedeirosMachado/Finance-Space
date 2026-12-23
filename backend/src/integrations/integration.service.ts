import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { hashToken } from '../auth/auth.service';
import { FinanceService } from '../finance/finance.service';
import { FinanceRecord } from '../finance/finance.schema';
import { AiCredential, AiService } from './ai.service';
import { IntegrationRepository, IntegrationSettings } from './integration.repository';
import { AiSettings, BotReply, TelegramUpdate } from './integration.schema';
import { translateMessage } from '../common/language';
import { readShortcut, readHelp, ReadRequest } from './telegram-request';
import { answerReadRequest } from './telegram-query';
import { SecretVault } from './secret-vault';
import { TelegramClient } from './telegram.client';
import {
  buildDrafts,
  confirmDrafts,
  draftReferences,
  messageDrafts,
  saveDrafts,
  type StoredDraft,
} from './telegram-drafts';
import { confirmedDraftMessage, draftReply } from './telegram-draft-preview';
import { TelegramContext } from './telegram-context';

@Injectable()
export class IntegrationService {
  readonly vault = new SecretVault();
  constructor(
    @Inject(IntegrationRepository) readonly repository: IntegrationRepository,
    @Inject(AiService) private readonly ai: AiService,
    @Inject(FinanceService) private readonly finance: FinanceService,
    @Inject(TelegramClient) private readonly telegram: TelegramClient,
  ) {}

  async status(userId: string) {
    const settings = await this.repository.settings(userId);
    const pending =
      settings?.candidate_id &&
      settings.link_expires_at &&
      new Date(settings.link_expires_at).getTime() > Date.now();
    return {
      aiAvailable: this.vault.available(),
      telegramAvailable: this.telegram.available(),
      provider: settings?.provider || 'deepseek',
      model: settings?.model || '',
      openRouterZdr: Boolean(settings?.openrouter_zdr),
      hasKey: Boolean(settings?.encrypted_key),
      insightsEnabled: Boolean(settings?.insights_enabled),
      telegram: settings?.telegram_user_id
        ? { id: settings.telegram_user_id, name: settings.telegram_name }
        : null,
      candidate: pending ? { id: settings.candidate_id, name: settings.candidate_name } : null,
    };
  }

  async saveAi(userId: string, input: AiSettings) {
    const stored = await this.repository.settings(userId);
    let encrypted: string;
    if (input.apiKey) {
      encrypted = this.vault.encrypt(input.apiKey, userId);
    } else if (stored?.encrypted_key && stored.provider === input.provider) {
      encrypted = stored.encrypted_key;
    } else {
      throw new BadRequestException('Informe a chave de API do provedor selecionado.');
    }
    await this.repository.saveAi(userId, input, encrypted);
    return this.status(userId);
  }

  private credential(settings: IntegrationSettings) {
    let credential: AiCredential;
    if (settings.provider && settings.model && settings.encrypted_key) {
      credential = {
        provider: settings.provider,
        model: settings.model,
        openRouterZdr: settings.openrouter_zdr,
        apiKey: this.vault.decrypt(settings.encrypted_key, settings.user_id),
      };
    } else {
      throw new BadRequestException('Configure sua IA no site antes de usar o bot.');
    }
    return credential;
  }

  async prepareAiCall(userId: string, insightsVersion?: number) {
    const settings = await this.repository.settings(userId);
    let credential: AiCredential;
    if (
      settings &&
      (insightsVersion === undefined ||
        (settings.insights_enabled && settings.insights_version === insightsVersion))
    ) {
      credential = this.credential(settings);
      await this.reserveAiCall(userId);
    } else {
      throw new BadRequestException(
        'Confira sua chave e a autorização dos insights na Integração IA.',
      );
    }
    return credential;
  }

  async setInsightsEnabled(userId: string, enabled: boolean) {
    await this.repository.database.forUser(userId, async (database) => {
      await database.query('SELECT user_id FROM integration_settings WHERE user_id=$1 FOR UPDATE', [
        userId,
      ]);
      const settings = await this.repository.settings(userId, database);
      if (!enabled || (settings?.encrypted_key && this.vault.available())) {
        await database.query(
          `INSERT INTO integration_settings(user_id,insights_enabled,insights_version) VALUES($1,$2,1)
          ON CONFLICT(user_id) DO UPDATE SET insights_enabled=$2,insights_version=integration_settings.insights_version+1`,
          [userId, enabled],
        );
      } else {
        throw new BadRequestException('Salve uma chave de IA antes de habilitar os insights.');
      }
    });
    return this.status(userId);
  }

  async testAi(userId: string) {
    const settings = await this.repository.settings(userId);
    let result: { success: boolean };
    if (settings) {
      await this.reserveAiCall(userId);
      result = await this.ai.test(this.credential(settings));
    } else {
      throw new BadRequestException('Configure sua IA no site antes de usar o bot.');
    }
    return result;
  }

  private async reserveAiCall(userId: string, binding?: { actorId: string; version: number }) {
    const permitted = await this.repository.database.forUser(userId, (database) =>
      database.query(
        `UPDATE integration_settings
      SET ai_last_at=NOW(),ai_day=CURRENT_DATE,ai_count=CASE WHEN ai_day=CURRENT_DATE THEN ai_count+1 ELSE 1 END
      WHERE user_id=$1 AND (ai_last_at IS NULL OR ai_last_at<NOW()-INTERVAL '10 seconds')
      AND ($2::text IS NULL OR (telegram_user_id=$2 AND telegram_link_version=$3))
      AND (ai_day IS NULL OR ai_day<>CURRENT_DATE OR ai_count<100) RETURNING user_id`,
        [userId, binding?.actorId ?? null, binding?.version ?? null],
      ),
    );
    if (permitted.length === 0) {
      throw new BadRequestException('Limite da IA atingido. Aguarde e tente novamente.');
    }
  }

  async startLink(userId: string) {
    const token = randomBytes(24).toString('base64url');
    if (this.telegram.available()) {
      await this.repository.database.forUser(userId, async (database) => {
        const settings = await this.repository.settings(userId, database);
        if (!settings?.telegram_user_id) {
          await database.query(
            `INSERT INTO integration_settings(user_id,link_hash,link_expires_at) VALUES($1,$2,NOW()+INTERVAL '10 minutes')
        ON CONFLICT(user_id) DO UPDATE SET link_hash=$2,link_expires_at=NOW()+INTERVAL '10 minutes',candidate_id=NULL,candidate_name=NULL`,
            [userId, hashToken(token)],
          );
        } else {
          throw new ConflictException('Desconecte o Telegram atual antes de vincular outro.');
        }
      });
    } else {
      throw new ServiceUnavailableException('Integrações não configuradas no servidor.');
    }
    return { url: `https://t.me/${process.env.TELEGRAM_BOT_USERNAME}?start=${token}` };
  }

  async confirmLink(userId: string, candidateId: string) {
    await this.repository.database.forUser(userId, async (database) => {
      const changed = await database.query(
        `UPDATE integration_settings SET telegram_user_id=candidate_id,telegram_name=candidate_name,telegram_link_version=telegram_link_version+1,
        link_hash=NULL,link_expires_at=NULL,candidate_id=NULL,candidate_name=NULL
        WHERE user_id=$1 AND candidate_id=$2 AND link_expires_at>NOW() AND telegram_user_id IS NULL RETURNING user_id`,
        [userId, candidateId],
      );
      if (changed.length === 0) {
        throw new BadRequestException('Vínculo inválido ou expirado. Gere um novo link.');
      }
    });
    return this.status(userId);
  }

  async handle(
    update: TelegramUpdate,
    receivedContext?: TelegramContext,
  ): Promise<BotReply | null> {
    const context = receivedContext ?? (await this.repository.telegramContext(update));
    const message = update.message || update.callback_query?.message;
    const actor = update.callback_query?.from || update.message?.from;
    let reply: BotReply | null = null;
    if (
      message?.chat.type === 'private' &&
      actor &&
      !actor.is_bot &&
      String(message.chat.id) === String(actor.id) &&
      context?.actorId === String(actor.id)
    ) {
      const chatId = String(actor.id);
      const text = update.message?.text || '';
      const start = /^\/start ([A-Za-z0-9_-]{32})$/.exec(text);
      if (start && context.ownerId && context.linkHash === hashToken(start[1])) {
        const linked = await this.repository.database.query(
          `UPDATE integration_settings SET candidate_id=$2,candidate_name=$3
          WHERE link_hash=$1 AND link_expires_at>NOW() AND telegram_user_id IS NULL
          AND user_id=$4 AND telegram_link_version=$5
          AND (candidate_id IS NULL OR candidate_id=$2) RETURNING user_id`,
          [
            context.linkHash,
            chatId,
            actor.first_name || chatId,
            context.ownerId,
            context.bindingVersion,
          ],
        );
        reply = {
          chatId,
          text: linked.length
            ? 'Volte ao Finance Space para confirmar este vínculo. / Return to Finance Space to confirm this connection.'
            : 'Link inválido ou expirado. / Invalid or expired link.',
        };
      } else {
        const rows = await this.repository.database.query<
          IntegrationSettings & { language: string }
        >(
          `SELECT i.*,u.language,u.currency FROM integration_settings i JOIN users u ON u.id=i.user_id
          WHERE i.telegram_user_id=$1 AND i.user_id=$2 AND i.telegram_link_version=$3`,
          [chatId, context.linkHash ? null : context.ownerId, context.bindingVersion],
        );
        if (rows[0]) {
          const settings = rows[0];
          const english = settings.language === 'en-US';
          try {
            const shortcut =
              text.length <= 1500 && text.trimStart().startsWith('/')
                ? readShortcut(text)
                : undefined;
            if (update.callback_query) {
              reply = await this.handleCallback(
                settings,
                update.callback_query.data || '',
                english,
              );
            } else if (text === '/disconnect') {
              const disconnected = await this.repository.disconnect(
                settings.user_id,
                settings.telegram_link_version,
              );
              reply = disconnected
                ? {
                    chatId,
                    text: english ? 'Telegram disconnected.' : 'Telegram desconectado.',
                  }
                : null;
            } else if (shortcut) {
              reply = await this.readReply(settings, shortcut, text, english);
            } else if (text.trimStart().startsWith('/') || !text.trim() || text.length > 1500) {
              reply = {
                chatId,
                text: english
                  ? 'For each entry, send: item, amount, account/card, and optionally date, reporting month, category and a registered responsible person for expenses. Subscription: "Streaming 30 monthly on ML, day 10" (monthly planned schedule). Income: "Received 20 for a sale into Checking" (account required, no card). Monthly income: "Salary 3000 monthly into Checking, day 5" (planned). Installments: total and count, or explicitly each installment amount. Shared purchase: Gas 150, me, ParticipantA and ParticipantB on ML in 3 installments; ParticipantA pays 50%. Without percentages the split is equal; unspecified participants share the remainder. Check every share in the preview before confirming. /disconnect unlinks this account. Text only; no transfers or reimbursements.'
                  : 'Para cada lançamento, envie: item, valor, conta/cartão e, se quiser, data, competência, categoria e responsável cadastrado para despesas. Assinatura: "Streaming 30 mensal no ML, dia 10" (previsão mensal). Receita: "Receita de 20 pela venda na conta Corrente" (precisa de conta, sem cartão). Receita mensal: "Salário 3000 todo mês na conta Corrente, dia 5" (previsão). Parcelamento: total e quantidade ou o valor explícito de cada parcela. Compra dividida: gas 150, eu, ParticipantA e ParticipantB no ML em 3x; ParticipantA paga 50%. Sem percentuais a divisão é igual; os demais dividem o restante. Confira todas as partes na prévia antes de confirmar. /disconnect desvincula esta conta. Somente texto; sem transferências ou reembolsos.',
              };
              reply.text += english
                ? '\nMeal allowance: "Groceries 50 using meal allowance" or "Meal allowance credit of 672". No bank account or credit card is needed. Benefit entries do not support installments, splits or recurrence. Review the benefit type before confirming.'
                : '\nVale-alimentação: "Mercado 50 no vale alimentação" ou "Crédito de 672 no VA". Não precisa de conta bancária ou cartão de crédito. Não aceita parcelas, divisões ou recorrências. Confira o tipo do benefício antes de confirmar.';
              const batchHelp = english
                ? 'Send up to 6 entries together, one per line or in a sentence, e.g. "Lunch 22 on VA and fuel 80 on ML". Review individual items or confirm all pending items.'
                : 'Envie até 6 lançamentos juntos, um por linha ou na mesma frase, como "Almoço 22 no VA e gasolina 80 no ML". Revise cada item ou confirme todos os pendentes.';
              reply.text = readHelp(english) + '\n\n' + batchHelp + '\n\n' + reply.text;
            } else {
              reply = await this.processMessage(settings, update.update_id, text, english);
            }
          } catch (error) {
            const key =
              error instanceof BadRequestException || error instanceof ServiceUnavailableException
                ? error.message
                : '';
            reply = {
              chatId,
              text: key
                ? translateMessage(key, english ? 'en-US' : 'pt-BR')
                : english
                  ? 'Unable to process this message. Check your settings or send /help for examples.'
                  : 'Não foi possível processar a mensagem. Confira as configurações ou envie /help para ver exemplos.',
            };
          }
          if (reply && text !== '/disconnect') {
            reply.ownerId = settings.user_id;
            reply.bindingVersion = settings.telegram_link_version;
          }
        } else if (!context.ownerId) {
          reply = {
            chatId,
            text: 'Conecte sua conta em Configurações → Integração IA no Finance Space. / Connect your account in Settings → AI integration in Finance Space.',
          };
        }
      }
    }
    return reply;
  }

  async canDeliver(reply: BotReply, context?: TelegramContext) {
    let permitted = true;
    if (context && reply.chatId !== context.actorId) {
      permitted = false;
    } else if (reply.ownerId) {
      const settings = await this.repository.settings(reply.ownerId);
      permitted =
        settings?.telegram_user_id === reply.chatId &&
        settings.telegram_link_version === reply.bindingVersion &&
        (!context ||
          (context.ownerId === reply.ownerId && context.bindingVersion === reply.bindingVersion));
    }
    return permitted;
  }

  private async readReply(
    settings: IntegrationSettings,
    request: ReadRequest,
    text: string,
    english: boolean,
  ): Promise<BotReply | null> {
    const reply = {
      chatId: settings.telegram_user_id!,
      ownerId: settings.user_id,
      bindingVersion: settings.telegram_link_version,
      text: '',
    };
    if (!(await this.canDeliver(reply))) return null;
    const records = request.intent === 'clarify' ? [] : await this.finance.list(settings.user_id);
    reply.text = answerReadRequest(
      request,
      settings.user_id,
      records,
      text,
      english,
      settings.currency ?? 'BRL',
    );
    return reply;
  }

  private async processMessage(
    settings: IntegrationSettings,
    updateId: number,
    text: string,
    english: boolean,
  ): Promise<BotReply | null> {
    const userId = settings.user_id;
    const { database } = this.repository;
    let drafts = await database.forUser(userId, (db) => messageDrafts(db, userId, updateId));
    const references = await database.forUser(userId, (db) => draftReferences(db, userId));
    if (!drafts.length) {
      const proposal = await this.interpretMessage(settings, text, references, english);
      if ('intent' in proposal) return this.readReply(settings, proposal, text, english);
      const built = buildDrafts(proposal, references, text);
      if (built.clarification !== undefined)
        return { chatId: settings.telegram_user_id!, text: built.clarification };
      const items = built.drafts;
      drafts = await database.forUser(userId, async (db) => {
        await db.query('SELECT user_id FROM integration_settings WHERE user_id=$1 FOR UPDATE', [
          userId,
        ]);
        const current = await this.repository.settings(userId, db);
        if (
          current?.telegram_user_id !== settings.telegram_user_id ||
          current.telegram_link_version !== settings.telegram_link_version ||
          current.encrypted_key !== settings.encrypted_key
        ) {
          throw new BadRequestException(
            'A integração foi alterada. Reenvie a mensagem após conectar novamente.',
          );
        }
        return saveDrafts(db, this.finance, userId, updateId, items);
      });
    }
    const pending = drafts.filter((draft) => draft.state === 'pending' && draft.valid);
    return pending.length ? draftReply(settings, pending, references, english, drafts[0].id) : null;
  }

  private async interpretMessage(
    settings: IntegrationSettings,
    text: string,
    references: FinanceRecord[],
    english: boolean,
  ) {
    if (references.length <= 300) {
      const credential = this.credential(settings);
      await this.reserveAiCall(settings.user_id, {
        actorId: settings.telegram_user_id!,
        version: settings.telegram_link_version,
      });
      return this.ai.interpretMessage(
        credential,
        text,
        references,
        english ? 'English' : 'Brazilian Portuguese',
        settings.currency ?? 'BRL',
      );
    } else {
      throw new BadRequestException('Há cadastros demais para interpretar pelo bot. Use o site.');
    }
  }

  private async handleCallback(
    settings: IntegrationSettings,
    callback: string,
    english: boolean,
  ): Promise<BotReply> {
    const match = /^(confirm|cancel|review|confirmall|cancelall):([a-f0-9-]{36})$/.exec(callback);
    const chatId = settings.telegram_user_id!;
    const userId = settings.user_id;
    const unavailable = {
      chatId,
      text: english ? 'Draft unavailable or expired.' : 'Rascunho indisponível ou expirado.',
    };
    if (!match) return unavailable;
    const [, action, id] = match;
    const batch = action === 'confirmall' || action === 'cancelall';
    return this.repository.database.forUser(userId, async (database) => {
      await database.query('SELECT user_id FROM integration_settings WHERE user_id=$1 FOR UPDATE', [
        userId,
      ]);
      const current = await this.repository.settings(userId, database);
      if (
        current?.telegram_user_id !== chatId ||
        current.telegram_link_version !== settings.telegram_link_version ||
        !current.encrypted_key
      )
        return unavailable;

      const drafts = await database.query<StoredDraft>(
        `SELECT id,data,kind,split_entries,state,expires_at>NOW() AS valid FROM telegram_drafts
        WHERE user_id=$2 AND update_id=(SELECT update_id FROM telegram_drafts WHERE id=$1 AND user_id=$2)
        ORDER BY item_index FOR UPDATE`,
        [id, userId],
      );
      const selected = drafts.find((draft) => draft.id === id);
      if (!selected || (batch && (drafts.length < 2 || drafts[0].id !== id))) return unavailable;
      if (!batch && selected.state === 'confirmed') {
        return {
          chatId,
          text: english
            ? 'Entry already registered; no duplicate was created.'
            : 'Lançamento já registrado; nenhum lançamento duplicado foi criado.',
        };
      }
      const pending = (batch ? drafts : [selected]).filter((draft) => draft.state === 'pending');
      if (!pending.length || pending.some((draft) => !draft.valid)) return unavailable;
      if (action === 'review') {
        const references = await draftReferences(database, userId);
        return draftReply(settings, pending, references, english);
      }
      let text: string;
      if (action === 'confirm' || action === 'confirmall') {
        await confirmDrafts(database, this.finance, userId, pending);
        text = batch
          ? english
            ? `Entries registered: ${pending.length}. Review them in Finance Space.`
            : `Lançamentos registrados: ${pending.length}. Confira no Finance Space.`
          : confirmedDraftMessage(selected, english);
      } else {
        for (const draft of pending) {
          await database.query(
            "UPDATE telegram_drafts SET state='cancelled' WHERE id=$1 AND user_id=$2",
            [draft.id, userId],
          );
        }
        text = batch
          ? english
            ? `Pending entries cancelled: ${pending.length}.`
            : `Lançamentos pendentes cancelados: ${pending.length}.`
          : english
            ? 'Cancelled. Resend a complete message to correct it.'
            : 'Cancelado. Reenvie uma mensagem completa para corrigir.';
      }
      if (!batch && drafts.some((item) => item.id !== id && item.state === 'pending')) {
        text += english
          ? ' Return to the original preview for the remaining items.'
          : ' Volte à prévia original para os itens restantes.';
      }
      return { chatId, text };
    });
  }
}
