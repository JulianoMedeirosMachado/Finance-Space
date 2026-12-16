<script setup lang="ts">
import { computed } from 'vue';
import { ArrowDownLeft, ArrowUpRight, ArrowLeftRight, CreditCard } from 'lucide-vue-next';
import { t } from '../i18n';
import { useFinanceStore } from '../stores/finance';
import { usePrivacyStore } from '../stores/privacy';
import type { CalendarEvent } from '../types';
import { monthLabel, natureLabels, statusLabels } from '../utils/format';

const props = defineProps<{ event: CalendarEvent; today: string }>();
const finance = useFinanceStore();
const privacy = usePrivacyStore();
const icons = {
  inflow: ArrowDownLeft,
  outflow: ArrowUpRight,
  invoice: CreditCard,
  neutral: ArrowLeftRight,
};
const invoice = computed(() =>
  props.event.nature === 'invoice'
    ? finance.dashboard?.cards.find((card) => card.id === props.event.cardId)
    : undefined,
);
const charges = computed(
  () =>
    finance.dashboard?.entries.filter(
      (entry) =>
        entry.cardId === props.event.cardId && ['expense', 'investment'].includes(entry.nature),
    ) ?? [],
);
const title = computed(() =>
  invoice.value ? t('Fatura') + ' · ' + props.event.description : props.event.description,
);
const subtitle = computed(() => {
  const { nature, status, month, cardId, accountId, destinationAccountId, date, amount } =
    props.event;
  const parts: string[] = [];
  if (invoice.value) {
    if (!date) parts.push(t('Vencimento não informado'));
    if (amount > 0) {
      parts.push(date && date < props.today ? t('Vencimento passado') : t('Em aberto'));
      if (invoice.value.paid) parts.push(t('Pagamento parcial'));
    }
  } else {
    parts.push(t(natureLabels[nature]), t(statusLabels[status]));
    if (cardId) parts.push(finance.label(cardId));
    if (accountId)
      parts.push(
        finance.label(accountId) +
          (destinationAccountId ? ' → ' + finance.label(destinationAccountId) : ''),
      );
    if (month !== finance.dashboard?.month) parts.push(t('Competência') + ' ' + monthLabel(month));
    if (props.event.flow === 'neutral') parts.push(t('Sem impacto no total'));
  }
  return parts.join(' · ');
});
</script>

<template>
  <article class="calendar-event" :class="event.flow">
    <div class="event-title">
      <component :is="icons[event.flow]" :size="16" />
      <strong>{{ title }}</strong>
      <strong class="amount">{{
        invoice && !event.amount
          ? invoice.paid
            ? t('Quitada')
            : t('Nada a pagar')
          : privacy.formatAmount(event.amount)
      }}</strong>
    </div>
    <p
      v-if="subtitle"
      :class="{ overdue: invoice && event.amount && event.date && event.date < today }"
    >
      {{ subtitle }}
    </p>
    <RouterLink v-if="invoice && !event.date" class="text-button" to="/cards">{{
      t('Definir vencimento no cartão')
    }}</RouterLink>
    <details v-if="invoice">
      <summary>{{ t('Detalhes da fatura') }}</summary>
      <div class="breakdown">
        <span>{{ t('Fatura prevista') }}</span
        ><strong>{{ privacy.formatAmount(invoice.predicted) }}</strong>
        <template v-if="invoice.reported !== undefined">
          <span>{{ t('Informado pelo banco') }}</span
          ><strong>{{ privacy.formatAmount(invoice.reported) }}</strong>
        </template>
        <span>{{ t('Pago') }}</span
        ><strong>{{ privacy.formatAmount(invoice.paid) }}</strong>
        <span>{{ invoice.remaining < 0 ? t('Crédito na fatura') : t('Em aberto') }}</span
        ><strong>{{ privacy.formatAmount(Math.abs(invoice.remaining)) }}</strong>
      </div>
      <div v-if="charges.length" class="breakdown charges">
        <template v-for="charge in charges" :key="charge.id">
          <span
            >{{ charge.description }} {{ charge.installment
            }}<small v-if="charge.status === 'planned'"> · {{ t('Previsto') }}</small></span
          ><strong>{{ privacy.formatAmount(charge.amount) }}</strong>
        </template>
      </div>
      <RouterLink to="/invoices" class="text-button">{{ t('Ver faturas') }}</RouterLink>
    </details>
  </article>
</template>

<style scoped>
.calendar-event {
  margin: 0 20px;
  padding: 16px 0;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.calendar-event + .calendar-event {
  border-top: 1px solid var(--line);
}
.inflow {
  --accent: var(--inflow);
}
.outflow {
  --accent: var(--outflow);
}
.invoice {
  --accent: var(--invoice);
}
.neutral {
  --accent: var(--neutral);
}
.event-title {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: start;
  gap: 8px;
}
svg,
.amount {
  color: var(--accent);
}
.amount {
  text-align: right;
  max-width: 16ch;
}
p,
details,
article > a {
  margin: 6px 0 0 24px;
  font-size: 11px;
  color: var(--muted);
}
.overdue {
  color: var(--red);
}
summary,
article > a {
  color: var(--green);
  cursor: pointer;
  padding: 5px 0;
}
summary:focus-visible {
  outline: 2px solid var(--green);
}
.breakdown {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  padding: 10px 0;
}
.breakdown strong {
  text-align: right;
  color: var(--text);
  max-width: 16ch;
}
.charges {
  border-top: 1px dashed var(--line);
}
</style>
