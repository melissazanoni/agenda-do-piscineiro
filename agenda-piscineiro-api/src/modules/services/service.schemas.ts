import { z } from 'zod';
import { dateString, idSchema, timeString } from '../../utils/validation';

export const SERVICE_STATUS = ['agendado', 'concluido', 'cancelado'] as const; // RN05
export const SERVICE_FREQUENCIES = ['semanal', 'quinzenal', 'mensal'] as const;

const serviceFields = {
  customer_id: idSchema,
  pool_id: idSchema,
  scheduled_date: dateString,
  scheduled_time: timeString,
  description: z.string().trim().min(1).max(500),
};

export const PAYMENT_MODES = ['mensal', 'total'] as const;

/**
 * Pagamento do serviço.
 * - Avulso: valor do serviço e data de vencimento.
 * - Recorrente: valor mensal ou total (dividido pelos meses) e vencimento da 1ª parcela.
 */
const money = z.number({ invalid_type_error: 'Informe o valor.' }).positive('Informe um valor maior que zero.')
  .max(99999999.99).transform((v) => Math.round(v * 100) / 100);

const paymentSchema = z.object({
  amount: money,
  due_date: dateString,
  mode: z.enum(PAYMENT_MODES).default('mensal'),
});
export type ServicePayment = z.infer<typeof paymentSchema>;

const recurrenceFields = {
  recurrence: z.boolean().default(false),
  recurrence_frequency: z.enum(SERVICE_FREQUENCIES).nullish().transform((v) => v ?? null),
  recurrence_months: z.number().int().min(1).max(24).nullish().transform((v) => v ?? null),
  payment: paymentSchema,
  /** Parcelas conferidas/ajustadas pelo usuário (mesma quantidade calculada pelo backend). */
  installments: z.array(z.object({ amount: money, due_date: dateString })).max(24).optional(),
};

type RecurrenceData = {
  recurrence: boolean;
  recurrence_frequency: (typeof SERVICE_FREQUENCIES)[number] | null;
  recurrence_months: number | null;
};

function checkRecurrence<T extends RecurrenceData>(data: T, ctx: z.RefinementCtx, needsFrequency = true): T {
  if (!data.recurrence) return { ...data, recurrence_frequency: null, recurrence_months: null };

  if (needsFrequency && !data.recurrence_frequency) {
    ctx.addIssue({ code: 'custom', path: ['recurrence_frequency'], message: 'Informe a frequência (semanal, quinzenal ou mensal).' });
  }
  if (!data.recurrence_months) {
    ctx.addIssue({ code: 'custom', path: ['recurrence_months'], message: 'Informe por quantos meses o serviço se repete.' });
  }
  return (!needsFrequency || data.recurrence_frequency) && data.recurrence_months ? data : z.NEVER;
}

/** RF05 - Serviço com data, descrição, horário, recorrência e pagamento */
export const createServiceSchema = z
  .object({ ...serviceFields, ...recurrenceFields })
  .transform((data, ctx) => checkRecurrence(data, ctx));

export type CreateServiceInput = z.infer<typeof createServiceSchema>;

/** Conferência dos pagamentos antes de agendar (só o necessário para calcular as parcelas) */
export const paymentPreviewSchema = z
  .object({
    recurrence: recurrenceFields.recurrence,
    recurrence_frequency: recurrenceFields.recurrence_frequency,
    recurrence_months: recurrenceFields.recurrence_months,
    payment: paymentSchema,
  })
  .transform((data, ctx) => checkRecurrence(data, ctx, false));

/**
 * Alteração de um serviço agendado (a recorrência não é alterada aqui).
 * charges: cobranças vinculadas com novos valores/vencimentos; sem charge_id = nova cobrança deste serviço.
 */
export const updateServiceSchema = z.object({
  ...serviceFields,
  charges: z.array(z.object({ charge_id: idSchema.optional(), amount: money, due_date: dateString })).max(24).optional(),
});
export type UpdateServiceInput = z.infer<typeof updateServiceSchema>;

export const concludeServiceSchema = z.object({
  execution_date: dateString.optional(),
});

/**
 * Cancelamento (RN05).
 * scope (só para serviço recorrente):
 *   "single" -> cancela só este atendimento e mantém as mensalidades (ex.: chuva);
 *   "series" -> cancela todos os atendimentos agendados da série e apaga as mensalidades pendentes.
 */
export const CANCEL_SCOPES = ['single', 'series'] as const;
export const cancelServiceSchema = z.object({
  scope: z.enum(CANCEL_SCOPES).default('single'),
  reason: z.string().trim().max(500, 'O motivo pode ter no máximo 500 caracteres.').optional()
    .transform((v) => v || null),
});
export type CancelServiceInput = z.infer<typeof cancelServiceSchema>;

export const serviceListQuery = z.object({
  status: z.enum(SERVICE_STATUS).optional(),
  customer_id: z.coerce.number().int().positive().optional(),
  pool_id: z.coerce.number().int().positive().optional(),
  from: dateString.optional(),
  to: dateString.optional(),
});

export const upcomingQuery = z.object({
  days: z.coerce.number().int().min(1).max(365).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
