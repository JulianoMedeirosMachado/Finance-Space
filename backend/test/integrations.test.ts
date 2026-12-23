import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthService } from '../src/auth/auth.service';
import { translateMessage } from '../src/common/language';
import { DatabaseService } from '../src/database/database.service';
import { FinanceService } from '../src/finance/finance.service';
import { monthlyEntries } from '../src/finance/calculations';
import { AiService, AiCredential } from '../src/integrations/ai.service';
import { SecretVault } from '../src/integrations/secret-vault';
import { IntegrationRepository } from '../src/integrations/integration.repository';
import { IntegrationService } from '../src/integrations/integration.service';
import { TelegramClient } from '../src/integrations/telegram.client';
import { TelegramWorker } from '../src/integrations/telegram.worker';
import {
  aiSettingsSchema,
  BotReply,
  EntryProposal,
  TelegramUpdate,
} from '../src/integrations/integration.schema';

test('AI secrets are authenticated, owner-bound and fail closed without a valid server key', () => {
  const previous = process.env.INTEGRATION_ENCRYPTION_KEY;
  try {
    process.env.INTEGRATION_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    const vault = new SecretVault();
    const secret = randomBytes(30).toString('hex');
    const encrypted = vault.encrypt(secret, 'owner');
    assert.ok(!encrypted.includes(secret));
    assert.equal(vault.decrypt(encrypted, 'owner'), secret);
    assert.throws(() => vault.decrypt(encrypted, 'another-owner'));
    const parts = encrypted.split('.');
    parts[1] = randomBytes(16).toString('base64');
    assert.throws(() => vault.decrypt(parts.join('.'), 'owner'));
    delete process.env.INTEGRATION_ENCRYPTION_KEY;
    assert.equal(vault.available(), false);
    assert.throws(() => vault.encrypt(secret, 'owner'));
    assert.equal(
      aiSettingsSchema.safeParse({ provider: 'deepseek', model: 'model', consent: false }).success,
      false,
    );
  } finally {
    if (previous === undefined) {
      delete process.env.INTEGRATION_ENCRYPTION_KEY;
    } else {
      process.env.INTEGRATION_ENCRYPTION_KEY = previous;
    }
  }
});

test('AI adapter uses fixed HTTPS endpoints, minimal catalogs, JSON validation and redacted provider errors', async () => {
  const previous = globalThis.fetch;
  const credential: AiCredential = {
    provider: 'openrouter',
    model: 'vendor/model',
    apiKey: randomBytes(20).toString('hex'),
  };
  try {
    let output = '{"ok":true}';
    let called = '';
    let request: any;
    globalThis.fetch = async (url, options) => {
      called = String(url);
      request = JSON.parse(String(options?.body));
      assert.equal(
        new Headers(options?.headers).get('Authorization'),
        `Bearer ${credential.apiKey}`,
      );
      return new Response(JSON.stringify({ choices: [{ message: { content: output } }] }), {
        status: 200,
      });
    };
    const ai = new AiService();
    await ai.test(credential);
    assert.equal(called, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(request.provider.data_collection, 'deny');
    assert.equal(request.provider.allow_fallbacks, false);
    assert.equal(request.provider.require_parameters, true);
    assert.equal(request.provider.zdr, undefined);
    assert.deepEqual(request.plugins, [{ id: 'web', enabled: false }]);
    assert.equal(request.response_format.type, 'json_object');
    assert.equal(request.max_tokens, 800);
    await ai.test({ ...credential, openRouterZdr: true });
    assert.equal(request.provider.zdr, true);
    assert.equal(request.provider.data_collection, 'deny');
    const nano = { ...credential, provider: 'nanogpt' as const };
    await ai.test(nano);
    assert.equal(called, 'https://api.nano-gpt.com/api/v1/chat/completions');
    assert.equal(request.provider, undefined);
    assert.equal(request.plugins, undefined);
    assert.equal(request.thinking, undefined);
    assert.equal(request.model, nano.model);
    assert.equal(request.response_format.type, 'json_object');
    assert.equal(request.stream, false);
    assert.equal(request.memory, false);
    assert.equal(request.web_search, false);
    assert.deepEqual(request.reasoning, { exclude: true });
    output = JSON.stringify({ intent: 'query', topic: 'balance', month: '2026-10' });
    assert.deepEqual(
      await ai.interpretMessage(nano, 'What is my balance?', [], 'English'),
      JSON.parse(output),
    );
    output = JSON.stringify({
      title: 'Monthly review',
      summary: 'Income exceeded recorded expenses this month.',
      findings: [
        {
          title: 'Spending',
          detail: 'Recorded expenses were below income.',
          suggestion: 'Review the remaining planned payments.',
        },
      ],
    });
    assert.equal((await ai.insights(nano, {}, 'English')).title, 'Monthly review');
    assert.equal(request.max_tokens, 2200);
    output = JSON.stringify({
      description: 'Paper',
      amount: 2290,
      date: '2026-10-23',
      month: '2026-10',
      accountId: null,
      cardId: randomUUID(),
      categoryId: null,
      clarification: null,
    });
    const paper = await ai.interpret(nano, 'Paper 22,90', [], 'English');
    assert.ok('amount' in paper);
    assert.equal(paper.amount, 2290);
    await ai.interpret(
      { ...credential, provider: 'deepseek' },
      'Paper 22,90',
      [
        {
          id: randomUUID(),
          kind: 'accounts',
          data: { name: 'Checking', openingBalance: 987654321 },
          version: 1,
        },
      ],
      'English',
    );
    assert.equal(called, 'https://api.deepseek.com/chat/completions');
    assert.ok(!JSON.stringify(request).includes('987654321'));
    assert.ok(!JSON.stringify(request.messages).includes(credential.apiKey));
    const instructions = request.messages[0].content;
    assert.match(instructions, /recognize abbreviations, initials, nicknames/);
    assert.match(instructions, /"ML", "MP" or "Mercado Livre"/);
    assert.match(instructions, /prefer an exact match/);
    assert.match(instructions, /Distinguish merchants from payment instruments/);
    assert.match(instructions, /Only use exact IDs from the catalog/);
    assert.match(instructions, /amountBasis="per_installment"/);
    assert.match(instructions, /server divides the remainder equally/);
    assert.match(instructions, /nature="income"/);
    assert.match(instructions, /paymentType="meal_allowance"/);
    assert.match(
      instructions,
      /Food, grocery shopping, a merchant or a benefit-card brand alone does NOT imply this benefit/,
    );
    assert.match(instructions, /recurrence="monthly"/);
    assert.match(instructions, /Other frequencies \(weekly, yearly, etc.\) are unsupported/);
    const personId = randomUUID();
    output = JSON.stringify({ ...JSON.parse(output), personId, personMentioned: true });
    const assigned = await ai.interpret(
      credential,
      'ParticipantA, shoes 300 on ML',
      [
        {
          id: personId,
          kind: 'people',
          data: { name: 'ParticipantA PRIVATE_SURNAME', isSelf: false },
          version: 1,
        },
        {
          id: randomUUID(),
          kind: 'people',
          data: { name: 'PRIVATE_OTHER', isSelf: false },
          version: 1,
        },
        {
          id: randomUUID(),
          kind: 'people',
          data: { name: 'PRIVATE_SELF', isSelf: true },
          version: 1,
        },
      ],
      'English',
    );
    assert.ok('personId' in assigned);
    assert.equal(assigned.personId, personId);
    assert.equal(assigned.personMentioned, true);
    assert.ok(JSON.stringify(request.messages).includes(personId));
    assert.ok(!JSON.stringify(request.messages).includes('PRIVATE_'));
    output = JSON.stringify({
      ...JSON.parse(output),
      nature: 'income',
      recurrence: 'monthly',
      day: 5,
      endMonth: null,
      accountId: randomUUID(),
      cardId: null,
      personId: null,
      personMentioned: false,
    });
    const monthlyIncome = await ai.interpret(
      credential,
      'Salary monthly into Checking',
      [],
      'English',
    );
    assert.ok('nature' in monthlyIncome);
    assert.equal(monthlyIncome.nature, 'income');
    assert.equal(monthlyIncome.recurrence, 'monthly');
    assert.equal(monthlyIncome.day, 5);
    assert.equal(request.max_tokens, 800);
    output = JSON.stringify({
      ...JSON.parse(output),
      nature: 'expense',
      recurrence: 'none',
      day: null,
      cardId: randomUUID(),
      accountId: null,
      participants: [
        { personId: null, isSelf: true, percentage: null },
        { personId, isSelf: false, percentage: 50 },
      ],
    });
    const extractedSplit = await ai.interpret(
      credential,
      'Gas me and ParticipantA; ParticipantA pays 50%',
      [],
      'English',
    );
    assert.ok('participants' in extractedSplit);
    assert.equal(extractedSplit.participants.length, 2);
    assert.equal(extractedSplit.participants[0].percentage, null);
    assert.equal(extractedSplit.participants[1].percentage, 50);
    for (const nature of ['expense', 'income']) {
      output = JSON.stringify({
        description: 'Meal allowance',
        paymentType: 'meal_allowance',
        nature,
        amount: 2290,
        date: '2026-10-23',
        month: '2026-10',
        accountId: null,
        cardId: null,
        categoryId: null,
        clarification: null,
      });
      const benefit = await ai.interpret(credential, 'Meal allowance 22.90', [], 'English');
      assert.ok('paymentType' in benefit);
      assert.equal(benefit.paymentType, 'meal_allowance');
      assert.equal(benefit.nature, nature);
      assert.equal(benefit.cardId, null);
    }
    await ai.interpret(credential, 'Groceries 22.90', [], 'English', 'USD');
    assert.match(request.messages[0].content, /account display currency is USD/);
    output = JSON.stringify({
      title: 'Summary',
      summary: 'Only aggregate data is used.',
      findings: [
        {
          title: 'Budget',
          detail: 'Review recorded commitments.',
          suggestion: 'Check the next reporting month.',
        },
      ],
    });
    await ai.insights(credential, { currency: 'BRL', recordedCashBalance: 10000 }, 'English');
    assert.equal(request.max_tokens, 2200);
    assert.deepEqual(JSON.parse(request.messages[1].content), {
      currency: 'BRL',
      recordedCashBalance: 10000,
    });
    assert.ok(!JSON.stringify(request.messages).includes(credential.apiKey));
    await ai.insights(
      credential,
      { currency: 'USD', recordedCashBalance: 10000 },
      'Brazilian Portuguese',
    );
    assert.match(request.messages[0].content, /hundredths of USD/);
    assert.doesNotMatch(request.messages[0].content, /BRL|reais/);
    output = JSON.stringify({ amount: -100 });
    await assert.rejects(ai.insights(credential, {}, 'English'));
    await assert.rejects(ai.interpret(credential, 'bad input', [], 'English'));
    globalThis.fetch = async () => new Response(credential.apiKey, { status: 401 });
    await assert.rejects(
      ai.test(credential),
      (error) => error instanceof Error && !error.message.includes(credential.apiKey),
    );
  } finally {
    globalThis.fetch = previous;
  }
});

test('OpenRouter blocks online variants before sending even previously saved models', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null));
  const ai = new AiService();
  const config = { provider: 'openrouter' as const, apiKey: randomUUID(), consent: true };
  assert.ok(aiSettingsSchema.safeParse({ ...config, model: 'vendor/model:free' }).success);
  for (const model of [
    'vendor/model:online',
    'vendor/model:free:ONLINE',
    'vendor/model:online:free',
  ]) {
    assert.equal(aiSettingsSchema.safeParse({ ...config, model }).success, false);
    await assert.rejects(ai.test({ ...config, model }), /:online/);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('OpenRouter reports safe localized errors without retries or partial successes', async (t) => {
  const ai = new AiService();
  const credential = {
    provider: 'openrouter' as const,
    apiKey: randomUUID(),
    model: 'vendor/model',
    openRouterZdr: true,
  };
  const secret = credential.apiKey;
  const choice = { message: { content: '{"ok":true}' }, finish_reason: 'stop' };
  const cases: [number, unknown, RegExp][] = [
    [401, null, /valid and active/],
    [402, { error: { message: secret } }, /credits/],
    [402, { error: { metadata: { reason: 'in_flight_budget_exhausted' } } }, /Other requests/],
    [403, {}, /permissions/],
    [404, {}, /supports JSON/],
    [429, {}, /rate limit/],
    [503, { error: { message: 'No endpoints match your data policy ' + secret } }, /privacy/],
    [503, { error: { message: secret } }, /unavailable/],
    [200, { error: { code: 402, message: secret }, choices: [choice] }, /credits/],
    [200, { choices: [{ ...choice, error: { code: '429', message: secret } }] }, /rate limit/],
  ];
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null));
  for (const [status, body, expected] of cases) {
    fetch.mock.mockImplementationOnce(async () => Response.json(body, { status }));
    await assert.rejects(ai.test(credential), (error: Error) => {
      assert.ok(!error.message.includes(secret));
      assert.match(translateMessage(error.message, 'en-US'), expected);
      return true;
    });
  }
  assert.equal(fetch.mock.callCount(), cases.length);
});

class FakeAi extends AiService {
  calls: AiCredential[] = [];
  proposal!: EntryProposal;
  async interpret(credential: AiCredential) {
    this.calls.push(credential);
    return this.proposal;
  }
  async test() {
    return { success: true };
  }
}
class FakeTelegram extends TelegramClient {
  sent: BotReply[] = [];
  fail = false;
  async acknowledge() {}
  async send(reply: BotReply) {
    if (this.fail) {
      throw new Error('Simulated network failure');
    } else {
      this.sent.push(reply);
    }
  }
}
class PausedWorker extends TelegramWorker {
  async drain() {}
}
const message = (
  updateId: number,
  actorId: number,
  text: string,
  type = 'private',
): TelegramUpdate => ({
  update_id: updateId,
  message: {
    message_id: updateId,
    from: { id: actorId, first_name: `Person ${actorId}` },
    chat: { id: actorId, type },
    text,
  },
});
const callback = (updateId: number, actorId: number, action: string): TelegramUpdate => ({
  update_id: updateId,
  callback_query: {
    id: String(updateId),
    from: { id: actorId },
    data: action,
    message: { message_id: 1, chat: { id: actorId, type: 'private' } },
  },
});

test(
  'Telegram linking, tenant isolation, durable retries and confirmations survive restarts without duplicate expenses',
  { timeout: 45000 },
  async () => {
    const names = [
      'DATA_DIRECTORY',
      'DATABASE_URL',
      'INTEGRATION_ENCRYPTION_KEY',
      'TELEGRAM_BOT_TOKEN',
      'TELEGRAM_BOT_USERNAME',
      'TELEGRAM_WEBHOOK_SECRET',
    ] as const;
    const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
    const directory = await mkdtemp(join(tmpdir(), 'finance-integrations-'));
    process.env.DATA_DIRECTORY = directory;
    process.env.DATABASE_URL = '';
    process.env.INTEGRATION_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.TELEGRAM_BOT_TOKEN = `123:${randomBytes(24).toString('base64url')}`;
    process.env.TELEGRAM_BOT_USERNAME = 'finance_test_bot';
    process.env.TELEGRAM_WEBHOOK_SECRET = randomBytes(32).toString('hex');
    let database = new DatabaseService();
    const ai = new FakeAi();
    const telegram = new FakeTelegram();
    const service = () =>
      new IntegrationService(
        new IntegrationRepository(database),
        ai,
        new FinanceService(database),
        telegram,
      );
    try {
      await database.onModuleInit();
      const auth = new AuthService(database);
      const alice = (
        await auth.register('Alice', 'alice@example.test', 'correct-password', 'en-US')
      ).user;
      const bob = (await auth.register('Bob', 'bob@example.test', 'correct-password')).user;
      const aliceKey = randomBytes(25).toString('hex');
      const bobKey = randomBytes(25).toString('hex');
      await service().saveAi(alice.id, {
        provider: 'deepseek',
        model: 'model-a',
        apiKey: aliceKey,
        consent: true,
      });
      await service().saveAi(bob.id, {
        provider: 'openrouter',
        model: 'vendor/model-b',
        openRouterZdr: true,
        apiKey: bobKey,
        consent: true,
      });
      await service().saveAi(alice.id, { provider: 'deepseek', model: 'model-a2', consent: true });
      await assert.rejects(
        service().saveAi(alice.id, {
          provider: 'openrouter',
          model: 'vendor/model',
          consent: true,
        }),
      );
      assert.ok(!JSON.stringify(await service().status(alice.id)).includes(aliceKey));
      const ciphertext = (
        await database.query('SELECT encrypted_key FROM integration_settings WHERE user_id=$1', [
          alice.id,
        ])
      )[0].encrypted_key;
      assert.notEqual(ciphertext, aliceKey);

      async function link(userId: string, telegramId: number, updateId: number) {
        const otherUserId = userId === alice.id ? bob.id : alice.id;
        const otherStatus = await service().status(otherUserId);
        const url = await service().startLink(userId);
        const token = new URL(url.url).searchParams.get('start')!;
        await service().handle(message(updateId + 1000, 404, '/start'));
        assert.equal((await service().status(userId)).candidate, null);
        await service().handle(message(updateId, telegramId, `/start ${token}`));
        assert.equal((await service().status(userId)).telegram, null);
        assert.equal((await service().status(userId)).candidate?.id, String(telegramId));
        assert.deepEqual(await service().status(otherUserId), otherStatus);
        await assert.rejects(service().confirmLink(otherUserId, String(telegramId)));
        await service().handle(message(updateId + 2000, 404, `/start ${token}`));
        assert.equal((await service().status(userId)).candidate?.id, String(telegramId));
        await assert.rejects(service().confirmLink(userId, '999'));
        await service().confirmLink(userId, String(telegramId));
        assert.equal((await service().status(userId)).candidate, null);
        await assert.rejects(service().confirmLink(userId, String(telegramId)));
      }
      await link(alice.id, 101, 1);
      await link(bob.id, 202, 2);
      await assert.rejects(service().startLink(alice.id));
      assert.equal(await service().handle(message(3, 101, 'ignore', 'group')), null);
      assert.match(
        (await service().handle(message(4, 303, 'unknown')))?.text || '',
        /Connect your account/,
      );

      const finance = new FinanceService(database);
      const card = await finance.save(alice.id, 'cards', { name: 'Mercado Pago' });
      const category = await finance.save(alice.id, 'categories', { name: 'Hygiene' });
      const bobAccount = await finance.save(bob.id, 'accounts', {
        name: 'Checking',
        openingMonth: '2026-10',
      });
      const direct = await service().handle(message(600, 202, '/saldo 2026-10'));
      assert.match(direct!.text, /Checking/);
      assert.equal(direct!.ownerId, bob.id);
      assert.equal(direct!.buttons, undefined);
      assert.doesNotMatch(
        (await service().handle(message(601, 101, '/balance 2026-10')))!.text,
        /Checking/,
      );
      assert.equal(await service().handle(message(602, 202, '/saldo', 'group')), null);
      assert.doesNotMatch((await service().handle(message(603, 303, '/saldo')))!.text, /Checking/);
      const shortcut = await service().handle(message(604, 101, '/simulate 1500 10x'));
      assert.match(shortcut!.text, /Nothing saved/);
      assert.equal(shortcut!.buttons, undefined);
      assert.equal(ai.calls.length, 0);
      const before = await finance.list(alice.id);
      const previousFetch = globalThis.fetch;
      try {
        const simulation = {
          price: 150000,
          downPayment: 0,
          startMonth: '2026-12',
          cardId: card.id,
          options: [{ count: 10, rateBps: 0 }],
        };
        globalThis.fetch = async () =>
          Response.json({
            choices: [{ message: { content: JSON.stringify({ intent: 'simulate', simulation }) } }],
          });
        const hypothetical = await service().handle(
          message(605, 101, 'What if I buy a monitor for 1500 in 10 installments on ML?'),
        );
        assert.match(hypothetical!.text, /Card Mercado Pago/);
        assert.equal(hypothetical!.buttons, undefined);
        assert.equal(await service().canDeliver(hypothetical!), true);
        assert.equal((await database.query('SELECT id FROM telegram_drafts')).length, 0);
        assert.deepEqual(await finance.list(alice.id), before);
        await database.query('UPDATE integration_settings SET ai_last_at=NULL WHERE user_id=$1', [
          alice.id,
        ]);
      } finally {
        globalThis.fetch = previousFetch;
      }
      ai.proposal = {
        description: 'Paper',
        paymentType: 'regular',
        amount: 2290,
        date: '2026-10-23',
        month: '2026-11',
        accountId: null,
        cardId: String(card.id),
        categoryId: String(category.id),
        clarification: null,
        installments: 1,
        amountBasis: 'total',
        nature: 'expense',
        recurrence: 'none',
        day: null,
        endMonth: null,
        personId: null,
        personMentioned: false,
        participants: [],
      };
      const proposal = await service().handle(
        message(10, 101, 'Paper 22,90 on ML card for November'),
      );
      assert.equal(ai.calls[0].apiKey, aliceKey);
      assert.match(proposal?.text || '', /2026-11/);
      assert.match(proposal?.text || '', /Suggested card: Mercado Pago/);
      assert.match(proposal?.text || '', /Names and abbreviations may have been interpreted/);
      assert.equal(
        (await finance.list(alice.id)).filter((record) => record.kind === 'transactions').length,
        0,
      );
      await service().handle(message(10, 101, 'duplicate update'));
      assert.equal(ai.calls.length, 1);
      const action = proposal!.buttons![0][0].callback_data;
      await service().handle(callback(11, 202, action));
      assert.equal(
        (await finance.list(bob.id)).filter((record) => record.kind === 'transactions').length,
        0,
      );
      assert.equal(
        (
          await database.forUser(bob.id, (executor) =>
            executor.query('SELECT * FROM telegram_drafts'),
          )
        ).length,
        0,
      );
      assert.equal(
        (
          await database.forUser(bob.id, (executor) =>
            executor.query('SELECT * FROM integration_settings'),
          )
        ).length,
        1,
      );
      await assert.rejects(
        database.forUser(alice.id, (executor) => executor.query('SELECT * FROM telegram_updates')),
      );
      const security = await database.query(
        "SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname IN ('integration_settings','telegram_drafts','telegram_updates')",
      );
      assert.equal(security.length, 3);
      assert.ok(security.every((row) => row.relrowsecurity && row.relforcerowsecurity));

      const paused = new PausedWorker(database, service(), telegram);
      await assert.rejects(paused.receive('invalid', message(20, 101, 'not authorized')));
      await paused.receive(process.env.TELEGRAM_WEBHOOK_SECRET, callback(21, 101, action));
      await paused.receive(process.env.TELEGRAM_WEBHOOK_SECRET, callback(21, 101, action));
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal((await database.query('SELECT update_id FROM telegram_updates')).length, 1);
      await database.query(
        "UPDATE telegram_updates SET state='processing',attempts=1,available_at=NOW()-INTERVAL '1 second'",
      );
      paused.onModuleDestroy();
      await database.onModuleDestroy();
      database = new DatabaseService();
      await database.onModuleInit();
      const worker = new TelegramWorker(database, service(), telegram);
      telegram.fail = true;
      await worker.drain();
      assert.equal(
        (await new FinanceService(database).list(alice.id)).filter(
          (record) => record.kind === 'transactions',
        ).length,
        1,
      );
      assert.equal((await database.query('SELECT state FROM telegram_updates'))[0].state, 'queued');
      await database.query('UPDATE telegram_updates SET available_at=NOW()');
      telegram.fail = false;
      await worker.drain();
      const transactions = (await new FinanceService(database).list(alice.id)).filter(
        (record) => record.kind === 'transactions',
      );
      assert.equal(transactions.length, 1);
      assert.equal(transactions[0].data.amount, 2290);
      assert.equal(transactions[0].data.month, '2026-11');
      assert.equal(transactions[0].data.status, 'posted');
      assert.equal((await database.query('SELECT state FROM telegram_updates'))[0].state, 'done');
      assert.deepEqual(
        (await database.query('SELECT payload FROM telegram_updates'))[0].payload,
        {},
      );
      await Promise.all([
        service().handle(callback(22, 101, action)),
        service().handle(callback(23, 101, action)),
      ]);
      assert.equal(
        (await new FinanceService(database).list(alice.id)).filter(
          (record) => record.kind === 'transactions',
        ).length,
        1,
      );

      await database.query('UPDATE integration_settings SET ai_last_at=NULL WHERE user_id=$1', [
        alice.id,
      ]);
      ai.proposal = {
        ...ai.proposal,
        description: 'Shoes',
        amount: 10000,
        installments: 3,
        amountBasis: 'total',
      };
      const installmentPreview = await service().handle(
        message(24, 101, 'Shoes 100 reais on ML in 3 installments for November'),
      );
      assert.match(installmentPreview!.text, /Installment plan/);
      assert.match(installmentPreview!.text, /Last installment: R\$33\.34/);
      const planAction = installmentPreview!.buttons![0][0].callback_data;
      await Promise.all([
        service().handle(callback(25, 101, planAction)),
        service().handle(callback(26, 101, planAction)),
      ]);
      const plans = (await new FinanceService(database).list(alice.id)).filter(
        (record) => record.kind === 'installments',
      );
      assert.equal(plans.length, 1);
      assert.equal(plans[0].data.amount, 3333);
      assert.equal(plans[0].data.finalAmount, 3334);
      assert.equal(plans[0].data.startMonth, '2026-11');
      ai.proposal = {
        ...ai.proposal,
        installments: 1,
        accountId: String(bobAccount.id),
        cardId: null,
        categoryId: null,
      };
      await service().handle(message(30, 202, 'Coffee 22,90 in checking'));
      assert.equal(ai.calls.at(-1)!.apiKey, bobKey);
      assert.equal(ai.calls.at(-1)!.provider, 'openrouter');
      assert.equal(ai.calls.at(-1)!.openRouterZdr, true);
      assert.equal((await service().status(alice.id)).openRouterZdr, false);
      const bobDraft = (
        await database.query('SELECT id FROM telegram_drafts WHERE user_id=$1', [bob.id])
      )[0];
      await service().repository.deleteAi(bob.id);
      assert.equal((await service().status(bob.id)).openRouterZdr, false);
      await service().handle(callback(31, 202, `confirm:${bobDraft.id}`));
      assert.equal(
        (await new FinanceService(database).list(bob.id)).filter(
          (record) => record.kind === 'transactions',
        ).length,
        0,
      );
      await database.query('UPDATE integration_settings SET ai_last_at=NULL WHERE user_id=$1', [
        alice.id,
      ]);
      const draftCount = Number(
        (await database.query('SELECT COUNT(*) AS count FROM telegram_drafts'))[0].count,
      );
      ai.proposal = { ...ai.proposal, accountId: String(bobAccount.id), cardId: null };
      await service().handle(message(40, 101, 'Invalid foreign account'));
      assert.equal(
        Number((await database.query('SELECT COUNT(*) AS count FROM telegram_drafts'))[0].count),
        draftCount,
      );
      await database.query(
        'UPDATE integration_settings SET ai_day=CURRENT_DATE,ai_count=100,ai_last_at=NULL WHERE user_id=$1',
        [alice.id],
      );
      await assert.rejects(service().testAi(alice.id));
      const confirmedData = transactions[0].data;
      const expiredId = randomUUID();
      const cancelledId = randomUUID();
      await database.query(
        "INSERT INTO telegram_drafts(id,user_id,update_id,data,expires_at) VALUES($1,$2,41,$3,NOW()-INTERVAL '1 second')",
        [expiredId, alice.id, JSON.stringify(confirmedData)],
      );
      await database.query(
        'INSERT INTO telegram_drafts(id,user_id,update_id,data) VALUES($1,$2,42,$3)',
        [cancelledId, alice.id, JSON.stringify(confirmedData)],
      );
      assert.match(
        (await service().handle(callback(43, 101, `confirm:${expiredId}`)))!.text,
        /expired/,
      );
      assert.match(
        (await service().handle(callback(44, 101, `cancel:${cancelledId}`)))!.text,
        /Cancelled/,
      );
      await service().handle(callback(45, 101, `confirm:${cancelledId}`));
      assert.equal(
        (await new FinanceService(database).list(alice.id)).filter(
          (record) => record.kind === 'transactions',
        ).length,
        1,
      );
      await service().repository.disconnect(bob.id);
      const expiredLink = await service().startLink(bob.id);
      await database.query(
        "UPDATE integration_settings SET link_expires_at=NOW()-INTERVAL '1 second' WHERE user_id=$1",
        [bob.id],
      );
      await service().handle(
        message(46, 202, `/start ${new URL(expiredLink.url).searchParams.get('start')}`),
      );
      assert.equal((await service().status(bob.id)).candidate, null);
      await assert.rejects(service().confirmLink(bob.id, '202'));
      await service().repository.disconnect(alice.id);
      assert.equal((await service().status(alice.id)).telegram, null);
      const sentBeforeDisconnect = telegram.sent.length;
      await database.query(
        "INSERT INTO telegram_updates(update_id,payload,reply) VALUES(99,'{}'::jsonb,$1)",
        [JSON.stringify({ ownerId: alice.id, chatId: '101', text: 'Stale private preview' })],
      );
      await worker.drain();
      assert.equal(telegram.sent.length, sentBeforeDisconnect);
      assert.equal(
        (await database.query('SELECT state FROM telegram_updates WHERE update_id=99'))[0].state,
        'failed',
      );
      await service().handle(callback(32, 101, action));
      assert.equal(
        (await new FinanceService(database).list(alice.id)).filter(
          (record) => record.kind === 'transactions',
        ).length,
        1,
      );
      const finalPayment = await new FinanceService(database).realize(
        alice.id,
        '2027-01',
        plans[0].id,
      );
      assert.equal((finalPayment.data as Record<string, unknown>).amount, 3334);
      assert.equal((finalPayment.data as Record<string, unknown>).finalAmount, undefined);
      await link(alice.id, 101, 200);
      const restartedFinance = new FinanceService(database);
      const responsible = await restartedFinance.save(alice.id, 'people', {
        name: 'ParticipantA Example',
        isSelf: false,
      });
      for (const count of [1, 3]) {
        await database.query(
          'UPDATE integration_settings SET ai_last_at=NULL,ai_count=0 WHERE user_id=$1',
          [alice.id],
        );
        ai.proposal = {
          ...ai.proposal,
          description: `Responsible purchase ${count}`,
          accountId: null,
          cardId: String(card.id),
          amount: 30000,
          month: '2026-10',
          personId: String(responsible.id),
          personMentioned: true,
          installments: count,
        };
        const preview = await service().handle(
          message(201 + count, 101, `ParticipantA, shoes 300 on ML in ${count} installments`),
        );
        assert.match(preview!.text, /Responsible person: ParticipantA Example/);
        const confirm = preview!.buttons![0][0].callback_data;
        await service().handle(callback(210 + count, 101, confirm));
        await service().handle(callback(220 + count, 101, confirm));
      }
      const assignedRecords = (await restartedFinance.list(alice.id)).filter(
        (record) => record.data.personId === responsible.id,
      );
      assert.equal(assignedRecords.filter((record) => record.kind === 'transactions').length, 1);
      assert.equal(assignedRecords.filter((record) => record.kind === 'installments').length, 1);
      assert.equal(assignedRecords.filter((record) => record.kind === 'settlements').length, 0);
      assert.equal(
        (await restartedFinance.list(bob.id)).some(
          (record) => record.data.personId === responsible.id,
        ),
        false,
      );
      const aliceAccount = await restartedFinance.save(alice.id, 'accounts', {
        name: 'Checking',
        openingMonth: '2026-10',
      });
      const help = await service().handle(message(299, 101, '/help'));
      assert.match(help!.text, /Meal allowance credit of 672/);
      const entryCases = [
        ...(['expense', 'income'] as const).map((nature) => ({
          description: `Meal allowance ${nature}`,
          nature,
          paymentType: 'meal_allowance' as const,
          recurrence: 'none' as const,
          day: null,
          endMonth: null,
          accountId: null,
          cardId: null,
          expectedKind: 'benefits',
          preview: /Meal allowance — (purchase|credit)/,
          confirmation: /Meal allowance entry registered/,
        })),
        {
          description: 'Streaming subscription',
          nature: 'expense' as const,
          recurrence: 'monthly' as const,
          day: 10,
          endMonth: '2026-12',
          accountId: null,
          cardId: String(card.id),
          expectedKind: 'recurring',
          preview: /Subscription \/ recurring expense/,
          confirmation: /Monthly schedule registered/,
        },
        {
          description: 'Sale received',
          nature: 'income' as const,
          recurrence: 'none' as const,
          day: null,
          endMonth: null,
          accountId: String(aliceAccount.id),
          cardId: null,
          expectedKind: 'transactions',
          preview: /Income received/,
          confirmation: /Income registered/,
        },
        {
          description: 'Monthly salary',
          nature: 'income' as const,
          recurrence: 'monthly' as const,
          day: 5,
          endMonth: null,
          accountId: String(aliceAccount.id),
          cardId: null,
          expectedKind: 'income',
          preview: /Recurring income \(planned\)/,
          confirmation: /Monthly schedule registered/,
        },
      ];
      for (const [index, entry] of entryCases.entries()) {
        await database.query(
          'UPDATE integration_settings SET ai_last_at=NULL,ai_count=0 WHERE user_id=$1',
          [alice.id],
        );
        ai.proposal = {
          ...ai.proposal,
          description: entry.description,
          paymentType: 'paymentType' in entry ? entry.paymentType : 'regular',
          nature: entry.nature,
          recurrence: entry.recurrence,
          day: entry.day,
          endMonth: entry.endMonth,
          accountId: entry.accountId,
          cardId: entry.cardId,
          personId: null,
          personMentioned: false,
          installments: 1,
          amount: 2000,
        };
        let preview = await service().handle(message(300 + index, 101, 'Complete financial entry'));
        assert.match(preview!.text, entry.preview);
        if (entry.expectedKind === 'benefits') {
          assert.match(preview!.text, /Recorded only in meal allowance/);
          assert.doesNotMatch(
            preview!.text,
            /Suggested account:|Suggested card:|Responsible person:/,
          );
          const cancelled = await service().handle(
            callback(340 + index, 101, preview!.buttons![0][1].callback_data),
          );
          assert.match(cancelled!.text, /Cancelled/);
          await service().handle(callback(345 + index, 101, preview!.buttons![0][0].callback_data));
          assert.equal(
            (await restartedFinance.list(alice.id)).filter(
              (record) => record.data.description === entry.description,
            ).length,
            0,
          );
          await database.query('UPDATE integration_settings SET ai_last_at=NULL WHERE user_id=$1', [
            alice.id,
          ]);
          preview = await service().handle(message(350 + index, 101, 'Complete financial entry'));
        }
        if (entry.recurrence === 'monthly') {
          assert.match(preview!.text, /Planned monthly schedule only/);
          assert.match(preview!.text, /First reporting month: 2026-10/);
          assert.match(preview!.text, new RegExp(`Day: ${entry.day}`));
        }
        assert.equal(
          (await restartedFinance.list(alice.id)).filter(
            (record) => record.data.description === entry.description,
          ).length,
          0,
        );
        const confirm = preview!.buttons![0][0].callback_data;
        await service().handle(callback(310 + index, 202, confirm));
        assert.equal(
          (await restartedFinance.list(bob.id)).filter(
            (record) => record.data.description === entry.description,
          ).length,
          0,
        );
        const confirmed = await service().handle(callback(320 + index, 101, confirm));
        assert.match(confirmed!.text, entry.confirmation);
        await service().handle(callback(330 + index, 101, confirm));
        const saved = (await restartedFinance.list(alice.id)).filter(
          (record) => record.data.description === entry.description,
        );
        assert.equal(saved.length, 1);
        assert.equal(saved[0].kind, entry.expectedKind);
        assert.equal(saved[0].data.nature, entry.nature);
        assert.equal(
          saved[0].data.status,
          entry.expectedKind === 'benefits'
            ? undefined
            : entry.recurrence === 'monthly'
              ? 'planned'
              : 'paid',
        );
        if (entry.recurrence === 'monthly') {
          await restartedFinance.realize(alice.id, '2026-11', saved[0].id);
          const monthly = await restartedFinance.dashboard(alice.id, '2026-11');
          assert.equal(monthly.entries.filter((value) => value.sourceId === saved[0].id).length, 1);
        }
      }
      worker.onModuleDestroy();
      const people = await restartedFinance.list(alice.id);
      const own =
        people.find((record) => record.kind === 'people' && record.data.isSelf) ??
        (await restartedFinance.save(alice.id, 'people', { name: 'Self', isSelf: true }));
      const secondPerson = await restartedFinance.save(alice.id, 'people', {
        name: 'ParticipantB',
        isSelf: false,
      });
      const foreignPerson = await restartedFinance.save(bob.id, 'people', {
        name: 'Foreign person',
        isSelf: false,
      });
      await link(bob.id, 202, 400);
      for (const [index, percentages] of [
        [null, null, null],
        [50, 30, 20],
        [null, 50, null],
      ].entries()) {
        await database.query(
          'UPDATE integration_settings SET ai_last_at=NULL,ai_count=0 WHERE user_id=$1',
          [alice.id],
        );
        const description = `Shared gas ${index}`;
        ai.proposal = {
          ...ai.proposal,
          description,
          nature: 'expense',
          recurrence: 'none',
          amount: 15001,
          installments: index === 1 ? 1 : 3,
          amountBasis: 'total',
          cardId: String(card.id),
          accountId: null,
          month: '2026-10',
          personId: null,
          personMentioned: false,
          day: null,
          endMonth: null,
          participants: [
            { personId: null, isSelf: true, percentage: percentages[0] },
            { personId: String(responsible.id), isSelf: false, percentage: percentages[1] },
            { personId: String(secondPerson.id), isSelf: false, percentage: percentages[2] },
          ],
        };
        const preview = await service().handle(
          message(500 + index, 101, 'Gas eu ParticipantA ParticipantB no cartao ML'),
        );
        assert.match(preview!.text, /Purchase split/);
        assert.match(preview!.text, /ParticipantA Example/);
        assert.match(preview!.text, /ParticipantB/);
        assert.equal(
          (await restartedFinance.list(alice.id)).filter(
            (record) => record.data.description === description,
          ).length,
          0,
        );
        const action = preview!.buttons![0][0].callback_data;
        const foreign = await service().handle(callback(510 + index, 202, action));
        assert.doesNotMatch(foreign!.text, /ParticipantA|ParticipantB|Shared gas/);
        if (index === 0) {
          const stored = (
            await database.query(
              'SELECT id,split_entries FROM telegram_drafts WHERE update_id=$1',
              [500 + index],
            )
          )[0];
          const invalid = structuredClone(stored.split_entries) as {
            data: Record<string, unknown>;
          }[];
          invalid[1].data.personId = foreignPerson.id;
          await database.query('UPDATE telegram_drafts SET split_entries=$1 WHERE id=$2', [
            JSON.stringify(invalid),
            stored.id,
          ]);
          await service().handle(callback(520, 101, action));
          assert.equal(
            (await restartedFinance.list(alice.id)).filter(
              (record) => record.data.description === description,
            ).length,
            0,
          );
          assert.equal(
            (await database.query('SELECT state FROM telegram_drafts WHERE id=$1', [stored.id]))[0]
              .state,
            'pending',
          );
          await database.query('UPDATE telegram_drafts SET split_entries=$1 WHERE id=$2', [
            JSON.stringify(stored.split_entries),
            stored.id,
          ]);
        }
        if (index === 2) {
          await database.query(
            `ALTER TABLE records ADD CONSTRAINT split_rollback_test CHECK (NOT(data->>'description'='Shared gas 2' AND data->>'personId'='${secondPerson.id}'))`,
          );
          try {
            await service().handle(callback(525, 101, action));
            assert.equal(
              (await restartedFinance.list(alice.id)).filter(
                (record) => record.data.description === description,
              ).length,
              0,
            );
            assert.equal(
              (
                await database.query('SELECT state FROM telegram_drafts WHERE update_id=$1', [502])
              )[0].state,
              'pending',
            );
          } finally {
            await database.query('ALTER TABLE records DROP CONSTRAINT split_rollback_test');
          }
        }
        const confirmations = await Promise.all([
          service().handle(callback(530 + index, 101, action)),
          service().handle(callback(540 + index, 101, action)),
        ]);
        assert.ok(
          confirmations.some((reply) => reply!.text.includes('Shared purchase registered')),
        );
        const saved = (await restartedFinance.list(alice.id)).filter(
          (record) => record.data.description === description,
        );
        assert.equal(saved.length, 3);
        assert.deepEqual(
          new Set(saved.map((record) => record.data.personId)),
          new Set([own.id, responsible.id, secondPerson.id]),
        );
        const first = monthlyEntries(saved, '2026-10');
        assert.equal(
          first.reduce((sum, entry) => sum + entry.amount, 0),
          index === 1 ? 15001 : 5000,
        );
        if (index !== 1) {
          assert.equal(
            monthlyEntries(saved, '2026-12').reduce((sum, entry) => sum + entry.amount, 0),
            5001,
          );
          await restartedFinance.realize(alice.id, '2026-10', saved[0].id);
          const entries = (await restartedFinance.dashboard(alice.id, '2026-10')).entries.filter(
            (entry) => entry.sourceId === saved[0].id,
          );
          assert.equal(entries.length, 1);
        }
        assert.equal(
          (await restartedFinance.list(bob.id)).filter(
            (record) => record.data.description === description,
          ).length,
          0,
        );
      }
    } finally {
      await database.onModuleDestroy();
      for (const name of names) {
        if (previous[name] === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = previous[name];
        }
      }
      await rm(directory, { recursive: true });
    }
  },
);
