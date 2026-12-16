import { dateInMonth, type summarize } from './calculations';
import type { FinanceData, FinanceRecord } from './finance.schema';

type CalendarFlow = 'inflow' | 'outflow' | 'invoice' | 'neutral';

interface CalendarEvent {
  id: string;
  date: string | null;
  month: string;
  description: string;
  nature: string;
  status: string;
  flow: CalendarFlow;
  amount: number;
  cardId?: string;
  accountId?: string;
  destinationAccountId?: string;
}

export function calendarEvents(records: FinanceRecord[], summary: ReturnType<typeof summarize>) {
  const { month, entries, cards } = summary;
  const events: CalendarEvent[] = [];

  function addMovement(id: string, data: FinanceData, nature: string, date: string | null) {
    const cardPurchase = data.cardId && (nature === 'expense' || nature === 'investment');
    if (!cardPurchase && data.status !== 'cancelled' && (!date || date.slice(0, 7) === month)) {
      const amount = Number(data.amount);
      let flow: CalendarFlow;
      if (nature === 'transfer' || (nature === 'invoice_payment' && data.status === 'planned')) {
        flow = 'neutral';
      } else if (nature === 'invoice_payment') {
        flow = 'invoice';
      } else {
        const incoming = nature === 'income' || nature === 'settlement';
        flow = (incoming ? amount : -amount) >= 0 ? 'inflow' : 'outflow';
      }
      events.push({
        id,
        date,
        month: String(data.month),
        description: String(data.description),
        nature,
        status: String(data.status),
        flow,
        amount: Math.abs(amount),
        cardId: data.cardId as string | undefined,
        accountId: data.accountId as string | undefined,
        destinationAccountId: data.destinationAccountId as string | undefined,
      });
    }
  }

  // Actual dates can fall outside the reporting month, including early and late payments.
  for (const { id, kind, data } of records) {
    if (kind === 'transactions' || kind === 'settlements') {
      addMovement(
        id,
        data,
        kind === 'settlements' ? 'settlement' : String(data.nature),
        String(data.date),
      );
    }
  }
  for (const entry of entries) {
    if (
      entry.sourceKind === 'income' ||
      entry.sourceKind === 'recurring' ||
      entry.sourceKind === 'installments'
    ) {
      addMovement(
        entry.id,
        entry,
        entry.nature,
        entry.sourceKind === 'installments' ? null : String(entry.date),
      );
    }
  }

  // Payments are already dated above. Only the outstanding part is due on the statement date.
  for (const card of cards) {
    if (card.predicted || card.reported || card.paid) {
      events.push({
        id: card.id,
        cardId: card.id,
        date: card.dueDay ? dateInMonth(month, Number(card.dueDay)) : null,
        month,
        description: card.name,
        nature: 'invoice',
        status: card.remaining > 0 ? 'planned' : 'paid',
        flow: 'invoice',
        amount: Math.max(0, card.remaining),
      });
    }
  }
  return events.sort((a, b) => (a.date ?? 'z').localeCompare(b.date ?? 'z'));
}
