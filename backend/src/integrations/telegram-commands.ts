const queries = [
  {
    topic: 'summary',
    command: 'resumo',
    pt: 'Ver a previsão do mês e o saldo livre',
    en: 'View the monthly forecast and free balance',
  },
  {
    topic: 'balance',
    command: 'saldo',
    pt: 'Consultar o saldo das contas',
    en: 'Check account balances',
  },
  {
    topic: 'expenses',
    command: 'gastos',
    pt: 'Comparar gastos com o mês anterior',
    en: 'Compare spending with last month',
  },
  {
    topic: 'income',
    command: 'receitas',
    pt: 'Comparar receitas com o mês anterior',
    en: 'Compare income with last month',
  },
  {
    topic: 'allowance',
    command: 'vale',
    pt: 'Ver o saldo e o consumo do vale-alimentação',
    en: 'Check meal allowance balance and spending',
  },
  {
    topic: 'invoices',
    command: 'faturas',
    pt: 'Ver faturas, pagamentos e valores em aberto',
    en: 'Review card statements, payments and amounts due',
  },
  {
    topic: 'installments',
    command: 'parcelas',
    pt: 'Consultar as parcelas do mês',
    en: 'View this month’s installments',
  },
  {
    topic: 'settlements',
    command: 'acertos',
    pt: 'Ver quanto falta receber ou pagar',
    en: 'Check outstanding amounts to receive or pay',
  },
  {
    topic: 'goals',
    command: 'metas',
    pt: 'Acompanhar o progresso das metas',
    en: 'Track savings goals',
  },
] as const;

export const queryTopics = queries.map((query) => query.topic);
export const shortcuts = new Map<string, (typeof queryTopics)[number]>([
  ['/va', 'allowance'],
  ['/fatura', 'invoices'],
]);
for (const query of queries) {
  shortcuts.set('/' + query.command, query.topic);
  shortcuts.set('/' + query.topic, query.topic);
}

export function queryCommands(english: boolean) {
  return queries.map((query) => ({
    command: english ? query.topic : query.command,
    description: english ? query.en : query.pt,
  }));
}

export function telegramCommands(english: boolean) {
  return [
    ...queryCommands(english),
    english
      ? { command: 'simulate', description: 'Simulate a purchase, e.g. /simulate 1500 10x' }
      : { command: 'simular', description: 'Simular uma compra, ex. /simular 1500 10x' },
    {
      command: 'help',
      description: english ? 'See commands and examples' : 'Ver comandos e exemplos de uso',
    },
  ];
}
