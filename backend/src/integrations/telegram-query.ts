import type { FinanceRecord, ResourceKind } from '../finance/finance.schema';
import { summarize, addMonths, dateInMonth } from '../finance/calculations';
import { localToday } from './insights-summary';
import { mentionedPeople } from './telegram-people';
import type { FinanceQuery, ReadRequest } from './telegram-request';
import { simulationReply } from './telegram-simulation';

const filters: Partial<Record<FinanceQuery['topic'], ResourceKind[]>> = {
  balance: ['accounts'],
  expenses: ['categories', 'cards', 'accounts'],
  income: ['accounts'],
  invoices: ['cards'],
  installments: ['cards'],
  settlements: ['people'],
};

function label(name: unknown) {
  return Array.from(String(name).replace(/[\s\u202A-\u202E\u2066-\u2069]+/gu, ' '))
    .slice(0, 64)
    .join('');
}

function recordedTotals(
  records: FinanceRecord[],
  query: FinanceQuery,
  filter: FinanceRecord | undefined,
  today: string,
  english: boolean,
  money: (amount: number) => string,
) {
  const { month } = query;
  const income = query.topic === 'income';
  const previous = addMonths(month, -1);
  const cutoff = month === today.slice(0, 7) ? Number(today.slice(-2)) : 31;
  const field =
    filter?.kind === 'cards' ? 'cardId' : filter?.kind === 'accounts' ? 'accountId' : 'categoryId';
  const entries = records.filter(
    ({ kind, data }) =>
      kind === 'transactions' &&
      (data.status === 'paid' || data.status === 'posted') &&
      data.nature === (income ? 'income' : 'expense') &&
      (!filter || data[field] === filter.id),
  );
  function totals(period: string) {
    const end = dateInMonth(period, cutoff);
    const matching = entries.filter(
      ({ data }) => String(data.date) >= period + '-01' && String(data.date) <= end,
    );
    return {
      end,
      count: matching.length,
      amount: matching.reduce((sum, record) => sum + Number(record.data.amount), 0),
    };
  }
  const current = totals(month);
  const prior = totals(previous);
  const heading = income
    ? english
      ? 'Recorded income'
      : 'Receitas realizadas'
    : english
      ? 'Recorded expenses'
      : 'Gastos realizados';
  const unit =
    current.count === 1 ? (english ? 'entry' : 'lançamento') : english ? 'entries' : 'lançamentos';
  const lines = [
    heading + (filter ? ' · ' + label(filter.data.name) : ''),
    month + '-01 → ' + current.end,
    `${money(current.amount)} · ${current.count} ${unit}`,
  ];
  if (prior.count) {
    const percent = new Intl.NumberFormat(english ? 'en-US' : 'pt-BR', {
      style: 'percent',
      signDisplay: 'exceptZero',
      maximumFractionDigits: 1,
    });
    const change =
      prior.amount > 0 && current.count > 0
        ? ' · ' + percent.format((current.amount - prior.amount) / prior.amount)
        : '';
    lines.push(`${previous}-01 → ${prior.end} · ${money(prior.amount)}`);
    if (change) lines.push((english ? 'Change' : 'Variação') + change);
  } else {
    lines.push(
      english
        ? 'No entries in the comparison period.'
        : 'Sem lançamentos no período anterior para comparar.',
    );
  }
  lines.push(
    english
      ? 'By transaction date. Excludes forecasts and meal allowance.'
      : 'Por data do lançamento. Exclui previsões e vale-alimentação.',
  );
  return lines.join('\n');
}

function summaryLines(
  records: FinanceRecord[],
  query: FinanceQuery,
  english: boolean,
  money: (amount: number) => string,
) {
  const { month, topic, filterId } = query;
  const summary = summarize(records, month);
  const lines: string[] = [];
  const title = (pt: string, en: string) => lines.push((english ? en : pt) + ' · ' + month);
  const field = (pt: string, en: string, value: number) =>
    lines.push((english ? en : pt) + ' ' + money(value));
  function list(items: string[]) {
    if (!items.length) lines.push(english ? 'No matching records.' : 'Nenhum registro encontrado.');
    lines.push(...items.slice(0, 10));
    if (items.length > 10)
      lines.push(
        '+' + (items.length - 10) + (english ? ' more in Finance Space.' : ' no Finance Space.'),
      );
  }
  switch (topic) {
    case 'summary':
      title('Previsão mensal', 'Monthly forecast');
      field('Receitas', 'Income', summary.income);
      field('Despesas', 'Expenses', summary.expenses);
      field('Investimentos', 'Investments', summary.investments);
      field('Parte de terceiros', 'Third-party shares', summary.reimbursements);
      field('Saldo livre previsto', 'Planned free balance', summary.freeBalance);
      break;
    case 'balance': {
      title('Saldos registrados', 'Recorded balances');
      const accounts = summary.balances.filter((account) => !filterId || account.id === filterId);
      if (!filterId)
        field(
          'Total',
          'Total',
          accounts.reduce((sum, a) => sum + a.balance, 0),
        );
      list(accounts.map((a) => label(a.name) + ' · ' + money(a.balance)));
      if (!filterId)
        field('Saldo livre previsto no mês', 'Planned monthly free balance', summary.freeBalance);
      break;
    }
    case 'allowance': {
      const benefit = summary.benefits;
      title('Vale-alimentação', 'Meal allowance');
      field('Saldo acumulado', 'Accumulated balance', benefit.balance);
      field('Saldo anterior', 'Previous balance', benefit.previousBalance);
      field('Créditos', 'Credits', benefit.credits);
      field('Compras', 'Purchases', benefit.spent);
      field('Correções', 'Corrections', benefit.adjustments);
      break;
    }
    case 'invoices':
      title('Faturas', 'Invoices');
      list(
        summary.cards
          .filter((card) => !filterId || card.id === filterId)
          .map((card) =>
            [
              label(card.name) +
                ' · ' +
                (english ? 'Forecast ' : 'Previsão ') +
                money(card.predicted),
              ...(card.reported !== undefined
                ? [(english ? 'Reported ' : 'Informado ') + money(Number(card.reported))]
                : []),
              (english ? 'Paid ' : 'Pago ') +
                money(card.paid) +
                ' · ' +
                (english ? 'Remaining ' : 'Restante ') +
                money(card.remaining),
            ].join('\n'),
          ),
      );
      break;
    case 'installments': {
      title('Parcelas do mês', 'Monthly installments');
      const schedules = new Set(records.filter((r) => r.kind === 'installments').map((r) => r.id));
      const entries = summary.entries.filter(
        (e) => schedules.has(e.sourceId) && (!filterId || e.cardId === filterId),
      );
      field(
        'Total',
        'Total',
        entries.reduce((sum, entry) => sum + entry.amount, 0),
      );
      list(
        entries.map(
          (entry) =>
            label(entry.description) +
            ' · ' +
            money(entry.amount) +
            (entry.installment ? ' · ' + entry.installment : ''),
        ),
      );
      break;
    }
    case 'settlements':
      title('Acertos pendentes', 'Outstanding settlements');
      list(
        summary.thirdParty
          .filter((person) => (filterId ? person.id === filterId : person.remaining !== 0))
          .map(
            (person) =>
              label(person.name) +
              ' · ' +
              (person.remaining < 0
                ? english
                  ? 'Pay '
                  : 'A pagar '
                : english
                  ? 'Receive '
                  : 'A receber ') +
              money(Math.abs(person.remaining)),
          ),
      );
      break;
    case 'goals':
      lines.push(english ? 'Goals · All contributions' : 'Metas · Todos os aportes');
      list(
        summary.goals.map(
          (goal) =>
            label(goal.name) +
            ' · ' +
            money(goal.savedAmount) +
            ' / ' +
            money(goal.targetAmount) +
            ' · ' +
            Math.floor(goal.progress) +
            '%',
        ),
      );
      break;
  }
  return lines.join('\n');
}

export function answerReadRequest(
  request: ReadRequest,
  userId: string,
  records: FinanceRecord[],
  text: string,
  english: boolean,
  currency: string,
  today = localToday(),
) {
  const formatter = new Intl.NumberFormat(english ? 'en-US' : 'pt-BR', {
    style: 'currency',
    currency,
  });
  const money = (amount: number) => formatter.format(amount / 100);
  const clarify = english
    ? 'Please specify one question with a clear name or send /help for examples. Nothing saved.'
    : 'Envie uma pergunta por vez com o nome completo ou use /help para ver exemplos. Nada registrado.';
  if (request.intent === 'clarify') {
    if (/^\/(?:simular|simulate)\b/i.test(text.trim())) {
      return english
        ? 'Enter the total price and 2 to 600 installments. Example /simulate 1500 10x. With monthly interest and first month, use /simulate 1500 10x 1.5% 2027-01.'
        : 'Informe o preço total e de 2 a 600 parcelas. Exemplo /simular 1500 10x. Para incluir juros mensais e o mês inicial, use /simular 1500 10x 1,5% 2027-01.';
    }
    return clarify;
  }
  if (request.intent === 'simulate') {
    return simulationReply(userId, records, request.simulation, english, money);
  }
  const filter = records.find((record) => record.id === request.filterId);
  if (request.filterId && (!filter || !filters[request.topic]?.includes(filter.kind)))
    return clarify;
  if (filter?.kind === 'people') {
    const candidates = mentionedPeople(records, text);
    const selected = candidates.find((person) => person.id === filter.id);
    if (!selected || candidates.filter((person) => person.name === selected.name).length !== 1)
      return clarify;
  }
  if (request.topic === 'expenses' || request.topic === 'income') {
    return recordedTotals(records, request, filter, today, english, money);
  }
  return summaryLines(records, request, english, money);
}
