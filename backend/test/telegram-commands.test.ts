import 'reflect-metadata';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { TelegramClient } from '../src/integrations/telegram.client';
import { telegramCommands } from '../src/integrations/telegram-commands';
import { readHelp, readShortcut } from '../src/integrations/telegram-request';

test('both menus match the command parser and omit one-tap account changes', () => {
  for (const english of [false, true]) {
    const commands = telegramCommands(english);
    const names = commands.map((item) => item.command);
    assert.deepEqual(
      names,
      english
        ? [
            'summary',
            'balance',
            'expenses',
            'income',
            'allowance',
            'invoices',
            'installments',
            'settlements',
            'goals',
            'simulate',
            'help',
          ]
        : [
            'resumo',
            'saldo',
            'gastos',
            'receitas',
            'vale',
            'faturas',
            'parcelas',
            'acertos',
            'metas',
            'simular',
            'help',
          ],
    );
    for (const { command, description } of commands) {
      assert.match(command, /^[a-z0-9_]{1,32}$/);
      assert.ok(description.length > 0 && description.length <= 256);
      const text = '/' + command;
      if (command === 'simular' || command === 'simulate') {
        assert.equal(readShortcut(text)?.intent, 'clarify');
        assert.equal(readShortcut(text + ' 1500 10x')?.intent, 'simulate');
      } else if (command !== 'help') {
        assert.equal(readShortcut(text)?.intent, 'query');
        assert.ok(readHelp(english).includes(text));
      }
    }
  }
  assert.deepEqual(readShortcut('/va'), readShortcut('/vale'));
  assert.deepEqual(readShortcut('/fatura'), readShortcut('/faturas'));
});

test('only a configured production bot publishes private menus without blocking startup or logging secrets', async (context) => {
  const original = process.env;
  const token = '123:' + randomBytes(24).toString('base64url');
  const client = new TelegramClient();
  const calls = context.mock.method(globalThis, 'fetch', async () =>
    Response.json({ ok: true, result: true }),
  );
  const warnings = context.mock.method(console, 'warn', () => {});
  try {
    process.env = {
      ...original,
      NODE_ENV: 'production',
      TELEGRAM_BOT_TOKEN: '',
      TELEGRAM_BOT_USERNAME: 'finance_test_bot',
      TELEGRAM_WEBHOOK_SECRET: randomBytes(32).toString('hex'),
    };
    client.onApplicationBootstrap();
    process.env.TELEGRAM_BOT_TOKEN = token;
    process.env.NODE_ENV = 'development';
    client.onApplicationBootstrap();
    assert.equal(calls.mock.callCount(), 0);
    process.env.NODE_ENV = 'production';
    assert.equal(client.onApplicationBootstrap(), undefined);
    await setImmediate();
    assert.equal(calls.mock.callCount(), 2);
    assert.equal(warnings.mock.callCount(), 0);
    for (const [index, call] of calls.mock.calls.entries()) {
      const [url, options] = call.arguments;
      assert.equal(url, 'https://api.telegram.org/bot' + token + '/setMyCommands');
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.deepEqual(JSON.parse(options.body), {
        scope: { type: 'all_private_chats' },
        language_code: index === 0 ? '' : 'en',
        commands: telegramCommands(index === 1),
      });
    }
    calls.mock.mockImplementation(async (_, options) => {
      if (JSON.parse(String(options?.body)).language_code === 'en') {
        throw new Error(token);
      }
      return Response.json({ ok: false, description: token });
    });
    client.onApplicationBootstrap();
    await setImmediate();
    assert.equal(calls.mock.callCount(), 4);
    assert.equal(warnings.mock.callCount(), 2);
    assert.ok(!JSON.stringify(warnings.mock.calls.map((call) => call.arguments)).includes(token));
  } finally {
    process.env = original;
  }
});
