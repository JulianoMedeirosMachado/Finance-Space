<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Calculator, Plus, X, Layers } from 'lucide-vue-next';
import { t, language } from '../i18n';
import { useFinanceStore } from '../stores/finance';
import { api, ApiError } from '../services/api';
import { currency } from '../utils/currency';
import { money, dateLabel, monthLabel, parseHundredths, validMonth } from '../utils/format';
import type { InstallmentPreview, PurchaseSimulation } from '../types/simulation';
import ModalPanel from '../components/ModalPanel.vue';
import SimulationResults from '../components/SimulationResults.vue';

const finance = useFinanceStore();
const router = useRouter();
const today = new Date();
const todayDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
const form = reactive({
  price: '',
  downPayment: '',
  downPaymentDate: todayDate.slice(0, 7) <= finance.month ? todayDate : finance.month + '-01',
  startMonth: finance.month,
  cardId: '',
  options: [{ count: 12, rate: '' }],
});
const hasDownPayment = computed(() => (parseHundredths(form.downPayment) ?? 0) > 0);
const result = ref<{ input: PurchaseSimulation; preview: InstallmentPreview }>();
const resultsArea = ref<HTMLElement>();
const selected = ref<number>();
const selectedQuote = computed(() =>
  selected.value === undefined ? undefined : result.value?.preview.quotes[selected.value],
);
const description = ref('');
const categoryId = ref('');
const accountId = ref('');
const busy = ref(false);
const error = ref('');
const saveError = ref('');
const placeholder = computed(() => (language.value === 'pt-BR' ? '0,00' : '0.00'));

watch(form, () => {
  selected.value = undefined;
  result.value = undefined;
  error.value = '';
});
watch(
  () => finance.month,
  (month) => {
    form.startMonth = month;
  },
);
watch(
  () => finance.records,
  () => {
    if (form.cardId && !finance.byKind('cards').some((card) => card.id === form.cardId)) {
      form.cardId = '';
    }
    if (result.value && selected.value === undefined && !busy.value) {
      void simulate(false);
    }
  },
);

function buildInput(): PurchaseSimulation {
  const price = parseHundredths(form.price);
  const downPayment = parseHundredths(form.downPayment || '0');
  if (!price || downPayment === null) {
    throw new Error(
      t('Informe um valor positivo e use até duas casas decimais, sem separador de milhar.'),
    );
  }
  if (downPayment >= price) {
    throw new Error(t('A entrada deve ser menor que o valor da compra.'));
  }
  if (
    !validMonth(form.startMonth) ||
    (downPayment && (!form.downPaymentDate || form.downPaymentDate.slice(0, 7) > form.startMonth))
  ) {
    throw new Error(
      t(
        'Confira a primeira competência e a data da entrada. A entrada pode ser no mesmo mês ou antes.',
      ),
    );
  }
  const options = form.options.map((option) => {
    const rateBps = parseHundredths(option.rate || '0');
    if (rateBps === null || rateBps > 10000) {
      throw new Error(t('Use uma taxa de 0 a 100% ao mês, com até duas casas decimais.'));
    }
    return { count: option.count, rateBps };
  });
  return {
    price,
    downPayment,
    downPaymentDate: downPayment ? form.downPaymentDate : undefined,
    startMonth: form.startMonth,
    cardId: form.cardId || undefined,
    options,
  };
}
async function simulate(focusResults = true) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const input = buildInput();
    const preview = await api<InstallmentPreview>('/finance/installments/simulate', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    if (input.startMonth === form.startMonth && input.cardId === (form.cardId || undefined)) {
      result.value = { input, preview };
      if (focusResults) {
        await nextTick();
        resultsArea.value?.focus({ preventScroll: true });
        resultsArea.value?.scrollIntoView({ block: 'start' });
      }
    }
  } catch (failure) {
    result.value = undefined;
    error.value =
      failure instanceof Error ? failure.message : t('Não foi possível carregar os dados.');
  } finally {
    busy.value = false;
  }
}
function review(index: number) {
  selected.value = index;
  saveError.value = '';
}
async function confirmPurchase() {
  if (busy.value || !result.value || selected.value === undefined) return;
  busy.value = true;
  saveError.value = '';
  try {
    await api('/finance/installments/confirm', {
      method: 'POST',
      body: JSON.stringify({
        simulation: result.value.input,
        revision: result.value.preview.revision,
        selected: selected.value,
        description: description.value.trim(),
        categoryId: categoryId.value || undefined,
        accountId: (hasDownPayment.value && accountId.value) || undefined,
      }),
    });
    selected.value = undefined;
    result.value = undefined;
    await finance.refresh();
    await router.push('/installments');
    finance.message = 'Parcelamento registrado.';
  } catch (failure) {
    if (failure instanceof ApiError && failure.status === 409) {
      selected.value = undefined;
      result.value = undefined;
      error.value = failure.message;
    } else {
      saveError.value = failure instanceof Error ? failure.message : t('Não foi possível salvar.');
    }
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div class="page-heading">
    <div>
      <span class="eyebrow">{{ t('SUA ORGANIZAÇÃO') }}</span>
      <h1>{{ t('Simulador de compras') }}</h1>
      <p>
        {{
          t('Compare as parcelas e veja quanto sobra em cada mês. Nada é salvo até você confirmar.')
        }}
      </p>
    </div>
    <RouterLink class="button secondary" to="/installments"
      ><Layers :size="17" />{{ t('Parcelamentos') }}</RouterLink
    >
  </div>
  <form class="panel simulator" @submit.prevent="simulate()">
    <fieldset :disabled="busy">
      <legend>{{ t('Dados da compra') }}</legend>
      <div class="purchase-fields">
        <label
          >{{ t('Valor da compra') }} ({{ currency }})<input
            v-model="form.price"
            inputmode="decimal"
            :placeholder="placeholder"
            maxlength="20"
            required
        /></label>
        <label
          >{{ t('Entrada') }} ({{ currency }})<input
            v-model="form.downPayment"
            inputmode="decimal"
            :placeholder="placeholder"
            maxlength="20"
        /></label>
        <label v-if="hasDownPayment"
          >{{ t('Data da entrada')
          }}<input
            v-model="form.downPaymentDate"
            type="date"
            min="1000-01-01"
            max="9999-12-31"
            required
        /></label>
        <label
          >{{ t('Cartão')
          }}<select v-model="form.cardId">
            <option value="">{{ t('Sem cartão') }}</option>
            <option v-for="card in finance.byKind('cards')" :key="card.id" :value="card.id">
              {{ card.data.name }}
            </option>
          </select></label
        >
        <label
          >{{ t('Primeira competência')
          }}<input v-model="form.startMonth" type="month" required min="1000-01" max="9999-12"
        /></label>
      </div>
      <div class="terms-grid">
        <div
          v-for="(option, index) in form.options"
          :key="index"
          class="terms"
          role="group"
          :aria-label="t('Opção {name}', { name: index ? 'B' : 'A' })"
        >
          <div class="terms-title">
            <strong>{{ t('Opção {name}', { name: index ? 'B' : 'A' }) }}</strong>
            <button
              v-if="index === 1"
              class="text-button"
              type="button"
              @click="form.options.pop()"
            >
              <X :size="15" />{{ t('Remover comparação') }}
            </button>
          </div>
          <label
            >{{ t('Quantidade de parcelas')
            }}<input
              v-model.number="option.count"
              type="number"
              inputmode="numeric"
              min="2"
              max="600"
              required
          /></label>
          <label
            >{{ t('Juros mensais (%)')
            }}<input
              v-model="option.rate"
              inputmode="decimal"
              maxlength="6"
              :placeholder="placeholder"
          /></label>
        </div>
        <button
          v-if="form.options.length === 1"
          class="compare-button"
          type="button"
          @click="
            form.options.push({
              count: form.options[0].count === 6 ? 12 : 6,
              rate: form.options[0].rate,
            })
          "
        >
          <Plus :size="18" />{{ t('Comparar outra condição') }}
        </button>
      </div>
      <p v-if="error" class="notice error" role="alert">{{ error }}</p>
      <div class="simulate-actions">
        <p>
          {{
            t(
              'Deixe os juros em branco para simular sem juros. A taxa mensal incide sobre o saldo financiado pelo sistema Price.',
            )
          }}
        </p>
        <button class="button primary" :disabled="busy">
          <Calculator :size="17" />{{ t('Simular compra') }}
        </button>
      </div>
    </fieldset>
  </form>
  <section v-if="result" ref="resultsArea" tabindex="-1" :aria-label="t('Resultado da simulação')">
    <SimulationResults
      :preview="result.preview"
      :card="result.input.cardId ? finance.label(result.input.cardId) : undefined"
      :busy="busy"
      @review="review"
    />
  </section>
  <ModalPanel
    v-if="selectedQuote && result"
    :title="t('Registrar parcelamento')"
    @close="!busy && (selected = undefined)"
  >
    <form id="confirm-purchase" class="form-grid" @submit.prevent="confirmPurchase">
      <div class="purchase-summary full-width">
        <strong
          >{{ selectedQuote.count }} × {{ money(selectedQuote.amount) }} ·
          {{ result.input.cardId ? finance.label(result.input.cardId) : t('Sem cartão') }}</strong
        >
        <p>
          {{ monthLabel(result.input.startMonth) }} – {{ monthLabel(selectedQuote.endMonth) }} ·
          {{ t('Última parcela') }} {{ money(selectedQuote.finalAmount) }}
        </p>
        <p v-if="result.input.downPayment">
          {{ t('Entrada') }} {{ money(result.input.downPayment) }} ·
          {{ dateLabel(result.input.downPaymentDate) }}
        </p>
        <strong>{{ t('Total da compra') }} {{ money(selectedQuote.total) }}</strong>
      </div>
      <label class="full-width"
        >{{ t('Descrição') }}<input v-model="description" required maxlength="250" :disabled="busy"
      /></label>
      <label
        >{{ t('Categoria')
        }}<select v-model="categoryId" :disabled="busy">
          <option value="">{{ t('Sem categoria') }}</option>
          <option
            v-for="category in finance.byKind('categories')"
            :key="category.id"
            :value="category.id"
          >
            {{ category.data.name }}
          </option>
        </select></label
      >
      <label v-if="result.input.downPayment"
        >{{ t('Conta da entrada')
        }}<select v-model="accountId" :disabled="busy">
          <option value="">{{ t('Selecionar depois') }}</option>
          <option
            v-for="account in finance.byKind('accounts')"
            :key="account.id"
            :value="account.id"
          >
            {{ account.data.name }}
          </option>
        </select></label
      >
      <p v-if="result.input.downPayment" class="full-width field-hint">
        {{
          t(
            'A entrada será uma despesa prevista separada em Lançamentos. Marque como paga quando o dinheiro sair da conta.',
          )
        }}
      </p>
      <p v-if="saveError" class="full-width notice error" role="alert">{{ saveError }}</p>
    </form>
    <template #footer>
      <button class="button secondary" :disabled="busy" @click="selected = undefined">
        {{ t('Cancelar') }}
      </button>
      <button
        class="button primary"
        form="confirm-purchase"
        :disabled="busy || !description.trim()"
      >
        {{ busy ? t('Salvando…') : t('Confirmar parcelamento') }}
      </button>
    </template>
  </ModalPanel>
</template>
<style scoped>
.simulator {
  padding: 24px;
}
fieldset {
  border: 0;
  min-width: 0;
  margin: 0;
  padding: 0;
}
legend {
  padding: 0;
  margin-bottom: 19px;
  font-weight: 650;
  font-size: 15px;
}
.purchase-fields,
.terms-grid,
.terms {
  display: grid;
  gap: 16px;
}
.purchase-fields {
  grid-template-columns: repeat(auto-fit, minmax(min(165px, 100%), 1fr));
  align-items: end;
}
.terms-grid {
  grid-template-columns: repeat(auto-fit, minmax(min(340px, 100%), 1fr));
  margin: 22px 0;
}
.terms,
.compare-button {
  padding: 18px;
  border: 1px solid var(--line);
  border-radius: 9px;
}
.terms {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: end;
}
.terms-title,
.simulate-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  justify-content: space-between;
}
.terms-title {
  grid-column: 1/-1;
  font-size: 13px;
}
.compare-button {
  color: var(--green);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: transparent;
  border-style: dashed;
  font-size: 13px;
  font-weight: 600;
}
.compare-button:hover {
  background: var(--green-soft);
}
label,
input,
select {
  min-width: 0;
}
.simulate-actions p,
.purchase-summary p {
  font-size: 12px;
  color: var(--muted);
  line-height: 1.6;
}
.purchase-summary {
  display: grid;
  gap: 8px;
  background: var(--green-soft);
  border-radius: 8px;
  padding: 16px;
  font-size: 14px;
  overflow-wrap: anywhere;
}
section {
  scroll-margin-top: 20px;
}
section:focus {
  outline: none;
}
@media (max-width: 620px) {
  .simulator {
    padding: 16px;
  }
  .simulate-actions {
    flex-direction: column;
    align-items: stretch;
  }
  .terms {
    padding: 14px;
    gap: 12px;
  }
  .terms label {
    font-size: 11px;
  }
}
</style>
