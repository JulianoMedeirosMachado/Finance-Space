<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarDays,
  CalendarClock,
  CreditCard,
  Eye,
  EyeOff,
  List,
  X,
} from 'lucide-vue-next';
import CalendarEventRow from '../components/CalendarEventRow.vue';
import { language, t } from '../i18n';
import { useFinanceStore } from '../stores/finance';
import { usePrivacyStore } from '../stores/privacy';
import type { CalendarEvent } from '../types';

const finance = useFinanceStore();
const privacy = usePrivacyStore();
const selected = ref<string>();
const agendaPanel = ref<HTMLElement>();
const month = computed(() => finance.dashboard?.month ?? finance.month);
const events = computed(() => finance.dashboard?.calendar ?? []);
function localDate() {
  const now = new Date();
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
}
const today = ref(localDate());
watch(events, () => {
  today.value = localDate();
  if (selected.value === 'undated' && !grouped.value.has('undated')) selected.value = undefined;
});
const monthTitle = computed(() =>
  new Intl.DateTimeFormat(language.value, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(month.value + '-01')),
);
const weekdays = computed(() => {
  const format = new Intl.DateTimeFormat(language.value, { weekday: 'short', timeZone: 'UTC' });
  return Array.from({ length: 7 }, (_, day) =>
    format.format(Date.UTC(2023, 0, 1 + day)).replace('.', ''),
  );
});
const flows = computed(
  () =>
    [
      { key: 'inflow', label: t('Entradas'), icon: ArrowDownLeft },
      { key: 'outflow', label: t('Saídas diretas'), icon: ArrowUpRight },
      { key: 'invoice', label: t('Faturas'), icon: CreditCard },
    ] as const,
);
function totals(items: CalendarEvent[]) {
  const result = { inflow: 0, outflow: 0, invoice: 0 };
  for (const item of items) {
    if (item.flow !== 'neutral') result[item.flow] += item.amount;
  }
  return result;
}
const monthly = computed(() => totals(events.value));
const grouped = computed(() => {
  const groups = new Map<string, CalendarEvent[]>();
  for (const event of events.value) {
    const key = event.date ?? 'undated';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(event);
  }
  return groups;
});
const days = computed(() => {
  const [year, number] = month.value.split('-').map(Number);
  const count = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const offset = new Date(Date.UTC(year, number - 1, 1)).getUTCDay();
  return Array.from({ length: count }, (_, index) => {
    const date = month.value + '-' + String(index + 1).padStart(2, '0');
    const items = grouped.value.get(date) ?? [];
    const amounts = totals(items);
    const types = flows.value.filter((flow) => items.some((event) => event.flow === flow.key));
    const label = [
      dayLabel(date),
      ...types.map((flow) => flow.label + ' ' + privacy.formatAmount(amounts[flow.key])),
    ];
    const neutral = items.some((event) => event.flow === 'neutral');
    if (neutral) label.push(t('Sem impacto no total'));
    return {
      date,
      number: index + 1,
      start: index === 0 ? offset + 1 : undefined,
      amounts,
      types,
      neutral,
      label: label.join(', '),
    };
  });
});
const agenda = computed(() =>
  [...grouped.value].filter(([date]) => !selected.value || selected.value === date),
);
const dayFormat = computed(
  () =>
    new Intl.DateTimeFormat(language.value, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }),
);
function dayLabel(key: string) {
  return key === 'undated' ? t('Sem data definida') : dayFormat.value.format(new Date(key));
}
function toggleDay(date: string) {
  selected.value = selected.value === date ? undefined : date;
}
function showToday() {
  today.value = localDate();
  finance.month = today.value.slice(0, 7);
  selected.value = today.value;
}
watch(
  () => finance.month,
  () => {
    selected.value = undefined;
  },
  { flush: 'sync' },
);
watch(
  [selected, month],
  ([date, period]) => {
    if (date && period === finance.month && window.matchMedia('(max-width: 1100px)').matches) {
      agendaPanel.value?.scrollIntoView({ block: 'nearest' });
    }
  },
  { flush: 'post' },
);
</script>

<template>
  <div class="page-heading">
    <div>
      <span class="eyebrow">{{ t('FLUXO DE CAIXA') }}</span>
      <h1>{{ t('Calendário financeiro') }}</h1>
      <p>
        {{
          t('Compras no cartão ficam na fatura. No vencimento, só entra o valor que falta pagar.')
        }}
      </p>
    </div>
    <div class="page-actions">
      <button class="button secondary" :aria-pressed="privacy.hidden" @click="privacy.toggle">
        <Eye v-if="privacy.hidden" :size="17" /><EyeOff v-else :size="17" />
        {{ privacy.hidden ? t('Mostrar valores') : t('Ocultar valores') }}
      </button>
      <button class="button primary" @click="showToday">
        <CalendarDays :size="17" />{{ t('Hoje') }}
      </button>
    </div>
  </div>
  <div class="calendar-layout">
    <section class="panel calendar" :aria-label="monthTitle">
      <div class="panel-heading">
        <h2>{{ monthTitle }}</h2>
        <button
          v-if="grouped.has('undated')"
          class="text-button"
          :aria-pressed="selected === 'undated'"
          @click="toggleDay('undated')"
        >
          <CalendarClock :size="15" />{{ t('Sem data definida') }} ({{
            grouped.get('undated')?.length
          }})
        </button>
      </div>
      <div class="month-totals">
        <div v-for="flow in flows" :key="flow.key" :class="flow.key">
          <span><component :is="flow.icon" :size="15" />{{ flow.label }}</span>
          <strong>{{ privacy.formatAmount(monthly[flow.key]) }}</strong>
        </div>
      </div>
      <div class="days">
        <span v-for="weekday in weekdays" :key="weekday" class="weekday">{{ weekday }}</span>
        <button
          v-for="day in days"
          :key="day.date"
          class="day"
          :style="{ gridColumnStart: day.start }"
          :aria-label="day.label"
          :aria-current="day.date === today ? 'date' : undefined"
          :aria-pressed="selected === day.date"
          aria-controls="agenda"
          @click="toggleDay(day.date)"
        >
          <span class="day-number">{{ day.number }}</span>
          <span class="markers" :class="{ masked: privacy.hidden }" aria-hidden="true">
            <span v-for="flow in day.types" :key="flow.key" :class="flow.key">
              <component :is="flow.icon" :size="12" />
              <span>{{
                flow.key === 'invoice' && day.amounts.invoice === 0
                  ? t('Nada a pagar')
                  : privacy.formatAmount(day.amounts[flow.key])
              }}</span>
            </span>
            <i v-if="day.neutral" />
          </span>
        </button>
      </div>
      <p class="calendar-note">
        {{
          t(
            'Os totais incluem previsões e realizações. Faturas somam os pagamentos do mês e o saldo em aberto da competência, inclusive sem data.',
          )
        }}
      </p>
    </section>
    <section id="agenda" ref="agendaPanel" class="panel agenda">
      <div class="panel-heading">
        <h2 aria-live="polite">
          <List :size="17" />{{ selected ? dayLabel(selected) : t('Agenda do mês') }}
        </h2>
        <button v-if="selected" class="text-button" @click="selected = undefined">
          {{ t('Mês inteiro') }}<X :size="14" />
        </button>
      </div>
      <div :key="selected ?? month" class="agenda-list">
        <div v-if="!agenda.length" class="empty-state">
          <CalendarDays :size="30" />
          <h3>
            {{
              selected
                ? t('Nenhum compromisso neste dia')
                : t('Nenhum compromisso previsto para este mês.')
            }}
          </h3>
          <RouterLink class="text-button" to="/transactions">{{ t('Ver lançamentos') }}</RouterLink>
        </div>
        <div v-for="[date, items] in agenda" :key="date" class="agenda-group">
          <h3 v-if="!selected">
            {{ dayLabel(date) }}<span v-if="date === today">{{ t('Hoje') }}</span>
          </h3>
          <CalendarEventRow v-for="event in items" :key="event.id" :event="event" :today="today" />
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.calendar-layout {
  --inflow: var(--green);
  --outflow: var(--red);
  --invoice: #a8bffe;
  --neutral: var(--muted);
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(320px, 31%);
  gap: 20px;
}
:global([data-theme='light'] .calendar-layout) {
  --invoice: #375eb1;
}
.calendar {
  container-type: inline-size;
}
.panel-heading {
  align-items: center;
  flex-wrap: wrap;
}
.panel-heading h2 {
  font-size: 16px;
}
.calendar h2::first-letter,
.weekday {
  text-transform: capitalize;
}
.calendar h2 {
  display: block;
}
.inflow {
  color: var(--inflow);
}
.outflow {
  color: var(--outflow);
}
.invoice {
  color: var(--invoice);
}
.month-totals {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 0 22px 20px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--input);
}
.month-totals > div {
  padding: 14px 16px;
  min-width: 0;
}
.month-totals > div + div {
  border-left: 1px solid var(--line);
}
.month-totals span {
  display: flex;
  gap: 6px;
  align-items: center;
  font-weight: 600;
  font-size: 12px;
}
.month-totals strong {
  display: block;
  font-size: clamp(13px, 2.4cqi, 21px);
  color: var(--text);
  margin-top: 6px;
  overflow-wrap: anywhere;
}
.days {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
  margin: 0 18px;
}
.weekday {
  text-align: center;
  font-size: 11px;
  color: var(--muted);
  font-weight: 600;
  padding: 5px 0 9px;
}
.day {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 6px;
  min-height: 86px;
  border-radius: 7px;
  background: var(--input);
  border: 1px solid transparent;
  font-size: 12px;
  min-width: 0;
}
.day:hover {
  background: var(--panel-hover);
}
.day[aria-pressed='true'] {
  background: var(--green-soft);
  border-color: var(--green);
}
.day:focus-visible {
  outline-offset: 0;
}
.day-number {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  font-weight: 600;
  border-radius: 50%;
}
.day[aria-current='date'] .day-number {
  background: var(--green);
  color: var(--bg);
}
.markers {
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-width: 100%;
  margin: 0 2px;
  font-size: clamp(10px, 1.28cqi, 12px);
  font-weight: 600;
}
.markers > span {
  display: flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
}
.markers svg {
  flex: none;
}
.markers > span span {
  overflow-wrap: anywhere;
}
.markers i,
.masked > span {
  display: block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.markers i {
  color: var(--muted);
}
.masked {
  flex-direction: row;
  margin: 6px;
}
.masked > span > * {
  display: none;
}
.calendar-note {
  margin: 16px 22px 20px;
  font-size: 11px;
  color: var(--muted);
}
.agenda {
  display: flex;
  flex-direction: column;
}
.agenda-list {
  flex: 1;
  height: 0;
  overflow-y: auto;
  border-top: 1px solid var(--line);
}
.agenda-group h3 {
  display: flex;
  gap: 10px;
  color: var(--muted);
  background: var(--input);
  padding: 11px 20px;
  font-size: 12px;
  position: sticky;
  top: 0;
}
.agenda-group h3 span {
  color: var(--green);
}
.empty-state h3 {
  margin: 12px 0;
}
@container (max-width: 760px) {
  .markers:not(.masked) svg {
    display: none;
  }
  .day {
    padding: 4px;
  }
}
@container (max-width: 560px) {
  .days {
    margin: 0 10px;
    gap: 2px;
  }
  .day {
    min-height: 54px;
    align-items: center;
  }
  .markers {
    flex-direction: row;
    margin: 3px auto;
    gap: 2px;
  }
  .markers > span {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: currentColor;
  }
  .markers > span > * {
    display: none;
  }
  .month-totals {
    margin: 0 10px 12px;
  }
  .month-totals > div {
    padding: 11px 7px;
  }
  .month-totals span {
    font-size: 10px;
    gap: 3px;
  }
  .month-totals svg {
    flex: none;
    width: 12px;
  }
  .calendar-note {
    margin: 12px 14px;
  }
  .panel-heading {
    padding: 16px 14px;
  }
}
@media (max-width: 1100px) {
  .calendar-layout {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }
  .agenda-list {
    height: auto;
    flex: auto;
    overflow: visible;
  }
}
</style>
