import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseService } from '../src/database/database.service';
import { AuthService } from '../src/auth/auth.service';
import { FinanceService } from '../src/finance/finance.service';

test('legacy schema upgrades preserve data and goals and contributions survive subsequent restarts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'finance-space-migration-'));
  process.env.DATA_DIRECTORY = directory;
  const original = new DatabaseService();
  await original.onModuleInit();
  const user = (
    await new AuthService(original).register('User', 'migration@example.test', 'test-password-123')
  ).user;
  const finance = new FinanceService(original);
  await finance.save(user.id, 'benefits', {
    description: 'Credit',
    amount: 67200,
    month: '2026-10',
    date: '2026-10-01',
    nature: 'income',
  });
  await original.query(
    "ALTER TABLE records DROP CONSTRAINT records_kind_check, ADD CONSTRAINT records_kind_check CHECK(kind IN ('accounts','cards','categories','people','transactions','recurring','installments','invoices','income','benefits','settlements','history'))",
  );
  await original.query('DELETE FROM schema_migrations WHERE version=1');
  await original.query('ALTER TABLE users DROP COLUMN language');
  await original.query('DELETE FROM schema_migrations WHERE version=3');
  const before = await finance.list(user.id);
  const legacyDraftId = randomUUID();
  await original.query(
    "INSERT INTO telegram_drafts(id,user_id,update_id,data) VALUES($1,$2,1,'{}')",
    [legacyDraftId, user.id],
  );
  await original.query(
    "ALTER TABLE telegram_drafts DROP CONSTRAINT telegram_drafts_kind_check, ADD CONSTRAINT telegram_drafts_kind_check CHECK(kind IN ('transactions','installments'))",
  );
  await original.query('DELETE FROM schema_migrations WHERE version=6');
  await original.query('DELETE FROM schema_migrations WHERE version=9');
  await original.query(
    'ALTER TABLE telegram_updates DROP COLUMN actor_id,DROP COLUMN owner_id,DROP COLUMN binding_version,DROP COLUMN link_hash,DROP COLUMN lease_token',
  );
  await original.query('DROP TABLE telegram_actors');
  await original.query('ALTER TABLE integration_settings DROP COLUMN telegram_link_version');
  await original.query('DELETE FROM schema_migrations WHERE version=7');
  await original.query('ALTER TABLE telegram_drafts DROP COLUMN split_entries');
  await original.query('DELETE FROM schema_migrations WHERE version=8');
  await original.query('ALTER TABLE users DROP COLUMN currency');
  await original.query('DELETE FROM schema_migrations WHERE version=10');
  await original.query(`ALTER TABLE integration_settings
    DROP CONSTRAINT integration_settings_provider_check,
    ADD CONSTRAINT integration_settings_provider_check CHECK(provider IN ('deepseek','openrouter'))`);
  await original.query('DELETE FROM schema_migrations WHERE version=11');
  await original.query('ALTER TABLE integration_settings DROP COLUMN openrouter_zdr');
  await original.query('DELETE FROM schema_migrations WHERE version=12');
  await original.query('ALTER TABLE telegram_drafts DROP COLUMN item_index, ADD UNIQUE(update_id)');
  await original.query('DELETE FROM schema_migrations WHERE version=13');
  await original.query(
    "INSERT INTO integration_settings(user_id,provider,model) VALUES($1,'openrouter','vendor/model')",
    [user.id],
  );
  await original.query('INSERT INTO telegram_updates(update_id,payload) VALUES(2,$1)', [
    JSON.stringify({ message: { text: 'Synthetic unbound legacy message' } }),
  ]);
  await original.onModuleDestroy();
  const upgraded = new DatabaseService();
  await upgraded.onModuleInit();
  const upgradedFinance = new FinanceService(upgraded);
  assert.deepEqual(
    await upgraded.query(
      'SELECT provider,model,openrouter_zdr FROM integration_settings WHERE user_id=$1',
      [user.id],
    ),
    [{ provider: 'openrouter', model: 'vendor/model', openrouter_zdr: false }],
  );
  await upgraded.query("UPDATE integration_settings SET provider='nanogpt' WHERE user_id=$1", [
    user.id,
  ]);
  await assert.rejects(
    upgraded.query("UPDATE integration_settings SET provider='unknown' WHERE user_id=$1", [
      user.id,
    ]),
  );
  const discarded = (
    await upgraded.query('SELECT state,payload,reply FROM telegram_updates WHERE update_id=2')
  )[0];
  assert.equal(discarded.state, 'done');
  assert.deepEqual(discarded.payload, {});
  assert.equal(discarded.reply, null);
  assert.equal(
    (await upgraded.query('SELECT item_index FROM telegram_drafts WHERE id=$1', [legacyDraftId]))[0]
      .item_index,
    0,
  );
  assert.equal(
    (
      await upgraded.query('SELECT split_entries FROM telegram_drafts WHERE id=$1', [legacyDraftId])
    )[0].split_entries,
    null,
  );
  assert.equal(
    (await upgraded.query('SELECT kind FROM telegram_drafts WHERE id=$1', [legacyDraftId]))[0].kind,
    'transactions',
  );
  const kindConstraint = (
    await upgraded.query(
      "SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname='telegram_drafts_kind_check'",
    )
  )[0].definition;
  assert.match(String(kindConstraint), /recurring/);
  assert.match(String(kindConstraint), /income/);
  assert.match(String(kindConstraint), /benefits/);
  const upgradedAuth = new AuthService(upgraded);
  assert.equal(
    (
      await upgradedAuth.findUser(
        (await upgradedAuth.login('migration@example.test', 'test-password-123')).token,
      )
    ).language,
    'pt-BR',
  );
  const session = await upgradedAuth.login('migration@example.test', 'test-password-123');
  await upgradedAuth.updateLanguage(session.token, 'en-US');
  assert.equal((await upgradedAuth.findUser(session.token)).currency, 'BRL');
  await upgradedAuth.updatePreferences(session.token, { currency: 'USD' });
  assert.deepEqual(await upgradedFinance.list(user.id), before);
  const goal = await upgradedFinance.save(user.id, 'goals', {
    name: 'GPU',
    targetAmount: 500000,
    monthlyAmount: 10000,
  });
  await upgradedFinance.save(user.id, 'goalContributions', {
    goalId: goal.id,
    amount: 10000,
    date: '2026-10-22',
  });
  await assert.rejects(upgradedFinance.remove(user.id, String(goal.id)));
  await upgraded.onModuleDestroy();
  const restarted = new DatabaseService();
  await restarted.onModuleInit();
  const summary = await new FinanceService(restarted).dashboard(user.id, '2026-10');
  assert.equal(summary.goals[0].savedAmount, 10000);
  assert.equal(summary.goals[0].progress, 2);
  assert.equal(summary.benefits.balance, 67200);
  assert.deepEqual(
    (await restarted.query('SELECT version FROM schema_migrations ORDER BY version')).map(
      (row) => row.version,
    ),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
  );
  assert.equal((await new AuthService(restarted).findUser(session.token)).language, 'en-US');
  assert.equal((await new AuthService(restarted).findUser(session.token)).currency, 'USD');
  await restarted.onModuleDestroy();
  await rm(directory, { recursive: true });
});
