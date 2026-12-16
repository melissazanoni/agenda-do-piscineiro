import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { chargesApi, customersApi } from '../../api/endpoints';
import type { Charge, ChargeSummary, Customer, CustomerBalance, PaymentStatus } from '../../api/types';
import { Alert, DateField, Empty, Field, Loading, SelectField, SortableTh } from '../../components/ui';
import { useFlash } from '../../hooks/useFlash';
import { useLoad } from '../../hooks/useLoad';
import { useSort } from '../../hooks/useSort';
import { formatDate, formatMoney } from '../../utils/format';

const normalize = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Período pelo vencimento ('' = sem limite). */
type Period = { from: string; to: string };

/** Só envia para a API as datas preenchidas. */
const periodQuery = (p: Period) => ({ from: p.from || undefined, to: p.to || undefined });

/** Campos "De" e "Até" usados nas duas telas de pagamentos. */
function PeriodFields({ period, onChange }: { period: Period; onChange: (p: Period) => void }) {
  return (
    <div className="period-fields">
      <DateField
        label="De" name="period_from" value={period.from} max={period.to || undefined}
        onChange={(from) => onChange({ ...period, from })}
      />
      <DateField
        label="Até" name="period_to" value={period.to} min={period.from || undefined}
        onChange={(to) => onChange({ ...period, to })}
        error={period.from && period.to && period.from > period.to ? 'Deve ser igual ou posterior à data "De".' : undefined}
      />
    </div>
  );
}

/** Pagamentos, Status — Dropdown Aberto*/
export function PaymentsPage() {
  const flash = useFlash();
  const [params, setParams] = useSearchParams();
  const customerId = params.get('cliente') ? Number(params.get('cliente')) : undefined;

  const [search, setSearch] = useState('');
  const [matches, setMatches] = useState<Customer[] | null>(null);
  const [searching, setSearching] = useState(false);
  // Fica aqui para o período continuar o mesmo ao trocar entre a visão geral e a de um cliente
  const [period, setPeriod] = useState<Period>({ from: '', to: '' });

  const customer = useLoad(
    () => (customerId ? customersApi.get(customerId) : Promise.resolve(null)),
    [customerId],
  );

  // Ao abrir / fechar um cliente, limpa a busca
  useEffect(() => {
    setSearch('');
    setMatches(null);
  }, [customerId]);

  function selectCustomer(c: Customer | null) {
    setMatches(null);
    setParams(c ? { cliente: String(c.customer_id) } : {});
  }

  async function handleSearch(e: FormEvent) {
    e.preventDefault();
    if (!search.trim()) return selectCustomer(null);
    setSearching(true);
    try {
      const found = await customersApi.list(search.trim());
      if (found.length === 1) selectCustomer(found[0]);
      else setMatches(found);
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="page page--medium">
      <div className="page-header" style={{ marginBottom: 36 }}>
        <div>
          <h1 className="title-lg">Histórico Financeiro</h1>
          <p className="subtitle-sm">Consulte os pagamentos e cobranças de cada cliente.</p>
        </div>
      </div>

      {flash && <div style={{ marginBottom: 20 }}><Alert type="success">{flash}</Alert></div>}

      <form onSubmit={handleSearch}>
        <label htmlFor="payment-search" className="label" style={{ fontSize: 16, color: 'var(--text)', marginBottom: 10 }}>
          Buscar Cliente
        </label>
        <div className="search-row">
          <input
            id="payment-search" className="input" style={{ height: 54, fontSize: 15 }}
            placeholder={customer.data ? customer.data.name : 'Nome, CPF/CNPJ ou telefone do cliente'}
            value={search} onChange={(e) => { setSearch(e.target.value); setMatches(null); }}
          />
          <button className="btn btn--aqua" style={{ height: 54, fontSize: 15 }} disabled={searching}>
            {searching ? 'Buscando...' : 'Buscar'}
          </button>
        </div>
      </form>

      {matches && (
        <div className="matches">
          {matches.length === 0 ? (
            <p className="muted" style={{ fontSize: 13 }}>Nenhum cliente encontrado.</p>
          ) : (
            <>
              <p className="muted" style={{ fontSize: 13 }}>Escolha o cliente:</p>
              {matches.map((c) => (
                <button key={c.customer_id} type="button" className="pill" onClick={() => selectCustomer(c)}>{c.name}</button>
              ))}
            </>
          )}
        </div>
      )}

      {customerId ? (
        <>
          {customer.data && (
            <div className="filter-chip">
              Mostrando cobranças de <strong>{customer.data.name}</strong>
              <button type="button" className="link link--sm" onClick={() => selectCustomer(null)}>Ver todos os clientes</button>
            </div>
          )}
          <CustomerCharges customerId={customerId} period={period} onPeriodChange={setPeriod} />
        </>
      ) : (
        <CustomersBalance nameFilter={search} period={period} onPeriodChange={setPeriod} />
      )}
    </div>
  );
}

function SummaryCards({ summary }: { summary: ChargeSummary | undefined }) {
  if (!summary || summary.count === 0) return null;
  return (
    <div className="summary">
      <div><span>Total</span><strong>{formatMoney(summary.total_amount)}</strong></div>
      <div><span>Pago</span><strong className="summary--paid">{formatMoney(summary.paid_amount)}</strong></div>
      <div><span>Pendente</span><strong>{formatMoney(summary.pending_amount)}</strong></div>
      <div><span>Vencido</span><strong className="summary--overdue">{formatMoney(summary.overdue_amount)}</strong></div>
    </div>
  );
}

// ---------- Visão geral: total a pagar por cliente ----------
type BalanceFilter = '' | 'a_pagar' | 'vencidos' | 'quitados';

type PeriodProps = { period: Period; onPeriodChange: (p: Period) => void };

function CustomersBalance({ nameFilter, period, onPeriodChange }: { nameFilter: string } & PeriodProps) {
  const data = useLoad(() => chargesApi.byCustomer(periodQuery(period)), [period.from, period.to]);
  const [situation, setSituation] = useState<BalanceFilter>('');

  const filtered = useMemo(() => {
    const term = normalize(nameFilter.trim());
    return (data.data?.customers ?? []).filter((c) => {
      if (term && !normalize(c.customer_name).includes(term)) return false;
      if (situation === 'a_pagar') return c.pending_amount > 0;
      if (situation === 'vencidos') return c.overdue_amount > 0;
      if (situation === 'quitados') return c.pending_amount === 0;
      return true;
    });
  }, [data.data, nameFilter, situation]);

  const sort = useSort<CustomerBalance, 'cliente' | 'valor'>(
    filtered,
    { cliente: (c) => c.customer_name, valor: (c) => c.pending_amount },
    'cliente',
  );

  return (
    <>
      <SummaryCards summary={data.data?.summary} />

      <div className="table-filters">
        <SelectField
          label="Situação" name="situation" value={situation}
          onChange={(e) => setSituation(e.target.value as BalanceFilter)}
          options={[
            { value: '', label: 'Todos os clientes' },
            { value: 'a_pagar', label: 'Com valores a pagar' },
            { value: 'vencidos', label: 'Com pagamentos vencidos' },
            { value: 'quitados', label: 'Quitados' },
          ]}
        />
        <PeriodFields period={period} onChange={onPeriodChange} />
      </div>

      {data.error && <div style={{ marginTop: 16 }}><Alert>{data.error}</Alert></div>}

      <div className="card table-card" style={{ marginTop: 16 }}>
        {data.loading && !data.data ? (
          <Loading />
        ) : sort.sorted.length === 0 ? (
          <Empty>
            {data.data?.customers.length ? 'Nenhum cliente encontrado com esses filtros.' : 'Nenhuma cobrança registrada.'}
          </Empty>
        ) : (
          <table className="table table--customers">
            <thead>
              <tr>
                <SortableTh label="Cliente" sortKey="cliente" sort={sort} />
                <SortableTh label="Total a pagar" sortKey="valor" sort={sort} />
              </tr>
            </thead>
            <tbody>
              {sort.sorted.map((c) => (
                <tr key={c.customer_id}>
                  <td>
                    <Link to={`/pagamentos?cliente=${c.customer_id}`} className="details__link">{c.customer_name}</Link>
                  </td>
                  <td>
                    {formatMoney(c.pending_amount)}
                    {c.overdue_amount > 0 && (
                      <span className="tag tag--overdue" style={{ marginLeft: 8 }}>
                        {formatMoney(c.overdue_amount)} vencido
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

// ---------- Detalhe: cobranças de um cliente ----------
type StatusFilter = '' | 'pendente' | 'vencido' | 'pago';

const serviceLabel = (ch: Charge) => ch.service_description ?? 'Lançamento manual';

function CustomerCharges({ customerId, period, onPeriodChange }: { customerId: number } & PeriodProps) {
  const charges = useLoad(
    () => chargesApi.list({ customer_id: customerId, ...periodQuery(period) }),
    [customerId, period.from, period.to],
  );
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusFilter>('');
  const [serviceFilter, setServiceFilter] = useState('');

  async function changeStatus(charge: Charge, next: PaymentStatus) {
    setUpdateError(null);
    try {
      await chargesApi.setStatus(charge.charge_id, next);
      charges.reload(); // atualiza a linha e os totais
    } catch (err) {
      setUpdateError((err as Error).message);
    }
  }

  const filtered = useMemo(() => {
    const term = normalize(serviceFilter.trim());
    return (charges.data?.charges ?? []).filter((ch) => {
      if (term && !normalize(serviceLabel(ch)).includes(term)) return false;
      if (status === 'pendente') return ch.payment_status === 'pendente';
      if (status === 'vencido') return ch.is_overdue;
      if (status === 'pago') return ch.payment_status === 'pago';
      return true;
    });
  }, [charges.data, serviceFilter, status]);

  const sort = useSort<Charge, 'vencimento' | 'valor' | 'servico' | 'status'>(
    filtered,
    {
      vencimento: (ch) => ch.due_date,
      valor: (ch) => ch.amount,
      servico: (ch) => `${serviceLabel(ch)} ${ch.service_date ?? ''} ${String(ch.installment_number ?? 0).padStart(3, '0')}`,
      status: (ch) => (ch.is_overdue ? 0 : ch.payment_status === 'pendente' ? 1 : 2),
    },
    'vencimento',
  );

  const all = charges.data?.charges ?? [];

  return (
    <>
      <SummaryCards summary={charges.data?.summary} />

      <div className="table-filters">
        <Field
          label="Filtrar por serviço" name="service_filter" placeholder="Ex.: Limpeza"
          value={serviceFilter} onChange={(e) => setServiceFilter(e.target.value)}
        />
        <SelectField
          label="Status" name="status_filter" value={status}
          onChange={(e) => setStatus(e.target.value as StatusFilter)}
          options={[
            { value: '', label: 'Todos' },
            { value: 'pendente', label: 'Pendentes' },
            { value: 'vencido', label: 'Vencidos' },
            { value: 'pago', label: 'Pagos' },
          ]}
        />
        <PeriodFields period={period} onChange={onPeriodChange} />
      </div>

      {(charges.error || updateError) && <div style={{ marginTop: 16 }}><Alert>{charges.error ?? updateError}</Alert></div>}

      <div className="card table-card" style={{ marginTop: 16 }}>
        {charges.loading && !charges.data ? (
          <Loading />
        ) : sort.sorted.length === 0 ? (
          <Empty>{all.length ? 'Nenhuma cobrança encontrada com esses filtros.' : 'Nenhuma cobrança registrada para este cliente.'}</Empty>
        ) : (
          <table className="table table--charges">
            <thead>
              <tr>
                <SortableTh label="Vencimento" sortKey="vencimento" sort={sort} />
                <SortableTh label="Valor" sortKey="valor" sort={sort} />
                <SortableTh label="Serviço" sortKey="servico" sort={sort} />
                <SortableTh label="Status" sortKey="status" sort={sort} />
              </tr>
            </thead>
            <tbody>
              {sort.sorted.map((ch) => (
                <tr key={ch.charge_id}>
                  <td>
                    {formatDate(ch.due_date)}
                    {ch.is_overdue && <span className="tag tag--overdue" style={{ marginLeft: 8 }}>Vencida</span>}
                  </td>
                  <td>{formatMoney(ch.amount)}</td>
                  <td>
                    {ch.service_id ? (
                      <Link to={`/agenda/${ch.service_id}`} className="details__link">{serviceLabel(ch)}</Link>
                    ) : (
                      <span className="muted">{serviceLabel(ch)}</span>
                    )}
                    {(ch.installment_number || ch.service_date) && (
                      <span className="cell-sub">
                        {ch.installment_number ? `Parcela ${ch.installment_number}/${ch.installment_total}` : 'Pagamento único'}
                        {ch.service_date && ` · serviço em ${formatDate(ch.service_date)}`}
                      </span>
                    )}
                  </td>
                  <td>
                    <select
                      className={`status-select ${ch.payment_status === 'pago' ? 'status-select--paid' : ''}`}
                      value={ch.payment_status} aria-label="Status do pagamento"
                      onChange={(e) => changeStatus(ch, e.target.value as PaymentStatus)}
                    >
                      <option value="pendente">Pendente</option>
                      <option value="pago">Pago</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
