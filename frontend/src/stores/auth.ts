import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api, ApiError, setApiSession } from '../services/api';
import { useFinanceStore } from './finance';
import { usePrivacyStore } from './privacy';
import { language, setLanguage, type Language } from '../i18n';
import { setCurrency, type Currency } from '../utils/currency';

export const sessionSignal = 'finance-session-change';
interface User {
  id: string;
  name: string;
  email: string;
  language: Language;
  currency: Currency;
}
export const useAuthStore = defineStore('auth', () => {
  const user = ref<User | null>(null);
  const ready = ref(false);
  const sessionChanged = ref(false);
  const finance = useFinanceStore();
  const privacy = usePrivacyStore();

  function clearSession(changed = false) {
    setApiSession(null);
    user.value = null;
    sessionChanged.value = changed;
    privacy.hide();
    finance.reset();
    setCurrency('BRL');
  }

  function startSession(account: User) {
    clearSession();
    setApiSession({ userId: account.id, expire: () => clearSession(true) });
    setLanguage(account.language);
    setCurrency(account.currency);
    user.value = account;
  }

  function notifyTabs() {
    localStorage.setItem(sessionSignal, String(Date.now()));
  }

  async function initialize() {
    try {
      startSession(await api<User>('/auth/me'));
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        throw error;
      }
    } finally {
      ready.value = true;
    }
  }
  async function authenticate(
    mode: 'login' | 'register',
    input: { name?: string; email: string; password: string },
  ) {
    const account = await api<User>(`/auth/${mode}`, {
      method: 'POST',
      body: JSON.stringify(mode === 'register' ? { ...input, language: language.value } : input),
    });
    startSession(account);
    notifyTabs();
  }
  async function updateLanguage(language: Language) {
    user.value = await api<User>('/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ language }),
    });
    setLanguage(user.value.language);
    setCurrency(user.value.currency);
  }
  async function updateCurrency(currency: Currency) {
    user.value = await api<User>('/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ currency }),
    });
    setCurrency(user.value.currency);
  }
  async function logout() {
    await api('/auth/logout', { method: 'POST' });
    clearSession();
    setLanguage('pt-BR');
    notifyTabs();
  }
  return {
    user,
    ready,
    sessionChanged,
    clearSession,
    notifyTabs,
    initialize,
    authenticate,
    updateLanguage,
    updateCurrency,
    logout,
  };
});
