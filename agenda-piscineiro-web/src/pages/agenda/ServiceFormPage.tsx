import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { customersApi, servicesApi, type ServiceChargeInput } from '../../api/endpoints';
import type { Charge, Customer, Installment, PaymentMode, Pool, ServiceFrequency } from '../../api/types';
import { CustomerPicker } from '../../components/CustomerPicker';
import {
  InstallmentsEditor, moneyInput, rowAmount, validateRows, type InstallmentRow,
} from '../../components/InstallmentsEditor';
import { Alert, DateField, Field, Loading, RadioGroup, SelectField } from '../../components/ui';
import { useSubmit } from '../../hooks/useForm';
import { FREQUENCY_LABELS, formatDate, formatMoney, parseMoney, plural, todayIso } from '../../utils/format';

type Kind = 'avulso' | 'recorrente';

const DURATIONS = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1),
  label: plural(i + 1, 'mês', 'meses'),
}));

const installmentLabel = (n: number | null, total: number | null) => (n ? `Parcela ${n}/${total}` : 'Pagamento');

/** Parcelas calculadas pelo backend -> linhas editáveis */
const rowsFromPreview = (list: Installment[]): InstallmentRow[] =>
  list.map((i, idx) => ({
    key: `new-${idx}`,
    label: installmentLabel(i.installment_number, i.installment_total),
    amount: moneyInput(i.amount),
    due_date: i.due_date,
  }));

/** Cobranças já vinculadas ao serviço (ou à série dele) -> linhas editáveis */
const rowsFromCharges = (list: Charge[], serviceId: number): InstallmentRow[] =>
  list.map((ch) => ({
    key: `charge-${ch.charge_id}`,
    charge_id: ch.charge_id,
    label: installmentLabel(ch.installment_number, ch.installment_total),
    amount: moneyInput(ch.amount),
    due_date: ch.due_date,
    locked: ch.payment_status === 'pago',
    note: ch.service_id === serviceId
      ? 'deste atendimento'
      : ch.service_date ? `atendimento de ${formatDate(ch.service_date)}` : undefined,
  }));

const EMPTY_ROW: InstallmentRow = { key: 'add', label: 'Pagamento', amount: '', due_date: '' };

/** Erros da API (`installments.0.amount`, `charges.1.due_date`) -> erros das linhas (`row.N.campo`) */
function rowErrorsFromApi(fieldErrors: Record<string, string>, sentRows: number[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, message] of Object.entries(fieldErrors)) {
    const m = /^(?:installments|charges)\.(\d+)\.(amount|due_date)$/.exec(key);
    if (m && sentRows[Number(m[1])] !== undefined) result[`row.${sentRows[Number(m[1])]}.${m[2]}`] = message;
    else if (key.startsWith('row.')) result[key] = message;
  }
  return result;
}

/** Figma: "2.1.1 Novo Servico", "2.1.2 Novo Servico Recorrente" e "2.1.4 - Editar serviço" (RF05) */
export function ServiceFormPage() {
  const { id } = useParams();
  const editId = id ? Number(id) : null;
  const navigate = useNavigate();

  const [customer, setCustomer] = useState<Customer | null>(null);
  const [pools, setPools] = useState<Pool[] | null>(null);
  const [poolId, setPoolId] = useState('');
  const [date, setDate] = useState('');
  const [description, setDescription] = useState('');
  const [time, setTime] = useState('');
  const [kind, setKind] = useState<Kind>('avulso');
  const [frequency, setFrequency] = useState<ServiceFrequency | ''>('');
  const [months, setMonths] = useState('');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [payMode, setPayMode] = useState<PaymentMode>('mensal');
  /** Parcelas mostradas na conferência (editáveis ao agendar e ao alterar) */
  const [rows, setRows] = useState<InstallmentRow[] | null>(null);
  const [sentRows, setSentRows] = useState<number[]>([]);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loadingEdit, setLoadingEdit] = useState(Boolean(editId));
  const [loadError, setLoadError] = useState<string | null>(null);
  const { submitting, error, setError, fieldErrors, setFieldErrors, run, clearOnChange } = useSubmit();

  // Edição: carrega o serviço, o cliente e as cobranças vinculadas
  useEffect(() => {
    if (!editId) return;
    (async () => {
      try {
        const s = await servicesApi.get(editId);
        if (s.status !== 'agendado') {
          setLoadError('Só é possível editar serviços com status "agendado".');
          return;
        }
        const [c, charges] = await Promise.all([customersApi.get(s.customer_id), servicesApi.charges(editId)]);
        setCustomer(c);
        setPoolId(String(s.pool_id));
        setDate(s.scheduled_date);
        setTime(s.scheduled_time);
        setDescription(s.description);
        setKind(s.recurrence ? 'recorrente' : 'avulso');
        setFrequency(s.recurrence_frequency ?? '');
        setMonths(s.recurrence_months ? String(s.recurrence_months) : '');
        setRows(charges.length ? rowsFromCharges(charges, editId) : [EMPTY_ROW]);
      } catch (err) {
        setLoadError((err as Error).message);
      } finally {
        setLoadingEdit(false);
      }
    })();
  }, [editId]);

  // Ao escolher o cliente, carrega as piscinas dele
  useEffect(() => {
    setPools(null);
    if (!customer) return;
    customersApi.pools(customer.customer_id).then((list) => {
      setPools(list);
      // Se o cliente tem só uma piscina, já deixa selecionada
      setPoolId((current) =>
        list.some((p) => String(p.pool_id) === current) ? current : list.length === 1 ? String(list[0].pool_id) : '',
      );
    });
  }, [customer]);

  // Novo serviço: o backend calcula as parcelas assim que os dados estiverem completos.
  // Mudar valor, vencimento, tipo ou duração recalcula (e substitui ajustes feitos à mão).
  const recurrent = kind === 'recorrente';
  const amountValue = parseMoney(amount);
  const paymentReady = !editId && amountValue !== null && amountValue > 0 && Boolean(dueDate) && (!recurrent || Boolean(months));

  useEffect(() => {
    if (editId) return;
    setRows(null);
    setPreviewError(null);
    if (!paymentReady) return;
    let active = true;
    const timer = setTimeout(() => {
      servicesApi
        .paymentPreview({
          recurrence: recurrent,
          recurrence_months: recurrent ? Number(months) : null,
          payment: { amount: amountValue!, due_date: dueDate, mode: payMode },
        })
        .then((result) => active && setRows(rowsFromPreview(result.installments)))
        .catch((err: Error) => active && setPreviewError(err.message));
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [editId, paymentReady, recurrent, months, amountValue, dueDate, payMode]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    let errors: Record<string, string> = {};
    if (!customer) errors.customer_id = 'Selecione um cliente.';
    else if (!poolId) errors.pool_id = 'Selecione a piscina.';

    // Linhas que serão enviadas (índices em `rows`)
    let toSend: number[] = [];
    if (editId) {
      toSend = (rows ?? []).flatMap((r, i) =>
        r.locked || (!r.charge_id && !r.amount.trim() && !r.due_date) ? [] : [i]); // pagamento novo em branco = ignorado
    } else {
      if (amountValue === null || amountValue <= 0) errors['payment.amount'] = 'Informe o valor do serviço.';
      if (!dueDate) errors['payment.due_date'] = 'Informe a data de vencimento.';
      toSend = (rows ?? []).map((_, i) => i);
    }
    const sending = (rows ?? []).filter((_, i) => toSend.includes(i));
    errors = {
      ...errors,
      ...Object.fromEntries(
        Object.entries(validateRows(sending)).map(([k, v]) => {
          const [, idx, field] = k.split('.');
          return [`row.${toSend[Number(idx)]}.${field}`, v];
        }),
      ),
    };
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      return;
    }
    if (!editId && !rows) {
      setError('Aguarde o cálculo das parcelas para conferir os pagamentos.');
      return;
    }
    setSentRows(toSend);

    const base = {
      customer_id: customer!.customer_id,
      pool_id: Number(poolId),
      scheduled_date: date,
      scheduled_time: time,
      description,
    };
    const payload = sending.map((r) => ({ amount: rowAmount(r)!, due_date: r.due_date }));

    run(async () => {
      if (editId) {
        const charges: ServiceChargeInput[] = sending.map((r, i) => ({ ...payload[i], charge_id: r.charge_id }));
        await servicesApi.update(editId, { ...base, charges });
        navigate(`/agenda/${editId}`, { state: { flash: 'Alterações salvas.' } });
        return;
      }
      const result = await servicesApi.create({
        ...base,
        recurrence: recurrent,
        recurrence_frequency: recurrent ? frequency || null : null,
        recurrence_months: recurrent && months ? Number(months) : null,
        payment: { amount: amountValue!, due_date: dueDate, mode: payMode },
        installments: payload,
      });
      const scheduled = result.total > 1
        ? `${result.total} serviços agendados (de ${formatDate(result.services[0].scheduled_date)} a ${formatDate(result.services[result.total - 1].scheduled_date)})`
        : 'Serviço agendado';
      const flash = `${scheduled} e ${plural(result.charges_total, 'cobrança registrada', 'cobranças registradas')}.`;
      navigate('/agenda', { state: { flash } });
    });
  }

  if (loadingEdit) return <div className="page page--narrow"><Loading /></div>;
  if (loadError) {
    return (
      <div className="page page--narrow">
        <Alert>{loadError}</Alert>
        <Link to="/agenda" className="link back-link">← Voltar para a agenda</Link>
      </div>
    );
  }

  const rowErrors = rowErrorsFromApi(fieldErrors, sentRows);

  return (
    <div className="page page--narrow">
      <h1 className="title-lg">{editId ? 'Editar serviço' : 'Novo serviço'}</h1>
      <p className="subtitle-sm">
        {editId ? 'Altere as informações do atendimento.' : 'Cadastre um novo atendimento na sua agenda.'}
      </p>

      <form className="form" style={{ marginTop: 24 }} onSubmit={handleSubmit} onChange={clearOnChange} noValidate>
        <CustomerPicker value={customer} onChange={setCustomer} error={fieldErrors.customer_id} />

        {customer && (
          pools === null ? (
            <Loading text="Carregando piscinas..." />
          ) : pools.length === 0 ? (
            <Alert type="info">
              Este cliente ainda não tem piscinas cadastradas.{' '}
              <Link className="link link--sm" to={`/clientes/${customer.customer_id}/piscinas/nova`}>Cadastrar piscina</Link>
            </Alert>
          ) : (
            <SelectField
              label="Selecione a Piscina" name="pool_id" required placeholder="Selecione..."
              value={poolId} onChange={(e) => setPoolId(e.target.value)} error={fieldErrors.pool_id}
              options={pools.map((p) => ({ value: String(p.pool_id), label: p.description }))}
            />
          )
        )}

        <DateField
          label="Data" name="scheduled_date" min={todayIso()}
          value={date} onChange={setDate} error={fieldErrors.scheduled_date}
        />
        <Field
          label="Descrição" name="description" placeholder="Ex.: Limpeza completa da piscina" maxLength={500}
          value={description} onChange={(e) => setDescription(e.target.value)} error={fieldErrors.description}
        />

        <div className="row row-2" style={{ alignItems: 'start' }}>
          <Field
            label="Horário" name="scheduled_time" type="time"
            value={time} onChange={(e) => setTime(e.target.value)} error={fieldErrors.scheduled_time}
          />
          <div style={{ paddingTop: 4 }}>
            <RadioGroup<Kind>
              label="Tipo de Serviço" name="kind" value={kind} onChange={setKind} disabled={Boolean(editId)}
              options={[{ value: 'recorrente', label: 'Recorrente' }, { value: 'avulso', label: 'Avulso' }]}
            />
          </div>
        </div>

        {kind === 'recorrente' && (
          <div className="row row-2" style={{ alignItems: 'start', marginTop: 8 }}>
            <RadioGroup<ServiceFrequency | ''>
              label="Repetir a cada" name="recurrence_frequency" value={frequency} onChange={setFrequency}
              disabled={Boolean(editId)} error={fieldErrors.recurrence_frequency}
              options={(['semanal', 'mensal', 'quinzenal'] as const).map((f) => ({ value: f, label: FREQUENCY_LABELS[f] }))}
            />
            <SelectField
              label="Duração" name="recurrence_months" required placeholder="Selecione..."
              disabled={Boolean(editId)} options={DURATIONS} error={fieldErrors.recurrence_months}
              value={months} onChange={(e) => setMonths(e.target.value)}
            />
          </div>
        )}

        {editId && kind === 'recorrente' && (
          <Alert type="info">
            Esta alteração vale só para este dia. A recorrência não pode ser alterada: para mudar,
            cancele os serviços e agende novamente.
          </Alert>
        )}

        <div className="form-section">
          <h2 className="section-title">Pagamento</h2>

          {!editId && (recurrent ? (
            <>
              <RadioGroup<PaymentMode>
                label="O valor informado é" name="payment.mode" value={payMode} onChange={setPayMode}
                options={[{ value: 'mensal', label: 'Mensal' }, { value: 'total', label: 'Valor total' }]}
              />
              <div className="row row-2" style={{ alignItems: 'start', marginTop: 16 }}>
                <Field
                  label={payMode === 'total' ? 'Valor total do serviço (R$)' : 'Valor mensal (R$)'}
                  name="payment.amount" inputMode="decimal" placeholder="Ex: 130,00"
                  value={amount} onChange={(e) => setAmount(e.target.value)} error={fieldErrors['payment.amount']}
                />
                <DateField
                  label="Vencimento da 1ª parcela" name="payment.due_date"
                  value={dueDate} onChange={setDueDate} error={fieldErrors['payment.due_date']}
                />
              </div>
            </>
          ) : (
            <div className="row row-2" style={{ alignItems: 'start' }}>
              <Field
                label="Valor do serviço (R$)" name="payment.amount" inputMode="decimal" placeholder="Ex: 130,00"
                value={amount} onChange={(e) => setAmount(e.target.value)} error={fieldErrors['payment.amount']}
              />
              <DateField
                label="Data de vencimento" name="payment.due_date"
                value={dueDate} onChange={setDueDate} error={fieldErrors['payment.due_date']}
              />
            </div>
          ))}

          <div className="payment-review" aria-live="polite">
            <p className="payment-review__title">Conferência do pagamento</p>
            {editId ? (
              <>
                <p className="subtitle-sm">
                  {rows?.[0]?.charge_id
                    ? `Altere os valores e vencimentos se precisar.${kind === 'recorrente' ? ' As parcelas valem para toda a série de atendimentos.' : ''} Cobranças pagas não podem ser alteradas.`
                    : 'Este serviço ainda não tem pagamento vinculado. Preencha para registrar (opcional).'}
                </p>
                {rows && <InstallmentsEditor rows={rows} onChange={setRows} errors={rowErrors} />}
              </>
            ) : !paymentReady ? (
              <p className="subtitle-sm">
                {recurrent
                  ? 'Informe a duração, o valor e o vencimento da 1ª parcela para conferir os pagamentos.'
                  : 'Informe o valor e a data de vencimento para conferir o pagamento.'}
              </p>
            ) : previewError ? (
              <Alert>{previewError}</Alert>
            ) : !rows ? (
              <Loading text="Calculando pagamentos..." />
            ) : (
              <>
                <p className="subtitle-sm">
                  {!recurrent
                    ? 'Pagamento único.'
                    : payMode === 'total'
                      ? `${formatMoney(amountValue!)} dividido em ${plural(rows.length, 'parcela mensal', 'parcelas mensais')}.`
                      : `${plural(rows.length, 'parcela mensal', 'parcelas mensais')} de ${formatMoney(amountValue!)}.`}
                  {' '}Você pode ajustar o valor e o vencimento de cada {recurrent ? 'parcela' : 'pagamento'} abaixo.
                </p>
                <InstallmentsEditor rows={rows} onChange={setRows} errors={rowErrors} />
              </>
            )}
          </div>
        </div>

        <Alert>{error}</Alert>

        <button
          className={`btn ${editId ? 'btn--blue' : 'btn--navy'} btn--block`}
          style={{ marginTop: 40, borderRadius: 12 }} disabled={submitting}
        >
          {submitting ? 'Salvando...' : editId ? 'Salvar Alterações' : 'Agendar'}
        </button>
        <Link to={editId ? `/agenda/${editId}` : '/agenda'} className="link link--sm">← Cancelar e voltar</Link>
      </form>
    </div>
  );
}
