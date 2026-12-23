import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthService } from '../src/auth/auth.service';
import { DatabaseService } from '../src/database/database.service';
import { FinanceService } from '../src/finance/finance.service';
import { AiService } from '../src/integrations/ai.service';
import { IntegrationRepository } from '../src/integrations/integration.repository';
import { IntegrationService } from '../src/integrations/integration.service';
import { TelegramClient } from '../src/integrations/telegram.client';
import { BotReply, entryResponseSchema } from '../src/integrations/integration.schema';

const benefit = {
  description: 'Padaria',
  amount: 1250,
  paymentType: 'meal_allowance',
  date: '2026-10-12',
  month: '2026-10',
  accountId: null,
  cardId: null,
  categoryId: null,
  clarification: null,
};

test('batch responses reject partial, oversized and invalid lists', () => {
  for (const entries of [
    [],
    [benefit],
    Array(7).fill(benefit),
    [benefit, { ...benefit, amount: -1 }],
  ]) {
    assert.equal(entryResponseSchema.safeParse({ entries }).success, false);
  }
  assert.equal(entryResponseSchema.safeParse({ entries: Array(6).fill(benefit) }).success, true);
});

test(
  'Telegram batches isolate owners and ledgers, support review, and commit pending items atomically',
  { timeout: 45000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'finance-batches-'));
    const previous = process.env;
    process.env = {
      ...previous,
      DATA_DIRECTORY: directory,
      DATABASE_URL: '',
      INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    };
    const database = new DatabaseService();
    t.after(async () => {
      await database.onModuleDestroy();
      process.env = previous;
      await rm(directory, { recursive: true });
    });
    await database.onModuleInit();
    const auth = new AuthService(database);
    const finance = new FinanceService(database);
    const service = new IntegrationService(
      new IntegrationRepository(database),
      new AiService(),
      finance,
      new TelegramClient(),
    );
    async function connect(actor: number) {
      const { user } = await auth.register('Owner', `user${actor}@example.test`, randomUUID());
      await service.saveAi(user.id, {
        provider: 'deepseek',
        model: 'test',
        apiKey: randomUUID(),
        consent: true,
      });
      await database.query('UPDATE integration_settings SET telegram_user_id=$1 WHERE user_id=$2', [
        String(actor),
        user.id,
      ]);
      return user.id;
    }
    const owner = await connect(101);
    const other = await connect(202);
    const card = await finance.save(owner, 'cards', { name: 'Mercado Pago' });
    const account = await finance.save(owner, 'accounts', {
      name: 'Conta',
      openingMonth: '2026-10',
    });
    const foreignCard = await finance.save(other, 'cards', { name: 'Other' });
    const fuel = {
      ...benefit,
      description: 'Gasolina',
      paymentType: 'regular',
      cardId: card.id,
      amount: 8000,
    };
    const cash = {
      ...benefit,
      description: 'Feira',
      paymentType: 'regular',
      accountId: account.id,
      amount: 3100,
    };
    const grocery = { ...benefit, description: 'Mercado', amount: 7050 };
    let output: unknown = { entries: [benefit, fuel, cash] };
    const fetch = t.mock.method(
      globalThis,
      'fetch',
      async (_url: unknown, options: RequestInit) => {
        const body = JSON.parse(String(options.body));
        assert.match(body.messages[0].content, /MULTIPLE entries/);
        assert.ok(body.max_tokens > 800);
        return Response.json({
          choices: [{ message: { content: JSON.stringify(output) }, finish_reason: 'stop' }],
        });
      },
    );
    async function send(update: number, text: string) {
      await database.query('UPDATE integration_settings SET ai_last_at=NULL WHERE user_id=$1', [
        owner,
      ]);
      return service.handle({
        update_id: update,
        message: {
          message_id: update,
          chat: { id: 101, type: 'private' },
          from: { id: 101 },
          text,
        },
      });
    }
    let callbackId = 500;
    const click = (data: string, actor = 101) =>
      service.handle({
        update_id: ++callbackId,
        callback_query: {
          id: String(callbackId),
          from: { id: actor },
          data,
          message: { message_id: 1, chat: { id: actor, type: 'private' } },
        },
      });
    const action = (reply: BotReply | null, prefix: string, index = 0) => {
      const button = reply?.buttons
        ?.flat()
        .filter((item) => item.callback_data.startsWith(prefix + ':'))[index];
      assert.ok(button, reply?.text);
      return button.callback_data;
    };
    const records = async () =>
      (await finance.list(owner)).filter((r) =>
        ['transactions', 'benefits', 'installments'].includes(r.kind),
      );
    const text = 'Padaria 12,50 no VA e gasolina 80 no ML, feira 31 na Conta';
    const preview = await send(1, text);
    assert.match(preview!.text, /Vale-alimentação/);
    assert.match(preview!.text, /Mercado Pago/);
    assert.match(preview!.text, /Conta/);
    assert.deepEqual((await send(1, text))?.buttons, preview?.buttons);
    assert.equal(fetch.mock.callCount(), 1);
    const all = action(preview, 'confirmall');
    assert.equal((await click(action(preview, 'review'), 202))?.buttons, undefined);
    await click(all, 202);
    assert.equal((await records()).length, 0);
    const item = await click(action(preview, 'review', 1));
    assert.match(item!.text, /Gasolina/);
    assert.doesNotMatch(item!.text, /Padaria/);
    await click(action(item, 'cancel'));
    await Promise.all([click(all), click(all)]);
    assert.deepEqual((await records()).map((r) => r.kind).sort(), ['benefits', 'transactions']);
    assert.equal((await records()).find((r) => r.kind === 'benefits')!.data.amount, 1250);
    assert.equal(
      (await records()).find((r) => r.kind === 'transactions')!.data.accountId,
      account.id,
    );

    output = { entries: [benefit, grocery] };
    const pair = await send(2, 'Padaria 12,50 e mercado 70,50 ambos no VA');
    const individual = await click(action(pair, 'review'));
    await click(action(individual, 'confirm'));
    await click(action(pair, 'confirmall'));
    await click(action(individual, 'confirm'));
    assert.deepEqual(
      (await records())
        .filter((r) => r.kind === 'benefits')
        .map((r) => r.data.amount)
        .sort(),
      [1250, 1250, 7050],
    );
    const cancelled = await send(3, 'Padaria 12,50 no VA\nMercado 70,50 no VA');
    await click(action(cancelled, 'cancelall'));
    await click(action(cancelled, 'confirmall'));
    assert.equal((await records()).length, 4);

    output = { entries: [benefit, { ...fuel, cardId: foreignCard.id }] };
    assert.equal((await send(4, text))?.buttons, undefined);
    output = { entries: [benefit, { ...fuel, clarification: 'Qual cartão?' }] };
    assert.equal((await send(5, text))?.text, 'Qual cartão?');
    assert.equal(
      (await database.query('SELECT id FROM telegram_drafts WHERE update_id IN (4,5)')).length,
      0,
    );
    output = { entries: [benefit, { ...fuel, installments: 3 }] };
    const plan = await send(6, 'Padaria 12,50 no VA e gasolina 80 em 3x no ML');
    const confirm = action(plan, 'confirmall');
    await database.query(
      "ALTER TABLE records ADD CONSTRAINT test_rollback CHECK (kind <> 'installments')",
    );
    await click(confirm);
    assert.equal((await records()).length, 4);
    await database.query('ALTER TABLE records DROP CONSTRAINT test_rollback');
    await click(confirm);
    assert.equal((await records()).length, 6);
    assert.equal((await records()).find((r) => r.kind === 'installments')!.data.count, 3);
    assert.equal(fetch.mock.callCount(), 6);

    output = { entries: [benefit, cash, { ...fuel, recurrence: 'monthly' }] };
    const mixed = 'Padaria 12,50 no VA, feira 31 na Conta e gasolina 80 mensal no ML';
    const initial = await send(7, mixed);
    const reviewed = await click(action(initial, 'review'));
    await click(action(reviewed, 'cancel'));
    const resumed = await send(7, mixed);
    assert.equal(action(resumed, 'confirmall'), action(initial, 'confirmall'));
    await click(action(resumed, 'confirmall'));
    assert.equal((await finance.list(owner)).filter((r) => r.kind === 'recurring').length, 1);
    assert.equal((await records()).length, 7);
    assert.equal(fetch.mock.callCount(), 7);

    output = { clarification: 'Qual foi o valor da segunda compra?' };
    assert.equal((await send(8, text))?.text, 'Qual foi o valor da segunda compra?');
    assert.equal(
      (await database.query('SELECT id FROM telegram_drafts WHERE update_id=8')).length,
      0,
    );
  },
);
