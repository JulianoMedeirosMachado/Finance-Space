import { language } from '../i18n';
import { currency } from './currency';

export const validMonth = (value: string) => /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value);

export function parseHundredths(input: string) {
  const value = input.trim().replace(',', '.');
  let result: number | null = null;
  if (/^\d+(\.\d{1,2})?$/.test(value)) {
    const [whole, fraction = ''] = value.split('.');
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    if (Number.isSafeInteger(cents) && cents <= 100_000_000_000) {
      result = cents;
    }
  }
  return result;
}

export const money = (value: unknown) =>
  new Intl.NumberFormat(language.value, { style: 'currency', currency: currency.value }).format(
    Number(value || 0) / 100,
  );
export const monthLabel = (month: string) =>
  new Intl.DateTimeFormat(language.value, {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T12:00:00Z`));
export const dateLabel = (date: unknown) =>
  date
    ? new Intl.DateTimeFormat(language.value, { timeZone: 'UTC' }).format(
        new Date(`${String(date).slice(0, 10)}T12:00:00Z`),
      )
    : '—';
export const natureLabels: Record<string, string> = {
  expense: 'Despesa',
  income: 'Receita',
  investment: 'Investimento',
  transfer: 'Transferência',
  invoice_payment: 'Pagamento de fatura',
  settlement: 'Acerto',
};
export const statusLabels: Record<string, string> = {
  planned: 'Previsto',
  posted: 'Lançado',
  paid: 'Pago',
  cancelled: 'Cancelado',
};
