import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { chargesApi, servicesApi } from '../../api/endpoints';
import type { Charge, Service, ServiceStatus } from '../../api/types';
import { Alert, Empty, Loading } from '../../components/ui';
import { useLoad } from '../../hooks/useLoad';
import { FREQUENCY_LABELS, formatDate, formatMoney } from '../../utils/format';

/** Nesta aba "agendado" aparece como "Pendente" (ainda não executado) */
const STATUS_TEXT: Record<ServiceStatus, string> = {
  agendado: 'Pendente', concluido: 'Concluído', cancelado: 'Cancelado',
};

/** Um item da lista: serviço avulso ou todos os atendimentos de uma recorrência */
type ServiceGroup = {
  key: string;
  services: Service[]; // ordenados por data
};

/** Link para os detalhes do serviço (o "Voltar" de lá retorna para esta aba) */
const detailsUrl = (s: Service) => `/agenda/${s.service_id}?origem=cliente`;

export function CustomerServicesTab({ customerId }: { customerId: number }) {
  const services = useLoad(() => servicesApi.list({ customer_id: customerId }), [customerId]);
  const charges = useLoad(() => chargesApi.list({ customer_id: customerId }), [customerId]);

  if (services.loading || charges.loading) return <Loading />;
  if (services.error) return <Alert>{services.error}</Alert>;
  if (!services.data?.length) return <Empty>Nenhum serviço agendado para este cliente.</Empty>;

  // Valor de cada atendimento = soma das cobranças ligadas a ele
  const amountByService = new Map<number, number>();
  for (const ch of charges.data?.charges ?? ([] as Charge[])) {
    if (ch.service_id === null) continue;
    amountByService.set(ch.service_id, (amountByService.get(ch.service_id) ?? 0) + ch.amount);
  }

  const groups = groupServices(services.data);

  return (
    <>
      {charges.error && <Alert>Não foi possível carregar os valores: {charges.error}</Alert>}
      <ul className="service-list">
        {groups.map((g) => (
          <li key={g.key}>
            {g.services[0].recurrence
              ? <RecurringItem group={g} amountByService={amountByService} />
              : <SingleItem service={g.services[0]} amount={amountByService.get(g.services[0].service_id)} />}
          </li>
        ))}
      </ul>
    </>
  );
}

// ---------- Serviço avulso ----------
function SingleItem({ service: s, amount }: { service: Service; amount: number | undefined }) {
  return (
    <Link to={detailsUrl(s)} className="card service-item service-item--link">
      <span className="service-item__toggle service-item__toggle--empty" aria-hidden="true" />
      <div className="service-item__main">
        <strong className="service-item__title">{s.description}</strong>
        <span className="service-item__sub">Avulso · {s.pool_description}</span>
      </div>
      <ServiceColumns date={formatDate(s.scheduled_date)} time={s.scheduled_time} amount={amount}>
        <StatusTag status={s.status} />
      </ServiceColumns>
    </Link>
  );
}

// ---------- Serviço recorrente (com lista de datas) ----------
function RecurringItem({ group, amountByService }: { group: ServiceGroup; amountByService: Map<number, number> }) {
  const [open, setOpen] = useState(false);
  const list = group.services;
  const first = list[0];
  const last = list[list.length - 1];
  const active = list.filter((s) => s.status !== 'cancelado');
  const done = active.filter((s) => s.status === 'concluido').length;
  const total = list.reduce((sum, s) => sum + (amountByService.get(s.service_id) ?? 0), 0);
  const hasAmount = list.some((s) => amountByService.has(s.service_id));
  const listId = `series-${group.key}`;

  // Pendente enquanto nenhum atendimento foi executado; concluído se algum já foi
  let status: ServiceStatus;
  if (active.length === 0) status = 'cancelado';
  else if (done > 0) status = 'concluido';
  else status = 'agendado';

  return (
    <div className={`card service-item service-item--group ${open ? 'is-open' : ''}`}>
      <button
        type="button" className="service-item__header" onClick={() => setOpen((v) => !v)}
        aria-expanded={open} aria-controls={listId}
      >
        <span className="service-item__toggle" aria-hidden="true"><ChevronIcon /></span>
        <div className="service-item__main">
          <strong className="service-item__title">{first.description}</strong>
          <span className="service-item__sub">
            Recorrente{first.recurrence_frequency ? ` · ${FREQUENCY_LABELS[first.recurrence_frequency]}` : ''}
            {' · '}{list.length} atendimentos · {first.pool_description}
          </span>
        </div>
        <ServiceColumns
          date={`${formatDate(first.scheduled_date)} a ${formatDate(last.scheduled_date)}`}
          time={(active[0] ?? first).scheduled_time}
          amount={hasAmount ? total : undefined}
        >
          <StatusTag status={status} />
          {status === 'concluido' && (
            <span className="service-item__progress">{done} de {active.length}</span>
          )}
        </ServiceColumns>
      </button>

      {open && (
        <ul id={listId} className="service-occurrences">
          {list.map((s, i) => (
            <li key={s.service_id}>
              <Link to={detailsUrl(s)} className="service-occurrence">
                <span className="service-occurrence__index">{String(i + 1).padStart(2, '0')}</span>
                <ServiceColumns date={formatDate(s.scheduled_date)} time={s.scheduled_time}
                  amount={amountByService.get(s.service_id)}>
                  <StatusTag status={s.status} />
                </ServiceColumns>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- Partes comuns ----------
function ServiceColumns({ date, time, amount, children }: {
  date: string; time: string; amount: number | undefined; children: ReactNode;
}) {
  return (
    <dl className="service-item__cols">
      <div><dt>Data</dt><dd>{date}</dd></div>
      <div><dt>Horário</dt><dd>{time}</dd></div>
      <div><dt>Status</dt><dd className="service-item__status">{children}</dd></div>
      <div><dt>Valor</dt><dd>{amount === undefined ? '—' : formatMoney(amount)}</dd></div>
    </dl>
  );
}

function StatusTag({ status }: { status: ServiceStatus }) {
  return <span className={`tag tag--${status}`}>{STATUS_TEXT[status]}</span>;
}

function ChevronIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14">
      <path d="M3 5l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Junta os atendimentos da mesma recorrência; mais recentes primeiro */
function groupServices(services: Service[]): ServiceGroup[] {
  const groups = new Map<string, ServiceGroup>();
  for (const s of services) {
    const key = s.recurrence && s.series_id !== null ? `s${s.series_id}` : `a${s.service_id}`;
    const g = groups.get(key) ?? { key, services: [] };
    g.services.push(s);
    groups.set(key, g);
  }
  const byDate = (a: Service, b: Service) =>
    a.scheduled_date.localeCompare(b.scheduled_date) || a.scheduled_time.localeCompare(b.scheduled_time);
  const list = [...groups.values()];
  list.forEach((g) => g.services.sort(byDate));
  return list.sort((a, b) => byDate(b.services[0], a.services[0]));
}
