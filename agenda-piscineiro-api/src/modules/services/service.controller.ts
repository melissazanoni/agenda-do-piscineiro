import { Request, Response } from 'express';
import { pool, withTransaction } from '../../config/db';
import { AppError } from '../../utils/AppError';
import { addDays, formatBr, isInPast, now, today } from '../../utils/dates';
import { parseId } from '../../utils/validation';
import {
  insertCharge, listChargesForService, moveServiceCharges, updateChargeAmountAndDueDate,
} from '../charges/charge.repository';
import { buildInstallments, serviceForInstallment } from './payments';
import { generateOccurrences } from './recurrence';
import * as repo from './service.repository';
import {
  cancelServiceSchema, concludeServiceSchema, createServiceSchema, paymentPreviewSchema, serviceListQuery, updateServiceSchema, upcomingQuery,
} from './service.schemas';

const notFound = () => new AppError('Serviço não encontrado.', 404);

async function getServiceOr404(userId: number, id: number) {
  const service = await repo.findServiceRow(pool, userId, id);
  if (!service) throw notFound();
  return service;
}

/** Regras comuns ao criar e alterar: RN01, RN03 e RN04 */
async function validateSchedule(
  userId: number, customerId: number, poolId: number, dates: string[], time: string, ignoreId: number | null = null,
) {
  if (isInPast(dates[0], time)) {
    throw new AppError('Não é possível agendar serviços para datas ou horários que já passaram.', 400); // RN03
  }
  if (!(await repo.poolBelongsToCustomer(pool, userId, poolId, customerId))) {
    throw new AppError('A piscina informada não existe ou não pertence a este cliente.', 400); // RN01
  }
  const conflicts = await repo.findScheduleConflicts(pool, userId, dates, time, ignoreId);
  if (conflicts.length > 0) {
    const details = conflicts.map((c) => `${formatBr(c.scheduled_date)} às ${c.scheduled_time}`).join(', ');
    throw new AppError(
      `Já existe serviço agendado com menos de 5 minutos de intervalo em: ${details}.`, 409, // RN04
    );
  }
}

/** Lista serviços com filtros: ?status=&customer_id=&pool_id=&from=&to= */
export async function list(req: Request, res: Response): Promise<void> {
  res.json(await repo.listServices(pool, req.userId!, serviceListQuery.parse(req.query)));
}

/** RF06 - Agendamentos futuros (?days=30 para limitar o período) */
export async function upcoming(req: Request, res: Response): Promise<void> {
  const { days, limit } = upcomingQuery.parse(req.query);
  const { date, time } = now();
  const until = days ? addDays(date, days) : null;
  res.json(await repo.listUpcoming(pool, req.userId!, date, time, until, limit));
}

export async function show(req: Request, res: Response): Promise<void> {
  const service = await repo.findServiceById(pool, req.userId!, parseId(req.params.id));
  if (!service) throw notFound();
  res.json(service);
}

/** Conferência dos pagamentos antes de agendar: POST /services/payment-preview */
export async function paymentPreview(req: Request, res: Response): Promise<void> {
  const data = paymentPreviewSchema.parse(req.body);
  const installments = buildInstallments(data.payment, data.recurrence_months);
  const totalCents = installments.reduce((sum, i) => sum + Math.round(i.amount * 100), 0);
  res.json({ installments, total_amount: totalCents / 100 });
}

/** RF05 - Cadastrar serviço (gera todas as datas se for recorrente) + RF07 cobranças vinculadas */
export async function create(req: Request, res: Response): Promise<void> {
  const data = createServiceSchema.parse(req.body);
  const dates = generateOccurrences(data.scheduled_date, data.recurrence_frequency, data.recurrence_months);
  const installments = buildInstallments(data.payment, data.recurrence_months);

  // Parcelas ajustadas pelo usuário na conferência
  if (data.installments) {
    if (data.installments.length !== installments.length) {
      throw new AppError(`Informe ${installments.length} parcela(s) de pagamento.`, 400);
    }
    data.installments.forEach((edited, i) => Object.assign(installments[i], edited));
  }

  await validateSchedule(req.userId!, data.customer_id, data.pool_id, dates, data.scheduled_time);

  const ids = await withTransaction(async (tx) => {
    const created: number[] = [];
    for (const date of dates) created.push(await repo.insertService(tx, data, date));
    if (data.recurrence) await repo.setSeries(tx, created);

    for (const [index, inst] of installments.entries()) {
      const serviceId = created[serviceForInstallment(dates, data.scheduled_date, index)];
      await insertCharge(
        tx,
        {
          customer_id: data.customer_id,
          amount: inst.amount,
          due_date: inst.due_date,
          is_recurring: data.recurrence,
          recurrence_frequency: data.recurrence ? 'mensal' : null,
          payment_status: 'pendente',
        },
        { service_id: serviceId, installment_number: inst.installment_number, installment_total: inst.installment_total },
      );
    }
    return created;
  });

  res.status(201).json({
    total: ids.length,
    charges_total: installments.length,
    services: await repo.findServicesByIds(pool, req.userId!, ids),
  });
}

/** RF05 - Alterar serviço (somente agendados) */
export async function update(req: Request, res: Response): Promise<void> {
  const id = parseId(req.params.id);
  const current = await getServiceOr404(req.userId!, id);
  if (current.status !== 'agendado') {
    throw new AppError('Só é possível alterar serviços com status "agendado".', 400);
  }

  const data = updateServiceSchema.parse(req.body);
  await validateSchedule(req.userId!, data.customer_id, data.pool_id, [data.scheduled_date], data.scheduled_time, id);

  // Cobranças que podem ser alteradas por aqui: as deste serviço (ou da série dele)
  const linked = new Map<number, { payment_status: string }>(
    (await listChargesForService(pool, req.userId!, today(), id)).map((ch) => [ch.charge_id, ch]),
  );
  for (const ch of data.charges ?? []) {
    if (!ch.charge_id) continue;
    const current = linked.get(ch.charge_id);
    if (!current) throw new AppError('Cobrança não encontrada para este serviço.', 404);
    if (current.payment_status === 'pago') {
      throw new AppError('Cobranças pagas não podem ser alteradas. Volte o status para "pendente" antes.', 400);
    }
  }

  await withTransaction(async (tx) => {
    await repo.updateService(tx, id, data);
    if (data.customer_id !== current.customer_id) await moveServiceCharges(tx, id, data.customer_id);

    for (const ch of data.charges ?? []) {
      if (ch.charge_id) {
        await updateChargeAmountAndDueDate(tx, ch.charge_id, ch.amount, ch.due_date);
      } else {
        await insertCharge(
          tx,
          {
            customer_id: data.customer_id, amount: ch.amount, due_date: ch.due_date,
            is_recurring: false, recurrence_frequency: null, payment_status: 'pendente',
          },
          { service_id: id, installment_number: null, installment_total: null },
        );
      }
    }
  });
  res.json(await repo.findServiceById(pool, req.userId!, id));
}

/** Cobranças vinculadas ao serviço (ou à série dele): GET /services/:id/charges */
export async function charges(req: Request, res: Response): Promise<void> {
  const id = parseId(req.params.id);
  await getServiceOr404(req.userId!, id);
  res.json(await listChargesForService(pool, req.userId!, today(), id));
}

/** RN02 - Concluir serviço (registra a data de execução) */
export async function conclude(req: Request, res: Response): Promise<void> {
  const id = parseId(req.params.id);
  const current = await getServiceOr404(req.userId!, id);
  const { execution_date } = concludeServiceSchema.parse(req.body ?? {});
  const currentDate = today();

  if (current.status === 'concluido') throw new AppError('Este serviço já foi concluído.', 400);
  if (current.status === 'cancelado') throw new AppError('Não é possível concluir um serviço cancelado.', 400);
  if (current.scheduled_date > currentDate) {
    throw new AppError('Não é possível concluir um serviço agendado para uma data futura.', 400);
  }

  const executionDate = execution_date ?? currentDate;
  if (executionDate > currentDate) throw new AppError('A data de execução não pode ser futura.', 400);
  if (executionDate < current.scheduled_date) {
    throw new AppError('A data de execução não pode ser anterior à data agendada.', 400);
  }

  await repo.concludeService(pool, id, executionDate);
  res.json(await repo.findServiceById(pool, req.userId!, id));
}

/**
 * RN05 - Cancelar serviço: PATCH /services/:id/cancel { scope?, reason? }
 * - Avulso: cancela e apaga a cobrança pendente dele.
 * - Recorrente, scope "single": cancela só este atendimento e mantém as mensalidades.
 * - Recorrente, scope "series": cancela os atendimentos agendados da série e apaga as mensalidades pendentes.
 */
export async function cancel(req: Request, res: Response): Promise<void> {
  const id = parseId(req.params.id);
  const { scope, reason } = cancelServiceSchema.parse(req.body ?? {});
  const current = await getServiceOr404(req.userId!, id);
  if (current.status !== 'agendado') {
    throw new AppError('Só é possível cancelar serviços com status "agendado".', 400);
  }

  const result = await withTransaction((tx) => {
    if (current.series_id === null) return repo.cancelService(tx, id, reason, true);
    if (scope === 'series') return repo.cancelSeries(tx, current.series_id, reason);
    return repo.cancelService(tx, id, reason, false);
  });
  res.json({ service: await repo.findServiceById(pool, req.userId!, id), ...result });
}

/** Excluir serviço (concluídos ficam no histórico) */
export async function remove(req: Request, res: Response): Promise<void> {
  const id = parseId(req.params.id);
  const current = await getServiceOr404(req.userId!, id);
  if (current.status === 'concluido') {
    throw new AppError('Serviços concluídos não podem ser excluídos, pois fazem parte do histórico.', 400);
  }
  await repo.deleteService(pool, id);
  res.status(204).send();
}
