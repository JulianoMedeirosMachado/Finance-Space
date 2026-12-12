export interface PurchaseSimulation {
  price: number;
  downPayment: number;
  downPaymentDate?: string;
  startMonth: string;
  cardId?: string;
  options: { count: number; rateBps: number }[];
}

export interface InstallmentPreview {
  revision: string;
  limit?: number;
  quotes: {
    count: number;
    amount: number;
    finalAmount: number;
    interest: number;
    total: number;
    endMonth: string;
  }[];
  rows: {
    month: string;
    before: number;
    historical: boolean;
    downPayment: number;
    payments: { payment: number; balance: number; invoice: number | null }[];
  }[];
}
