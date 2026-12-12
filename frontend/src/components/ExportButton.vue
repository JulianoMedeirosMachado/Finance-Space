<script setup lang="ts">
import { ref } from 'vue';
import { t } from '../i18n';
import { api } from '../services/api';
import { downloadFile } from '../utils/download';

const busy = ref(false);
const failed = ref(false);

async function exportData() {
  busy.value = true;
  failed.value = false;
  try {
    const data = await api('/finance/export');
    downloadFile(JSON.stringify(data), 'application/json', 'finance-space-export.json');
  } catch {
    failed.value = true;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <button class="button secondary" type="button" :disabled="busy" @click="exportData">
    <slot />
  </button>
  <p v-if="failed" role="alert" class="danger-text">
    {{ t('Não foi possível exportar seus dados. Tente novamente.') }}
  </p>
</template>
