import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import type { FinanceRecord } from '../src/finance/finance.schema';
import { AiService } from '../src/integrations/ai.service';
import { answerReadRequest } from '../src/integrations/telegram-query';
import {
  looksLikeQuestion,
  readRequestSchema,
  readShortcut,
} from '../src/integrations/telegram-request';

const date = '2026-12-15';
const owner = randomUUID();
const record = (kind: FinanceRecord['kind'], data: FinanceRecord['data']): FinanceRecord => ({
  kind,
  data,
  id: randomUUID(),
  version: 1,
});
const category = record('categories', { name: 'Food' });
const card = record('cards', { name: 'Blue', limit: 20000 });
const person = record('people', { name: 'ParticipantA', isSelf: false });
const expense = (date: string, amount: number, extra: FinanceRecord['data'] = {}) =>
  record('transactions', {
    description: 'PRIVATE_HISTORY',
    date,
    month: date.slice(0, 7),
    nature: 'expense',
    amount,
    categoryId: category.id,
    status: 'paid',
    ...extra,
  });
const base = [
  category,
  card,
  person,
  expense('2026-11-15', 10000),
  expense('2026-11-16', 97000),
  expense('2026-12-07', 11200, { status: 'posted', month: '2027-01', cardId: card.id }),
  expense('2026-12-16', 33300),
  expense('2026-12-02', 2000, { status: 'cancelled' }),
  expense('2026-12-04', 4100, { status: 'planned' }),
  expense('2026-12-01', 2200, { categoryId: undefined, personId: person.id }),
  expense('2026-12-05', 1400, { nature: 'invoice_payment', cardId: card.id }),
  expense('2026-12-05', 1600, { nature: 'transfer' }),
  expense('2026-12-05', 55500, { nature: 'income' }),
  record('benefits', { month: '2026-11', nature: 'adjustment', amount: 4500 }),
  record('benefits', { month: '2026-12', nature: 'income', amount: 50000 }),
  record('benefits', { month: '2026-12', nature: 'expense', amount: 7500 }),
  record('invoices', { month: '2026-12', cardId: card.id, reportedTotal: 10400 }),
  record('accounts', { name: 'Wallet', openingMonth: '2026-01', openingBalance: 12345 }),
  record('installments', {
    startMonth: '2026-11',
    active: true,
    description: 'Plan',
    count: 2,
    cardId: card.id,
    amount: 2000,
    finalAmount: 2001,
    nature: 'expense',
  }),
];
const command = (text: string, english = false) =>
  answerReadRequest(
    readShortcut(text, date)!,
    owner,
    base,
    text,
    english,
    english ? 'USD' : 'BRL',
    date,
  );

test('shortcuts return recorded balances, forecast, benefit corrections, invoices and installments in the selected locale', () => {
  assert.match(command('/saldo'), /Wallet · R\$\s*123,45/);
  assert.match(command('/allowance', true), /Accumulated balance \$470.00/);
  assert.match(command('/vale 2026-11'), /Saldo acumulado R\$\s*45,00/);
  assert.match(command('/resumo'), /Saldo livre previsto/);
  assert.match(command('/gastos'), /R\$\s*134,00/);
  assert.match(command('/receitas'), /R\$\s*555,00/);
  assert.match(
    command('/invoices', true),
    /Blue · Forecast \$20.01\nReported \$104.00\nPaid \$14.00 · Remaining \$90.00/,
  );
  assert.match(command('/parcelas'), /Plan · R\$\s*20,01 · 2\/2/);
  assert.match(command('/acertos'), /ParticipantA · A receber R\$\s*22,00/);
  assert.match(command('/goals', true), /No matching records/);
  assert.match(command('/simular 500'), /\/simular 1500 10x/);
  for (const invalid of [
    '/saldo 2026-99',
    '/gastos 2026-12 extra',
    '/simular 500',
    '/simular 4 601x',
    '/simular -10 3x',
    '/simular 10 2x -1%',
  ]) {
    assert.equal(readShortcut(invalid, date)?.intent, 'clarify');
  }
});

test('category spending matches the same elapsed period, validates references and omits transaction details', () => {
  const request = {
    intent: 'query',
    topic: 'expenses',
    month: '2026-12',
    filterId: category.id,
  } as const;
  const answer = (filterId: string) =>
    answerReadRequest(
      { ...request, filterId },
      owner,
      base,
      'How much did I spend on food?',
      true,
      'USD',
      date,
    );
  assert.match(
    answer(category.id),
    /\$112.00.*\n2026-11-01 → 2026-11-15 · \$100.00\nChange · \+12%/,
  );
  assert.doesNotMatch(answer(category.id), /PRIVATE_HISTORY/);
  for (const id of [person.id, randomUUID()]) assert.match(answer(id), /Nothing saved/);
  const due = { ...request, topic: 'settlements', filterId: person.id } as const;
  assert.match(
    answerReadRequest(due, owner, base, 'Who owes me?', true, 'USD', date),
    /Nothing saved/,
  );
  assert.match(
    answerReadRequest(due, owner, base, 'What does ParticipantA owe?', true, 'USD', date),
    /Receive \$22.00/,
  );
  assert.equal(readRequestSchema.safeParse({ ...request, userId: randomUUID() }).success, false);
});

test('Telegram uses the native simulator for cents, financing, warnings, comparisons and bounded long plans', () => {
  const copy = structuredClone(base);
  const simple = command('/simulate 100 3x 0% 2027-01', true);
  assert.match(simple, /2 × \$33.33 \+ \$33.34/);
  assert.match(simple, /Ends 2027-03/);
  assert.match(command('/simular 100 2x 10%'), /Juros R\$\s*15,24/);
  const input = {
    intent: 'simulate',
    simulation: {
      price: 120000,
      downPayment: 20000,
      downPaymentDate: date,
      startMonth: '2027-01',
      cardId: card.id,
      options: [
        { count: 3, rateBps: 0 },
        { count: 2, rateBps: 1000 },
      ],
    },
  } as const;
  const report = answerReadRequest(
    readRequestSchema.parse(input),
    owner,
    base,
    'What if?',
    true,
    'USD',
    date,
  );
  assert.match(report, /Down payment \$200.00/);
  assert.match(report, /Total \$1,352.38/);
  assert.match(report, /A saves \$152.38/);
  assert.match(report, /Negative months/);
  assert.match(report, /Above card limit in 2027-01/);
  assert.match(report, /Before → A \| B/);
  const long = command('/simular 12000 600x 1,50%');
  assert.ok(long.length < 4096);
  assert.match(long, /primeiras 12 linhas/);
  assert.deepEqual(base, copy);
});

test('questions and simulations use one structured AI request without sharing financial rows, balances or provider answers', async () => {
  const previous = globalThis.fetch;
  const ai = new AiService();
  const credential = {
    provider: 'deepseek' as const,
    model: 'test',
    apiKey: randomBytes(16).toString('hex'),
  };
  const query = { intent: 'query', topic: 'allowance', month: '2026-12' };
  let result: unknown = query;
  let calls = 0;
  try {
    globalThis.fetch = async (_, options) => {
      calls++;
      const body = JSON.parse(String(options?.body));
      assert.doesNotMatch(
        JSON.stringify(body.messages),
        /PRIVATE_HISTORY|ParticipantA|12345|openingBalance|reportedTotal/,
      );
      const content = typeof result === 'string' ? result : JSON.stringify(result);
      return Response.json({ choices: [{ message: { content } }] });
    };
    const ask = (text: string) =>
      ai.interpretMessage(credential, text, base, 'Brazilian Portuguese', 'BRL');
    assert.deepEqual(await ask('Quanto ainda tenho no vale?'), query);
    const simulation = {
      intent: 'simulate',
      simulation: {
        price: 150000,
        downPayment: 0,
        startMonth: '2026-12',
        options: [{ count: 10, rateBps: 0 }],
      },
    };
    const fenced = {
      ...simulation,
      simulation: { ...simulation.simulation, cardId: null, downPaymentDate: null },
    };
    result = '```json\n' + JSON.stringify(fenced) + '\n```';
    assert.deepEqual(
      await ask('Se eu comprar um monitor de 1500 em 10 vezes, como fica'),
      simulation,
    );
    result = { description: 'Untrusted purchase', amount: 30000, cardId: card.id };
    assert.deepEqual(await ask('Simule um monitor de 300 em 2x'), { intent: 'clarify' });
    result = { ...query, answer: 'invented balance' };
    assert.deepEqual(await ask('How much is left?'), { intent: 'clarify' });
    assert.equal(calls, 4);
    for (const entry of [
      'Mercado 50 no vale alimentação',
      'Cartão ML 150 em 10x',
      'Receita 35 na conta A',
      'Streaming mensal 20 no cartão',
      'Consulta médica 250 no cartão',
    ])
      assert.equal(looksLikeQuestion(entry), false);
  } finally {
    globalThis.fetch = previous;
  }
});
