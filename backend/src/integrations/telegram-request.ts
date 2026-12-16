import { z } from 'zod';
import { monthSchema } from '../finance/finance.schema';
import { simulationSchema } from '../finance/installment-simulation';
import { localToday } from './insights-summary';

const topicSchema = z.enum([
  'summary',
  'balance',
  'expenses',
  'income',
  'allowance',
  'invoices',
  'installments',
  'settlements',
  'goals',
]);

const querySchema = z
  .object({
    intent: z.literal('query'),
    topic: topicSchema,
    month: monthSchema.regex(/^[1-9]/),
    filterId: z.uuid().nullish(),
  })
  .strict();

export const readRequestSchema = z.discriminatedUnion('intent', [
  querySchema,
  z.object({ intent: z.literal('simulate'), simulation: simulationSchema }).strict(),
  z.object({ intent: z.literal('clarify') }).strict(),
]);
export type ReadRequest = z.infer<typeof readRequestSchema>;
export type FinanceQuery = z.infer<typeof querySchema>;

export function parseReadRequest(content: string): ReadRequest {
  try {
    const value = JSON.parse(content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
    if (value?.intent === 'simulate' && value.simulation && typeof value.simulation === 'object') {
      for (const key of ['cardId', 'downPaymentDate']) {
        if (value.simulation[key] === null) delete value.simulation[key];
      }
    }
    return readRequestSchema.parse(value);
  } catch {
    return { intent: 'clarify' };
  }
}

const shortcuts = new Map<string, FinanceQuery['topic']>([
  ['/resumo', 'summary'],
  ['/summary', 'summary'],
  ['/saldo', 'balance'],
  ['/balance', 'balance'],
  ['/gastos', 'expenses'],
  ['/expenses', 'expenses'],
  ['/receitas', 'income'],
  ['/income', 'income'],
  ['/vale', 'allowance'],
  ['/va', 'allowance'],
  ['/allowance', 'allowance'],
  ['/fatura', 'invoices'],
  ['/faturas', 'invoices'],
  ['/invoices', 'invoices'],
  ['/parcelas', 'installments'],
  ['/installments', 'installments'],
  ['/acertos', 'settlements'],
  ['/settlements', 'settlements'],
  ['/metas', 'goals'],
  ['/goals', 'goals'],
]);

function hundredths(value: string) {
  const [whole, fraction = ''] = value.split(/[.,]/);
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function readShortcut(text: string, today = localToday()): ReadRequest | undefined {
  const command = text.trim().toLowerCase();
  const [name, month = today.slice(0, 7), ...extra] = command.split(/\s+/);
  const topic = shortcuts.get(name);
  if (topic) {
    const parsed = querySchema.safeParse({ intent: 'query', topic, month });
    return parsed.success && !extra.length && !(topic === 'goals' && command !== name)
      ? parsed.data
      : { intent: 'clarify' };
  }
  if (name === '/simular' || name === '/simulate') {
    const match =
      /^\/(?:simular|simulate)\s+(\d+(?:[.,]\d{1,2})?)\s+(\d{1,3})x(?:\s+(\d+(?:[.,]\d{1,2})?)%)?(?:\s+(\d{4}-\d{2}))?$/.exec(
        command,
      );
    if (!match) return { intent: 'clarify' };
    const parsed = simulationSchema.safeParse({
      price: hundredths(match[1]),
      downPayment: 0,
      startMonth: match[4] || today.slice(0, 7),
      options: [{ count: Number(match[2]), rateBps: hundredths(match[3] || '0') }],
    });
    return parsed.success ? { intent: 'simulate', simulation: parsed.data } : { intent: 'clarify' };
  }
}

export function looksLikeQuestion(text: string) {
  const normalized = text
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const hypothetical =
    /\b(simul\w*|hipotetic\w*|como fica\w*|se eu|se comprar|posso comprar|da pra comprar|what if|if i|can i afford|would i)\b/;
  const question =
    /\b(quant[oa]s?|qual|quais|quem me deve|me mostre|me mostra|me diga|consultar|how much|how many|show me|what(?:'s| is| are)|who owes)\b/;
  const topic =
    /^(meu |minha |my )?(saldo|resumo|balanco|previsao|balance|summary|forecast|gastos|faturas?|metas|acertos|expenses|invoices|goals)\b/;
  return (
    normalized.includes('?') ||
    hypothetical.test(normalized) ||
    question.test(normalized) ||
    (topic.test(normalized) && !/\d/.test(normalized.replace(/\b\d{4}-\d{2}\b/g, '')))
  );
}

export function readHelp(english: boolean) {
  return english
    ? 'Quick checks without AI\n/summary · /balance · /expenses · /income · /allowance · /invoices · /installments · /settlements · /goals\nOptional month except for goals, e.g. /expenses 2027-01\n/simulate 1500 10x or /simulate 1500 10x 1.5% 2027-01\n\nWith AI, ask “How much did I spend on food this month?” or “What if I buy a monitor for 1500 on card Blue in 10 installments with 200 down?” Queries and simulations never register purchases.'
    : 'Consultas rápidas sem IA\n/resumo · /saldo · /gastos · /receitas · /vale · /faturas · /parcelas · /acertos · /metas\nMês opcional, exceto para metas. Exemplo /gastos 2027-01\n/simular 1500 10x ou /simular 1500 10x 1,5% 2027-01\n\nCom IA, pergunte “Quanto gastei com alimentação este mês?” ou “E se eu comprar um monitor de 1500 em 10x no cartão ML com 200 de entrada?”. Consultas e simulações nunca cadastram compras.';
}
