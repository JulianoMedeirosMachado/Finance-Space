import type { FinanceData } from '../finance/finance.schema';
import { addMonths } from '../finance/calculations';
import type { IntegrationSettings } from './integration.repository';
import type { BotReply } from './integration.schema';
import type { TelegramDraft } from './telegram-entry';
import { telegramSplitPreview } from './telegram-split-preview';

function draftDetails(
  settings: IntegrationSettings,
  draft: TelegramDraft,
  references: { id: string; data: FinanceData }[],
  english: boolean,
) {
  const data = draft.data;
  const name = (id: unknown) => {
    const value = String(
      references.find((record) => record.id === id)?.data.name ||
        (english ? 'Not set' : 'Não informada'),
    );
    return draft.split_entries && value.length > 120 ? `${value.slice(0, 117)}…` : value;
  };
  const amount = new Intl.NumberFormat(english ? 'en-US' : 'pt-BR', {
    style: 'currency',
    currency: settings.currency ?? 'BRL',
  }).format(Number(data.amount) / 100);
  const money = (value: number) =>
    new Intl.NumberFormat(english ? 'en-US' : 'pt-BR', {
      style: 'currency',
      currency: settings.currency ?? 'BRL',
    }).format(value / 100);
  const schedule =
    draft.kind === 'installments'
      ? `\n${english ? 'Installment plan' : 'Parcelamento'}: ${data.count} × ${amount}\n${english ? 'Last installment' : 'Última parcela'}: ${money(Number(data.finalAmount ?? data.amount))}\n${english ? 'Total' : 'Total'}: ${money(Number(data.amount) * (Number(data.count) - 1) + Number(data.finalAmount ?? data.amount))}\n${english ? 'First reporting month' : 'Primeira competência'}: ${data.startMonth}\n${english ? 'Last reporting month' : 'Última competência'}: ${addMonths(String(data.startMonth), Number(data.count) - 1)}`
      : draft.kind === 'recurring' || draft.kind === 'income'
        ? `\n${english ? 'Monthly amount' : 'Valor mensal'}: ${amount}\n${english ? 'First reporting month' : 'Primeira competência'}: ${data.startMonth}\n${english ? 'Day' : 'Dia'}: ${data.day}\n${english ? 'Last reporting month' : 'Última competência'}: ${data.endMonth || (english ? 'No end date' : 'Sem término')}\n${english ? 'Planned monthly schedule only; no payment or receipt is marked as completed.' : 'Somente previsão mensal; nenhum pagamento ou recebimento é marcado como realizado.'}`
        : `\n${amount}\n${english ? 'Date' : 'Data'}: ${data.date}\n${english ? 'Reporting month' : 'Competência'}: ${data.month}`;
  const type =
    draft.kind === 'benefits'
      ? english
        ? `Meal allowance — ${data.nature === 'income' ? 'credit' : 'purchase'}`
        : `Vale-alimentação — ${data.nature === 'income' ? 'crédito' : 'compra'}`
      : draft.kind === 'recurring'
        ? english
          ? 'Subscription / recurring expense'
          : 'Assinatura / despesa recorrente'
        : draft.kind === 'income'
          ? english
            ? 'Recurring income (planned)'
            : 'Receita recorrente (prevista)'
          : data.nature === 'income'
            ? english
              ? 'Income received'
              : 'Receita recebida'
            : english
              ? 'Expense'
              : 'Despesa';
  const split = telegramSplitPreview(draft, references, english, settings.currency ?? 'BRL');
  const details =
    draft.kind === 'benefits'
      ? `\n${english ? 'Recorded only in meal allowance; separate from bank balances, salary and credit-card bills.' : 'Registrado somente no vale-alimentação; separado dos saldos bancários, salário e faturas.'}`
      : `\n${data.cardId ? (english ? 'Suggested card' : 'Cartão sugerido') : english ? 'Suggested account' : 'Conta sugerida'}: ${name(data.cardId || data.accountId)}\n${english ? 'Suggested category' : 'Categoria sugerida'}: ${name(data.categoryId)}${split || `\n${english ? 'Responsible person' : 'Responsável'}: ${data.personId ? name(data.personId) : english ? 'You' : 'Você'}`}`;

  return `${english ? 'Type' : 'Tipo'}: ${type}\n${data.description}${schedule}${details}`;
}

export function draftReply(
  settings: IntegrationSettings,
  drafts: TelegramDraft[],
  references: { id: string; data: FinanceData }[],
  english: boolean,
  batchId = drafts[0].id,
): BotReply {
  const chatId = settings.telegram_user_id!;
  const draft = drafts[0];
  const items = drafts.map((item) => draftDetails(settings, item, references, english));
  if (drafts.length === 1) {
    return {
      chatId,
      text: `${english ? 'Review the AI proposal' : 'Confira a proposta da IA'}\n${items[0]}\n\n${english ? 'Names and abbreviations may have been interpreted. Check the type, amount, date and any suggested account/card or responsible person before confirming. No reimbursement is marked as received. Expires in 24 hours. To correct, cancel and resend a complete message.' : 'Nomes e siglas podem ter sido interpretados. Confira o tipo, valor, data e eventual conta/cartão ou responsável antes de confirmar. Nenhum reembolso é marcado como recebido. Expira em 24 horas. Para corrigir, cancele e reenvie uma mensagem completa.'}`,
      buttons: [
        [
          { text: english ? 'Confirm' : 'Confirmar', callback_data: `confirm:${draft.id}` },
          {
            text: english ? 'Cancel / correct' : 'Cancelar / corrigir',
            callback_data: `cancel:${draft.id}`,
          },
        ],
      ],
    };
  }
  const header = english
    ? `Review ${drafts.length} entries`
    : `Confira os ${drafts.length} lançamentos`;
  const note = english
    ? 'Check each item before confirming. Use the numbered buttons to review, confirm or cancel one item. Group actions affect only pending items. Expires in 24 hours.'
    : 'Confira cada item antes de confirmar. Use os botões numerados para revisar, confirmar ou cancelar um item. As ações em lote afetam só os itens pendentes. Expira em 24 horas.';
  const details = items.map((item, i) => `${i + 1}. ${item}`).join('\n\n');
  let text = `${header}\n\n${details}\n\n${note}`;
  const buttons: NonNullable<BotReply['buttons']> = [];
  if (text.length <= 4000) {
    buttons.push([
      {
        text: english ? 'Confirm all pending' : 'Confirmar todos os pendentes',
        callback_data: `confirmall:${batchId}`,
      },
    ]);
  } else {
    const list = drafts.map((item, i) => `${i + 1}. ${item.data.description}`).join('\n');
    const explain = english
      ? 'Long preview. Review and confirm each item separately.'
      : 'Prévia longa. Revise e confirme cada item separadamente.';
    text = `${header}\n${list}\n\n${explain}\n${note}`;
  }
  for (let i = 0; i < drafts.length; i += 2) {
    buttons.push(
      drafts.slice(i, i + 2).map((item, j) => ({
        text: `${english ? 'Review' : 'Revisar'} ${i + j + 1}`,
        callback_data: `review:${item.id}`,
      })),
    );
  }
  buttons.push([
    {
      text: english ? 'Cancel all pending' : 'Cancelar todos os pendentes',
      callback_data: `cancelall:${batchId}`,
    },
  ]);
  return { chatId, text, buttons };
}

export function confirmedDraftMessage(draft: TelegramDraft, english: boolean) {
  return draft.split_entries
    ? english
      ? 'Shared purchase registered! Each participant has one entry; the purchase total was not duplicated. Review the entries in Finance Space.'
      : 'Compra compartilhada registrada! Cada participante tem uma parte; o total da compra não foi duplicado. Confira os lançamentos no Finance Space.'
    : draft.kind === 'benefits'
      ? english
        ? 'Meal allowance entry registered! You can edit it under Meal allowance in Finance Space.'
        : 'Movimentação de vale-alimentação registrada! Você pode editá-la em Vale-alimentação no Finance Space.'
      : draft.kind === 'installments'
        ? english
          ? 'Installment plan registered! Fine-tune it under Installments in Finance Space.'
          : 'Parcelamento registrado! Faça os ajustes finos em Parcelamentos no Finance Space.'
        : draft.kind === 'recurring' || draft.kind === 'income'
          ? english
            ? 'Monthly schedule registered! Manage and post each occurrence in Finance Space; nothing was marked as paid or received.'
            : 'Recorrência mensal registrada! Gerencie e realize cada ocorrência no Finance Space; nada foi marcado como pago ou recebido.'
          : draft.data.nature === 'income'
            ? english
              ? 'Income registered! You can edit it in Finance Space.'
              : 'Receita registrada! Você pode editá-la no Finance Space.'
            : english
              ? 'Expense registered! You can edit it in Finance Space.'
              : 'Despesa registrada! Você pode editá-la no Finance Space.';
}
