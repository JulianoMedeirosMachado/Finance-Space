import { simulatePurchase } from '../finance/installment-simulation';
import type { FinanceRecord } from '../finance/finance.schema';
import type { ReadRequest } from './telegram-request';

type Simulation = Extract<ReadRequest, { intent: 'simulate' }>['simulation'];

export function simulationReply(
  userId: string,
  records: FinanceRecord[],
  input: Simulation,
  english: boolean,
  money: (amount: number) => string,
) {
  const { quotes, rows, limit } = simulatePurchase(userId, records, input);
  const card = records.find((record) => record.id === input.cardId);
  const rate = new Intl.NumberFormat(english ? 'en-US' : 'pt-BR', {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  const lines = [
    english ? 'Simulation · Nothing saved' : 'Simulação · Nada registrado',
    `${english ? 'Price' : 'Preço'} ${money(input.price)}`,
    `${english ? 'First installment' : 'Primeira parcela'} ${input.startMonth}`,
  ];
  if (input.downPayment) {
    lines.push(
      `${english ? 'Down payment' : 'Entrada'} ${money(input.downPayment)} · ${input.downPaymentDate}`,
    );
  }
  if (card) {
    const name = Array.from(String(card.data.name).replace(/\s+/g, ' ')).slice(0, 64).join('');
    lines.push(`${english ? 'Card' : 'Cartão'} ${name}`);
  }
  for (const [index, plan] of quotes.entries()) {
    const affected = rows.filter((row) => row.payments[index].payment > 0);
    const lowest = affected.reduce((worst, row) =>
      row.payments[index].balance < worst.payments[index].balance ? row : worst,
    );
    const negative = affected.filter((row) => row.payments[index].balance < 0);
    const monthlyRate = rate.format(input.options[index].rateBps / 10000);
    const payment =
      plan.amount === plan.finalAmount
        ? `${plan.count} × ${money(plan.amount)}`
        : `${plan.count - 1} × ${money(plan.amount)} + ${money(plan.finalAmount)}`;
    lines.push(
      '',
      `${index ? 'B' : 'A'} · ${payment} · ${monthlyRate} ${english ? 'monthly' : 'ao mês'}`,
      `Total ${money(plan.total)} · ${english ? 'Interest' : 'Juros'} ${money(plan.interest)}`,
      `${english ? 'Ends' : 'Término'} ${plan.endMonth} · ${english ? 'Lowest balance' : 'Menor saldo'} ${money(lowest.payments[index].balance)} (${lowest.month})`,
    );
    if (negative.length) {
      lines.push(
        `⚠ ${english ? 'Negative months' : 'Meses negativos'} · ${negative.length} · ${english ? 'First' : 'Primeiro'} ${negative[0].month}`,
      );
    }
    if (card) {
      const installments = affected.filter((row) => row.payments[index].payment > row.downPayment);
      const peak = Math.max(...installments.map((row) => Number(row.payments[index].invoice)));
      lines.push(`${english ? 'Peak projected invoice' : 'Maior fatura prevista'} ${money(peak)}`);
      const overLimit = installments.find(
        (row) => limit !== undefined && Number(row.payments[index].invoice) > Number(limit),
      );
      if (overLimit) {
        lines.push(
          `⚠ ${english ? 'Above card limit in' : 'Acima do limite em'} ${overLimit.month}`,
        );
      }
    }
  }
  if (quotes.length === 2 && quotes[0].total !== quotes[1].total) {
    const cheaper = quotes[0].total < quotes[1].total ? 'A' : 'B';
    const difference = money(Math.abs(quotes[0].total - quotes[1].total));
    lines.push('', `${cheaper} ${english ? 'saves' : 'economiza'} ${difference}`);
  }
  if (rows.some((row) => row.historical)) {
    lines.push(
      english
        ? 'New entries replace archived forecasts in affected months.'
        : 'Novas despesas substituem o histórico arquivado nos meses afetados.',
    );
  }
  const columns = quotes.length === 2 ? 'A | B' : 'A';
  lines.push(
    '',
    `${english ? 'Monthly free balance · Before' : 'Saldo livre mensal · Antes'} → ${columns}`,
  );
  for (const row of rows.slice(0, 12)) {
    const balances = row.payments.map((payment) => money(payment.balance)).join(' | ');
    lines.push(`${row.month} · ${money(row.before)} → ${balances}`);
  }
  if (rows.length > 12) {
    lines.push(
      english
        ? 'First 12 rows shown. Totals cover the full term.'
        : 'Mostrando as primeiras 12 linhas. Os totais consideram todo o prazo.',
    );
  }
  return lines.join('\n');
}
