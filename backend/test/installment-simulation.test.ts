import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { summarize } from '../src/finance/calculations';
import type { FinanceRecord } from '../src/finance/finance.schema';
import {
  purchaseRecords,
  quote,
  simulatePurchase,
  simulationSchema,
} from '../src/finance/installment-simulation';

const cardId = randomUUID();
const input = {
  price: 12000,
  downPayment: 2000,
  downPaymentDate: '2026-11-30',
  startMonth: '2026-12',
  cardId,
  options: [
    { count: 3, rateBps: 0 },
    { count: 2, rateBps: 1000 },
  ],
};
const record = (
  kind: FinanceRecord['kind'],
  data: FinanceRecord['data'],
  id = randomUUID(),
): FinanceRecord => ({ id, kind, data, version: 1 });

test('compares fixed payments, interest, final cents and planned balances without writing records', () => {
  const person = record('people', { name: 'Participant', isSelf: false });
  const records = [
    person,
    record('cards', { limit: 5000 }, cardId),
    record('income', { startMonth: '2026-01', amount: 4000, active: true }),
    record('recurring', {
      startMonth: '2026-12',
      nature: 'expense',
      amount: 1000,
      active: true,
      cardId,
    }),
    record('transactions', {
      nature: 'expense',
      personId: person.id,
      amount: 900,
      month: '2026-12',
    }),
    record('transactions', { nature: 'investment', amount: 100, month: '2026-12' }),
  ];
  const original = structuredClone(records);
  const { quotes, rows, revision } = simulatePurchase('owner', records, input);
  assert.deepEqual(records, original);
  assert.deepEqual(quotes[0], {
    count: 3,
    amount: 3333,
    finalAmount: 3334,
    interest: 0,
    total: 12000,
    endMonth: '2027-02',
  });
  assert.deepEqual(quotes[1], {
    count: 2,
    amount: 5762,
    finalAmount: 5762,
    interest: 1524,
    total: 13524,
    endMonth: '2027-01',
  });
  assert.deepEqual(
    rows.map((r) => r.before),
    [4000, 2900, 3000, 3000],
  );
  assert.deepEqual(
    rows.map((r) => r.payments[0].balance),
    [2000, -433, -333, -334],
  );
  assert.deepEqual(
    rows.map((r) => r.payments[1].invoice),
    [0, 6762, 6762, 1000],
  );
  for (const selected of [0, 1]) {
    const { schedule, downPayment } = purchaseRecords({
      simulation: input,
      selected,
      description: 'Purchase',
      revision,
    });
    const saved = [
      ...records,
      record('installments', schedule),
      record('transactions', downPayment!),
    ];
    assert.equal(downPayment!.status, 'planned');
    assert.equal(downPayment!.cardId, undefined);
    for (const row of rows) {
      const after = summarize(saved, row.month);
      assert.equal(after.freeBalance, row.payments[selected].balance);
      assert.equal(after.cards[0].predicted, row.payments[selected].invoice);
    }
  }
});

test('a same-month down payment and first installment replace historical fallback only once', () => {
  const records = [record('history', { month: input.startMonth, nature: 'income', amount: 5000 })];
  const { rows } = simulatePurchase('owner', records, {
    ...input,
    cardId: undefined,
    downPaymentDate: '2026-12-10',
  });
  assert.equal(rows.length, 3);
  assert.equal(rows[0].historical, true);
  assert.equal(rows[0].before, 5000);
  assert.deepEqual(rows[0].payments[0], { payment: 5333, balance: -5333, invoice: null });
});

test('rejects invalid prices, terms, overflowing plans and references outside the workspace', () => {
  for (const change of [
    { price: 100.5 },
    { downPayment: 12000 },
    { downPaymentDate: '2027-01-01' },
    { options: [] },
    { options: [{ count: 601, rateBps: 0 }] },
    { options: [{ count: 3, rateBps: -1 }] },
    { userId: randomUUID() },
  ]) {
    assert.equal(simulationSchema.safeParse({ ...input, ...change }).success, false);
  }
  assert.throws(() => simulatePurchase('owner', [], input));
  assert.throws(() => quote({ ...input, price: 2002 }, 0));
  assert.throws(() => quote({ ...input, startMonth: '9999-12' }, 0));
  assert.throws(() => quote({ ...input, price: 100_000_000_000 }, 1));
  const maxTerm = quote({ ...input, price: 200000, options: [{ count: 600, rateBps: 1 }] }, 0);
  assert.equal(maxTerm.total, maxTerm.amount * 599 + maxTerm.finalAmount + input.downPayment);
});
