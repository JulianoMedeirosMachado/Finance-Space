import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarEvents } from '../src/finance/calendar';
import { summarize } from '../src/finance/calculations';
import type { FinanceData, FinanceRecord } from '../src/finance/finance.schema';

const month = '2028-02';
const record = (id: string, kind: FinanceRecord['kind'], data: FinanceData): FinanceRecord => ({
  id,
  kind,
  data,
  version: 1,
});
const card = record('card', 'cards', { name: 'Blue', closingDay: 20, dueDay: 31 });
const transaction = (id: string, date: string, amount: number, data: FinanceData = {}) =>
  record(id, 'transactions', {
    description: id,
    month,
    date,
    amount,
    nature: 'expense',
    status: 'posted',
    ...data,
  });
const payment = (id: string, date: string, amount: number, status = 'paid') =>
  transaction(id, date, amount, {
    cardId: card.id,
    accountId: 'bank',
    nature: 'invoice_payment',
    status,
  });
const charge = transaction('charge', '2028-01-24', 10000, { cardId: card.id, accountId: 'bank' });
const calendar = (records: FinanceRecord[], period = month) =>
  calendarEvents(records, summarize(records, period));
const amounts = (records: FinanceRecord[], period = month) =>
  calendar(records, period)
    .filter((item) => item.flow !== 'neutral')
    .map(({ date, flow, amount }) => [date, flow, amount]);

test('purchases, recurring charges, investments and final installments share one statement on its due day', () => {
  const records = [
    card,
    charge,
    record('subscription', 'recurring', {
      startMonth: month,
      day: 17,
      active: true,
      amount: 500,
      cardId: card.id,
      nature: 'expense',
    }),
    record('plan', 'installments', {
      startMonth: '2028-01',
      count: 2,
      active: true,
      amount: 1000,
      finalAmount: 1001,
      cardId: card.id,
      nature: 'expense',
    }),
    transaction('fund', '2028-02-13', 2300, { cardId: card.id, nature: 'investment' }),
    transaction('cancelled', '2028-02-01', 300, { cardId: card.id, status: 'cancelled' }),
    transaction('direct', '2028-02-29', 400),
  ];
  assert.deepEqual(
    calendar(records, '2028-01').map((event) => [event.date, event.amount]),
    [['2028-01-31', 1000]],
  );
  assert.deepEqual(amounts(records), [
    ['2028-02-29', 'outflow', 400],
    ['2028-02-29', 'invoice', 13801],
  ]);
});

test('bank totals override forecasts and only the remainder is due after early, partial or late payments', () => {
  const records = [
    card,
    charge,
    record('bill', 'invoices', { month, cardId: card.id, reportedTotal: 12000 }),
    payment('early', '2028-01-31', 1000),
    payment('partial', '2028-02-10', 2000, 'posted'),
    payment('plan', '2028-02-25', 9000, 'planned'),
    payment('void', '2028-02-11', 1000, 'cancelled'),
  ];
  assert.deepEqual(amounts(records, '2028-01'), [['2028-01-31', 'invoice', 1000]]);
  assert.deepEqual(amounts(records), [
    ['2028-02-10', 'invoice', 2000],
    ['2028-02-29', 'invoice', 9000],
  ]);
  assert.equal(calendar(records).find((event) => event.id === 'plan')?.flow, 'neutral');
  records.push(payment('late', '2028-03-01', 9000));
  assert.deepEqual(amounts(records), [
    ['2028-02-10', 'invoice', 2000],
    ['2028-02-29', 'invoice', 0],
  ]);
  assert.deepEqual(amounts(records, '2028-03'), [['2028-03-01', 'invoice', 9000]]);
  records.push(payment('overpaid', '2028-03-02', 1000));
  assert.equal(calendar(records).find((event) => event.id === card.id)?.amount, 0);
});

test('missing dates stay undated, cards remain separate and a zero reported total is respected', () => {
  const events = calendar([
    card,
    charge,
    record('zero', 'invoices', { month, cardId: card.id, reportedTotal: 0 }),
    record('second', 'cards', { name: 'Green', closingDay: 5 }),
    record('other', 'invoices', { month, cardId: 'second', reportedTotal: 6000 }),
    record('empty', 'cards', { name: 'Empty', dueDay: 10 }),
    record('non-card', 'installments', {
      startMonth: month,
      nature: 'expense',
      amount: 1200,
      count: 3,
      active: true,
    }),
  ]);
  assert.deepEqual(
    events.map((item) => [item.id, item.date, item.amount]),
    [
      ['card', '2028-02-29', 0],
      ['non-card:2028-02', null, 1200],
      ['second', null, 6000],
    ],
  );
});

test('direct cash uses dates, preserves schedule overrides and excludes transfers, benefits and goals from totals', () => {
  const records = [
    record('salary', 'income', { startMonth: month, day: 1, amount: 10000, active: true }),
    transaction('received', '2028-03-02', 9700, { sourceId: 'salary', nature: 'income' }),
    transaction('other', '2028-02-02', 2300, { month: '2028-01' }),
    transaction('transfer', '2028-02-09', 700, { nature: 'transfer' }),
    transaction('refund', '2028-02-12', -500),
    transaction('cancelled', '2028-02-10', 400, { status: 'cancelled' }),
    record('rent', 'recurring', {
      startMonth: month,
      active: true,
      nature: 'expense',
      amount: 8000,
      day: 31,
    }),
    record('received-share', 'settlements', {
      date: '2028-02-03',
      month,
      amount: 250,
      status: 'paid',
    }),
    record('sent-share', 'settlements', {
      date: '2028-02-06',
      month,
      amount: -320,
      status: 'planned',
    }),
    record('credit', 'benefits', { date: '2028-02-15', month, nature: 'income', amount: 1000 }),
    record('saving', 'goalContributions', { date: '2028-02-17', amount: 300 }),
  ];
  assert.deepEqual(amounts(records), [
    ['2028-02-02', 'outflow', 2300],
    ['2028-02-03', 'inflow', 250],
    ['2028-02-06', 'outflow', 320],
    ['2028-02-12', 'inflow', 500],
    ['2028-02-29', 'outflow', 8000],
  ]);
  assert.equal(calendar(records).find((event) => event.id === 'transfer')?.flow, 'neutral');
  assert.ok(
    calendar(records, '2028-03').some((event) => event.id === 'received' && event.amount === 9700),
  );
});
