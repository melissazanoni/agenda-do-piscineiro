import { addMonths } from '../../utils/dates';
import type { ServicePayment } from './service.schemas';

export type Installment = {
  due_date: string;
  amount: number;
  installment_number: number | null; // null = serviço avulso (pagamento único)
  installment_total: number | null;
};

/**
 * Gera as cobranças de um serviço.
 * - Avulso: uma cobrança com o valor e o vencimento informados.
 * - Recorrente: uma parcela por mês de duração, vencendo no mesmo dia dos meses seguintes.
 *   "mensal" -> cada parcela tem o valor informado;
 *   "total"  -> o valor é dividido pelos meses (os centavos que sobram vão na última parcela).
 * Ex.: R$ 1.000,00 total em 3 meses -> 333,33 + 333,33 + 333,34.
 */
export function buildInstallments(payment: ServicePayment, months: number | null): Installment[] {
  if (!months) {
    return [{ due_date: payment.due_date, amount: payment.amount, installment_number: null, installment_total: null }];
  }

  const totalCents = Math.round(payment.amount * 100);
  const baseCents = payment.mode === 'total' ? Math.floor(totalCents / months) : totalCents;

  return Array.from({ length: months }, (_, i) => {
    const isLast = i === months - 1;
    const cents = payment.mode === 'total' && isLast ? totalCents - baseCents * (months - 1) : baseCents;
    return {
      due_date: addMonths(payment.due_date, i),
      amount: cents / 100,
      installment_number: i + 1,
      installment_total: months,
    };
  });
}

/**
 * Escolhe a qual serviço cada parcela se refere: o primeiro atendimento do mês da parcela
 * (a parcela 1 fica com o 1º atendimento, a parcela 2 com o 1º atendimento do mês seguinte, ...).
 */
export function serviceForInstallment(serviceDates: string[], start: string, index: number): number {
  const periodStart = addMonths(start, index);
  const found = serviceDates.findIndex((d) => d >= periodStart);
  return found === -1 ? serviceDates.length - 1 : found;
}
