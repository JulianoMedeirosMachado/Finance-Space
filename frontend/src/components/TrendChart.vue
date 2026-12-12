<script setup lang="ts">
import { t } from '../i18n';

import { computed, ref } from 'vue';
import { money, monthLabel } from '../utils/format';
const props = defineProps<{
  items: { month: string; income: number; expenses: number; investments: number }[];
}>();
const max = computed(() =>
  Math.max(1, ...props.items.flatMap((item) => [item.income, item.expenses + item.investments])),
);
const selected = ref('');
const active = computed(() => props.items.find((item) => item.month === selected.value));
function details(item: (typeof props.items)[number]) {
  return `${monthLabel(item.month)} · ${t('Receitas')}: ${money(item.income)} · ${t('Saídas')}: ${money(item.expenses + item.investments)}`;
}
</script>
<template>
  <div
    class="trend-chart"
    role="group"
    :aria-label="t('Comparativo mensal de receitas e despesas')"
  >
    <button
      v-for="item in items"
      :key="item.month"
      class="trend-group"
      type="button"
      :aria-label="details(item)"
      :aria-pressed="selected === item.month"
      @click="selected = selected === item.month ? '' : item.month"
    >
      <span class="trend-bars">
        <span
          class="trend-bar income-bar"
          :style="{ height: `${Math.max(1, (item.income / max) * 100)}%` }"
          :title="`${t('Receitas')}: ${money(item.income)}`"
        />
        <span
          class="trend-bar expense-bar"
          :style="{ height: `${Math.max(1, ((item.expenses + item.investments) / max) * 100)}%` }"
          :title="`${t('Saídas')}: ${money(item.expenses + item.investments)}`"
        />
      </span>
      <small
        >{{ monthLabel(item.month).split(' ')[0] }}<span>{{ item.month.slice(0, 4) }}</span></small
      >
    </button>
  </div>
  <p v-if="active" class="chart-detail" aria-live="polite">{{ details(active) }}</p>
  <div class="chart-legend">
    <span><i class="income-dot" />{{ t('Receitas') }}</span
    ><span><i class="expense-dot" />{{ t('Despesas + investimentos') }}</span>
  </div>
</template>
