<script setup lang="ts">
import { money } from '../utils/format';
import { currencySymbol } from '../utils/currency';
import { computed } from 'vue';
const props = defineProps<{
  label: string;
  value: number;
  detail?: string;
  tone?: string;
  masked?: boolean;
}>();
const amount = computed(() => (props.masked ? `${currencySymbol.value} ••••` : money(props.value)));
</script>
<template>
  <article class="stat-card" :class="tone">
    <div class="stat-label">{{ label }}<span class="stat-dot" /></div>
    <strong :style="{ '--amount-length': amount.length }">{{ amount }}</strong
    ><small>{{ detail }}</small>
  </article>
</template>
