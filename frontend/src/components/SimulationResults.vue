<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ArrowRight, CalendarDays, TriangleAlert } from 'lucide-vue-next';
import { t } from '../i18n';
import { money, monthLabel } from '../utils/format';
import type { InstallmentPreview } from '../types/simulation';
import TableScroll from './TableScroll.vue';

const props = defineProps<{ preview: InstallmentPreview; card?: string; busy: boolean }>();
defineEmits<{ review: [index: number] }>();
const page = ref(0);
const pageSize = 12;
const pages = computed(() => Math.ceil(props.preview.rows.length / pageSize));
const rows = computed(() =>
  props.preview.rows.slice(page.value * pageSize, (page.value + 1) * pageSize),
);
const hasHistory = computed(() => props.preview.rows.some((row) => row.historical));
watch(pages, () => {
  page.value = 0;
});
const optionName = (index: number) => t('Opção {name}', { name: index ? 'B' : 'A' });
const exceedsLimit = (invoice: number | null) =>
  props.preview.limit !== undefined && invoice !== null && invoice > props.preview.limit;
const summaries = computed(() =>
  props.preview.quotes.map((quote, index) => {
    const affected = props.preview.rows.filter((row) => row.payments[index].payment > 0);
    const lowest = affected.reduce((worst, row) =>
      row.payments[index].balance < worst.payments[index].balance ? row : worst,
    );
    const negative = affected.filter((row) => row.payments[index].balance < 0);
    const overLimit = affected.find(
      (row) =>
        exceedsLimit(row.payments[index].invoice) && row.payments[index].payment > row.downPayment,
    );
    const savings = (props.preview.quotes[1 - index]?.total ?? quote.total) - quote.total;
    return { quote, lowest, negative, overLimit, savings, months: affected.length };
  }),
);
</script>

<template>
  <div class="quotes" aria-live="polite">
    <article
      v-for="({ quote, lowest, negative, overLimit, savings, months }, index) in summaries"
      :key="index"
      class="panel quote"
    >
      <div class="quote-title">
        <h2>{{ optionName(index) }}</h2>
        <span v-if="savings > 0" class="saving">{{
          t('Economia de {value}', { value: money(savings) })
        }}</span>
      </div>
      <strong class="installment">{{ quote.count }} × {{ money(quote.amount) }}</strong>
      <p>
        {{ t('Última parcela') }} · {{ money(quote.finalAmount) }} ·
        {{ monthLabel(quote.endMonth) }}
      </p>
      <dl>
        <div>
          <dt>{{ t('Juros totais') }}</dt>
          <dd>{{ money(quote.interest) }}</dd>
        </div>
        <div>
          <dt>{{ t('Total com entrada') }}</dt>
          <dd>{{ money(quote.total) }}</dd>
        </div>
        <div>
          <dt>{{ t('Menor saldo livre') }} · {{ monthLabel(lowest.month) }}</dt>
          <dd :class="{ deficit: negative.length }">{{ money(lowest.payments[index].balance) }}</dd>
        </div>
      </dl>
      <p v-if="negative.length" class="warning deficit">
        <TriangleAlert :size="16" />{{
          t('Saldo negativo em {count} de {months} meses com pagamento. O primeiro é {month}.', {
            count: negative.length,
            months,
            month: monthLabel(negative[0].month),
          })
        }}
      </p>
      <p v-if="overLimit" class="warning deficit">
        <TriangleAlert :size="16" />{{
          t('A fatura prevista ultrapassa o limite em {month}.', {
            month: monthLabel(overLimit.month),
          })
        }}
      </p>
      <button class="button secondary" :disabled="busy" @click="$emit('review', index)">
        {{ t('Revisar opção {name}', { name: index ? 'B' : 'A' }) }}<ArrowRight :size="16" />
      </button>
    </article>
  </div>
  <div class="panel projection">
    <div class="panel-heading">
      <div>
        <h2><CalendarDays :size="18" />{{ t('Impacto mês a mês') }}</h2>
        <p>
          {{
            t(
              'Saldo livre previsto com os lançamentos e previsões de cada mês, sem acumular sobras dos meses anteriores.',
            )
          }}
        </p>
        <p v-if="card">
          {{ card }} ·
          {{
            t('Fatura estimada pelas compras do mês, sem considerar o total informado pelo banco.')
          }}
        </p>
        <p v-if="hasHistory" class="warning">
          <TriangleAlert :size="16" />{{
            t(
              'Há meses com histórico arquivado. Ao adicionar uma despesa nesses meses, a projeção deixa de usar o histórico.',
            )
          }}
        </p>
      </div>
    </div>
    <TableScroll>
      <table>
        <thead>
          <tr>
            <th>{{ t('Competência') }}</th>
            <th>{{ t('Sem a compra') }}</th>
            <th v-for="(_, index) in preview.quotes" :key="index">
              {{ t('Saldo após a compra') }} · {{ optionName(index) }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.month">
            <td>
              {{ monthLabel(row.month)
              }}<span v-if="row.downPayment" class="table-secondary"
                >{{ t('Entrada') }} {{ money(row.downPayment) }}</span
              >
            </td>
            <td class="money-cell" :class="{ deficit: row.before < 0 }">{{ money(row.before) }}</td>
            <td v-for="(payment, index) in row.payments" :key="index">
              <strong class="money-cell" :class="{ deficit: payment.balance < 0 }">{{
                money(payment.balance)
              }}</strong>
              <span class="table-secondary">{{ t('Pagamento') }} {{ money(payment.payment) }}</span>
              <span
                v-if="payment.invoice !== null"
                class="table-secondary"
                :class="{ deficit: exceedsLimit(payment.invoice) }"
                >{{ t('Fatura prevista') }} {{ money(payment.invoice) }}</span
              >
            </td>
          </tr>
        </tbody>
      </table>
    </TableScroll>
    <div v-if="pages > 1" class="table-footer">
      <button class="text-button" :disabled="!page" @click="page--">{{ t('Anterior') }}</button>
      <span aria-live="polite">{{ page + 1 }} / {{ pages }}</span>
      <button class="text-button" :disabled="page + 1 === pages" @click="page++">
        {{ t('Próxima') }}
      </button>
    </div>
  </div>
</template>
<style scoped>
.quotes {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr));
  gap: 18px;
  margin-bottom: 22px;
}
.quote {
  padding: 22px;
  margin-bottom: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.quote-title,
dl div {
  display: flex;
  align-items: center;
  gap: 10px;
  justify-content: space-between;
  width: 100%;
  flex-wrap: wrap;
}
.quote-title {
  min-height: 26px;
}
.quote-title h2 {
  font-size: 14px;
}
.saving {
  padding: 5px 9px;
  color: var(--green);
  background: var(--green-soft);
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
}
.installment {
  font:
    750 clamp(22px, 2vw, 28px) Manrope,
    sans-serif;
  letter-spacing: -0.5px;
  margin: 16px 0 5px;
}
.quote p,
dl,
.table-secondary {
  font-size: 12px;
  color: var(--muted);
  line-height: 1.5;
}
dl {
  width: 100%;
  display: grid;
  gap: 10px;
  padding: 16px 0 0;
  margin: 16px 0;
  border-top: 1px solid var(--line);
}
dd {
  margin: 0;
  font-weight: 650;
  color: var(--text);
  font-size: 13px;
}
.warning {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  margin-bottom: 14px;
}
.warning svg {
  flex-shrink: 0;
}
.quote .button {
  margin-top: auto;
  color: var(--green);
  background: var(--green-soft);
  border-color: transparent;
}
.quote .button:hover {
  border-color: var(--green);
}
.quote .deficit,
.deficit,
.panel-heading .warning {
  color: var(--red);
}
.projection .panel-heading p {
  line-height: 1.55;
  overflow-wrap: anywhere;
}
th:not(:first-child),
td:not(:first-child) {
  text-align: right;
}
@media (max-width: 600px) {
  .quote {
    padding: 18px;
  }
  .quote .button {
    width: 100%;
  }
  th,
  td {
    padding: 12px;
  }
  .table-secondary {
    font-size: 11px;
  }
}
</style>
