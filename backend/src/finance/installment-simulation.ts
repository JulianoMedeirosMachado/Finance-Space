import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { addMonths, monthlyPlan, monthIndex, predictedInvoice } from './calculations';
import { FinanceRecord, monthSchema, parseRecordData } from './finance.schema';

const paymentOption = z
  .object({
    count: z.number().int().min(2).max(600),
    rateBps: z.number().int().min(0).max(10000),
  })
  .strict();

export const simulationSchema = z
  .object({
    price: z.number().int().positive().max(100_000_000_000),
    downPayment: z.number().int().min(0).max(100_000_000_000),
    downPaymentDate: z.iso.date().optional(),
    startMonth: monthSchema.regex(/^[1-9]/),
    cardId: z.uuid().optional(),
    options: z.array(paymentOption).min(1).max(2),
  })
  .strict()
  .refine((input) => input.downPayment < input.price, {
    message: 'A entrada deve ser menor que o valor da compra.',
  })
  .refine(
    (input) =>
      input.downPayment === 0 ||
      (input.downPaymentDate &&
        /^[1-9]/.test(input.downPaymentDate) &&
        input.downPaymentDate.slice(0, 7) <= input.startMonth),
    {
      message: 'Informe a data da entrada até o mês da primeira parcela.',
    },
  );

export const confirmationSchema = z
  .object({
    simulation: simulationSchema,
    revision: z.string().regex(/^[0-9a-f]{64}$/),
    selected: z.number().int().min(0).max(1),
    description: z.string().trim().min(1).max(250),
    categoryId: z.uuid().optional(),
    accountId: z.uuid().optional(),
  })
  .strict();

type Simulation = z.infer<typeof simulationSchema>;

export function simulationRevision(userId: string, records: FinanceRecord[], input: Simulation) {
  return createHash('sha256')
    .update(JSON.stringify([userId, input, records.map((record) => [record.id, record.version])]))
    .digest('hex');
}

function financedTotal(principal: number, count: number, rateBps: number) {
  let total = principal;
  if (rateBps > 0) {
    // Fixed-payment annuity, rounded once to the nearest cent across the full term.
    const scale = 10000n;
    const rate = BigInt(rateBps);
    const growth = (scale + rate) ** BigInt(count);
    const numerator = BigInt(principal) * BigInt(count) * rate * growth;
    const denominator = scale * (growth - scale ** BigInt(count));
    total = Number((numerator + denominator / 2n) / denominator);
  }
  return total;
}

export function quote(input: Simulation, selected: number) {
  const option = input.options[selected];
  if (!option || input.price - input.downPayment < option.count) {
    throw new BadRequestException('O total não pode ser dividido nesse número de parcelas.');
  }
  const { count, rateBps } = option;
  if (monthIndex(input.startMonth) + count - 1 > monthIndex('9999-12')) {
    throw new BadRequestException('A última parcela deve terminar até dezembro de 9999.');
  }
  const financed = financedTotal(input.price - input.downPayment, count, rateBps);
  const total = financed + input.downPayment;
  if (total > 100_000_000_000) {
    throw new BadRequestException('O total com juros excede o valor permitido.');
  }
  const amount = Math.floor(financed / count);
  return {
    count,
    amount,
    finalAmount: financed - amount * (count - 1),
    total,
    interest: total - input.price,
    endMonth: addMonths(input.startMonth, count - 1),
  };
}

export function simulatePurchase(userId: string, records: FinanceRecord[], input: Simulation) {
  const card = records.find((record) => record.kind === 'cards' && record.id === input.cardId);
  if (input.cardId && !card) {
    throw new BadRequestException('Selecione registros válidos da sua conta.');
  }
  const quotes = input.options.map((_, index) => quote(input, index));
  const length = Math.max(...quotes.map((plan) => plan.count));
  const months = Array.from({ length }, (_, index) => addMonths(input.startMonth, index));
  const entryMonth = input.downPayment ? input.downPaymentDate?.slice(0, 7) : undefined;
  if (entryMonth && entryMonth < input.startMonth) {
    months.unshift(entryMonth);
  }
  const rows = months.map((month) => {
    const { entries, freeBalance } = monthlyPlan(records, month);
    const historical = entries.some((entry) => entry.sourceKind === 'history');
    const invoice = card ? predictedInvoice(entries, card.id) : null;
    const index = monthIndex(month) - monthIndex(input.startMonth);
    const downPayment = month === entryMonth ? input.downPayment : 0;
    const payments = quotes.map((plan) => {
      let installment = 0;
      if (index >= 0 && index < plan.count) {
        installment = index === plan.count - 1 ? plan.finalAmount : plan.amount;
      }
      const payment = installment + downPayment;
      // A native entry replaces the archive fallback for that reporting month.
      const replacesHistory = historical && payment > 0;
      return {
        payment,
        balance: (replacesHistory ? 0 : freeBalance) - payment,
        invoice: invoice === null ? null : (replacesHistory ? 0 : invoice) + installment,
      };
    });
    return { month, before: freeBalance, historical, downPayment, payments };
  });
  return {
    revision: simulationRevision(userId, records, input),
    quotes,
    rows,
    limit: card?.data.limit,
  };
}

export function purchaseRecords(confirmation: z.infer<typeof confirmationSchema>) {
  const { simulation, selected, description, categoryId, accountId } = confirmation;
  const { count, amount, finalAmount } = quote(simulation, selected);
  const schedule = parseRecordData('installments', {
    description,
    categoryId,
    amount,
    count,
    startMonth: simulation.startMonth,
    cardId: simulation.cardId,
    ...(finalAmount !== amount ? { finalAmount } : {}),
  });
  const downPayment =
    simulation.downPayment && simulation.downPaymentDate
      ? parseRecordData('transactions', {
          description,
          categoryId,
          accountId,
          amount: simulation.downPayment,
          month: simulation.downPaymentDate.slice(0, 7),
          date: simulation.downPaymentDate,
          status: 'planned',
          nature: 'expense',
        })
      : undefined;
  return { schedule, downPayment };
}
