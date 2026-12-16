export type ResourceKind =
  | 'accounts'
  | 'cards'
  | 'categories'
  | 'people'
  | 'transactions'
  | 'recurring'
  | 'installments'
  | 'invoices'
  | 'income'
  | 'benefits'
  | 'settlements'
  | 'history'
  | 'goals'
  | 'goalContributions';
export type RecordData = Record<string, string | number | boolean | undefined>;
export interface FinanceRecord {
  id: string;
  kind: ResourceKind;
  data: RecordData;
  version: number;
}
export interface MonthlyEntry extends RecordData {
  id: string;
  sourceId: string;
  sourceKind: string;
  description: string;
  amount: number;
  nature: string;
  month: string;
  status: string;
}
export interface CardSummary {
  id: string;
  name: string;
  predicted: number;
  reported?: number;
  difference: number | null;
  paid: number;
  remaining: number;
  limit?: number;
  utilization: number | null;
  closingDay?: number;
  dueDay?: number;
}
export interface CalendarEvent {
  id: string;
  date: string | null;
  month: string;
  description: string;
  nature: string;
  status: string;
  flow: 'inflow' | 'outflow' | 'invoice' | 'neutral';
  amount: number;
  cardId?: string;
  accountId?: string;
  destinationAccountId?: string;
}
export interface Dashboard {
  month: string;
  calendar: CalendarEvent[];
  income: number;
  expenses: number;
  investments: number;
  reimbursements: number;
  freeBalance: number;
  entries: MonthlyEntry[];
  pending: MonthlyEntry[];
  realizedIncome: number;
  cards: CardSummary[];
  benefits: {
    credits: number;
    spent: number;
    adjustments: number;
    previousBalance: number;
    monthBalance: number;
    balance: number;
  };
  goals: GoalSummary[];
  thirdParty: { id: string; name: string; charged: number; settled: number; remaining: number }[];
  categories: { name: string; amount: number; uncategorized?: boolean }[];
  balances: { id: string; name: string; balance: number }[];
  trend: {
    month: string;
    income: number;
    expenses: number;
    investments: number;
    freeBalance: number;
  }[];
}

export interface GoalSummary {
  id: string;
  name: string;
  targetAmount: number;
  monthlyAmount: number;
  savedAmount: number;
  remainingAmount: number;
  progress: number;
  completed: boolean;
  estimatedContributions: number | null;
  deadline?: string;
  contributionCount: number;
}
