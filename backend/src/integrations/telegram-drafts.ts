import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { QueryExecutor } from '../database/database.service';
import type { FinanceRecord } from '../finance/finance.schema';
import type { FinanceService } from '../finance/finance.service';
import type { EntryProposal, EntryResponse } from './integration.schema';
import type { TelegramDraft } from './telegram-entry';
import { buildTelegramProposal, validatedDraftEntries } from './telegram-split';

export type StoredDraft = TelegramDraft &
  Record<string, unknown> & {
    state: string;
    valid: boolean;
  };

export function draftReferences(database: QueryExecutor, userId: string) {
  return database.query<FinanceRecord & Record<string, unknown>>(
    "SELECT id,kind,data,version FROM records WHERE user_id=$1 AND kind IN ('accounts','cards','categories','people') ORDER BY id LIMIT 301",
    [userId],
  );
}

export function messageDrafts(database: QueryExecutor, userId: string, updateId: number) {
  return database.query<StoredDraft>(
    'SELECT id,data,kind,split_entries,state,expires_at>NOW() AS valid FROM telegram_drafts WHERE user_id=$1 AND update_id=$2 ORDER BY item_index',
    [userId, updateId],
  );
}

export function buildDrafts(proposal: EntryResponse, references: FinanceRecord[], text: string) {
  if (!('entries' in proposal) && !('amount' in proposal))
    return { clarification: proposal.clarification };
  const items: (EntryProposal & { sourceText?: string })[] =
    'entries' in proposal ? proposal.entries : [proposal];
  const clarification = items.find((item) => item.clarification)?.clarification;
  if (clarification) return { clarification };
  const drafts = items.map((item) => {
    let source = text;
    if (items.length > 1 && (item.personId || item.personMentioned || item.participants.length)) {
      if (!item.sourceText || !text.includes(item.sourceText)) {
        throw new BadRequestException(
          'Informe um responsável cadastrado sem ambiguidade e reenvie a mensagem completa.',
        );
      }
      source = item.sourceText;
    }
    return { id: randomUUID(), ...buildTelegramProposal(item, references, source) };
  });
  return { drafts };
}

export async function saveDrafts(
  database: QueryExecutor,
  finance: FinanceService,
  userId: string,
  updateId: number,
  drafts: TelegramDraft[],
) {
  const existing = await messageDrafts(database, userId, updateId);
  if (existing.length) return existing;
  for (const [index, draft] of drafts.entries()) {
    for (const entry of validatedDraftEntries(draft)) {
      await finance.validateLinks(userId, entry, database);
    }
    await database.query(
      'INSERT INTO telegram_drafts(id,user_id,update_id,item_index,data,kind,split_entries) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [
        draft.id,
        userId,
        updateId,
        index,
        JSON.stringify(draft.data),
        draft.kind,
        draft.split_entries ? JSON.stringify(draft.split_entries) : null,
      ],
    );
  }
  return messageDrafts(database, userId, updateId);
}

export async function confirmDrafts(
  database: QueryExecutor,
  finance: FinanceService,
  userId: string,
  drafts: TelegramDraft[],
) {
  await database.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [userId]);
  for (const draft of drafts) {
    const entries = validatedDraftEntries(draft);
    const ids = entries.map(() => randomUUID());
    for (const [index, entry] of entries.entries()) {
      await finance.validateLinks(userId, entry, database);
      await database.query('INSERT INTO records(id,user_id,kind,data) VALUES($1,$2,$3,$4)', [
        ids[index],
        userId,
        draft.kind,
        JSON.stringify(entry),
      ]);
    }
    await database.query(
      "UPDATE telegram_drafts SET state='confirmed',record_id=$1 WHERE id=$2 AND user_id=$3",
      [ids[0], draft.id, userId],
    );
  }
}
