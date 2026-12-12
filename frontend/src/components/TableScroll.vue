<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { MoveHorizontal } from 'lucide-vue-next';
import { t } from '../i18n';

const container = ref<HTMLDivElement>();
const overflow = ref(false);
let observer: ResizeObserver | undefined;
onMounted(() => {
  const element = container.value!;
  observer = new ResizeObserver(() => {
    overflow.value = element.scrollWidth > element.clientWidth;
  });
  observer.observe(element);
  const table = element.querySelector('table');
  if (table) {
    observer.observe(table);
  }
});
onUnmounted(() => observer?.disconnect());
</script>
<template>
  <p v-if="overflow" class="scroll-hint">
    <MoveHorizontal :size="16" aria-hidden="true" />{{ t('Deslize para ver mais colunas') }}
  </p>
  <div ref="container" class="table-scroll" :tabindex="overflow ? 0 : undefined">
    <slot />
  </div>
</template>
