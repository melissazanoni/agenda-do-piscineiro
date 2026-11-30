import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { servicesApi, type CancelScope, type CancelServiceResult } from '../../api/endpoints';
import type { Service } from '../../api/types';
import { Alert, Loading } from '../../components/ui';
import { useSubmit } from '../../hooks/useForm';
import { useFlash } from '../../hooks/useFlash';
import { useLoad } from '../../hooks/useLoad';
import {
  FILTER_MAINTENANCE, FILTER_TYPE_LABELS, FREQUENCY_LABELS, STATUS_LABELS,
  formatDate, formatMoney, plural, todayIso,
} from '../../utils/format';

/** Figma: "2.1.3 - Detalhes" (RN02, RN05) */
export function ServiceDetailsPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const flash = useFlash();
  const { data: service, setData, loading, error: loadError } = useLoad(() => servicesApi.get(id), [id]);
  const action = useSubmit();
  const fromCustomer = useSearchParams()[0].get('origem') === 'cliente';
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelMessage, setCancelMessage] = useState<string | null>(null);

  if (loading) return <div className="page page--details"><Loading /></div>;
  if (!service) {
    return (
      <div className="page page--details">
        <Alert>{loadError ?? 'Serviço não encontrado.'}</Alert>
        <Link to="/agenda" className="link back-link">← Voltar para a agenda</Link>
      </div>
    );
  }

  const filterType = service.filter_type ?? 'areia';
  const isScheduled = service.status === 'agendado';
  const isFuture = service.scheduled_date > todayIso();

  function conclude() {
    if (!window.confirm('Marcar este serviço como concluído hoje?')) return;
    action.run(async () => setData(await servicesApi.conclude(id)));
  }

  function onCancelled(result: CancelServiceResult) {
    setData(result.service);
    setCancelOpen(false);
    setCancelMessage(cancelSummary(result));
  }

  return (
    <div className="page page--details">
      <h1 className="title-lg" style={{ fontSize: 30 }}>Detalhes do agendamento</h1>
      <p className="subtitle">Confira as informações do serviço antes de realizar uma ação.</p>

      {flash && !action.error && !cancelMessage && <div style={{ marginTop: 20 }}><Alert type="success">{flash}</Alert></div>}
      {cancelMessage && <div style={{ marginTop: 20 }}><Alert type="success">{cancelMessage}</Alert></div>}

      <section className="card details">
        <h2 className="details__title">{service.description}</h2>
        <dl className="details__grid">
          <div>
            <dt>Cliente</dt>
            <dd><Link to={`/clientes/${service.customer_id}`} className="details__link">{service.customer_name}</Link></dd>
          </div>
          <div>
            <dt>Piscina</dt>
            <dd>{service.pool_description}</dd>
          </div>
          <div>
            <dt>Sistema de filtragem</dt>
            <dd>{FILTER_TYPE_LABELS[filterType]}</dd>
          </div>
          <div>
            <dt>Data</dt>
            <dd>{formatDate(service.scheduled_date)}</dd>
          </div>
          <div>
            <dt>Horário</dt>
            <dd>{service.scheduled_time}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd><span className={`tag tag--${service.status}`} style={{ fontSize: 13, height: 26 }}>{STATUS_LABELS[service.status]}</span></dd>
          </div>
          {service.execution_date && (
            <div>
              <dt>Data de execução</dt>
              <dd>{formatDate(service.execution_date)}</dd>
            </div>
          )}
          {service.status === 'cancelado' && (
            <div>
              <dt>Motivo do cancelamento</dt>
              <dd>{service.cancellation_reason || 'Não informado'}</dd>
            </div>
          )}
          {service.recurrence && service.recurrence_frequency && (
            <div>
              <dt>Recorrência</dt>
              <dd>
                {FREQUENCY_LABELS[service.recurrence_frequency]}
                {service.recurrence_months ? `, por ${plural(service.recurrence_months, 'mês', 'meses')}` : ''}
              </dd>
            </div>
          )}
          <div>
            <dt>Endereço</dt>
            <dd>
              {service.address.street}{service.address.number ? `, ${service.address.number}` : ''}
              {service.address.city ? ` — ${service.address.city}` : ''}
            </dd>
          </div>
        </dl>
      </section>

      <div className="alert alert--info" style={{ marginTop: 20 }}>
        <strong>Rotina do filtro ({FILTER_TYPE_LABELS[filterType]}):</strong>{' '}
        {FILTER_MAINTENANCE[filterType].routine}
      </div>

      <div style={{ marginTop: 24 }}><Alert>{action.error}</Alert></div>

      {isScheduled && (
        <div className="details__actions">
          <button type="button" className="btn btn--blue" onClick={() => navigate(`/agenda/${id}/editar`)}>Editar</button>
          <button
            type="button" className="btn btn--navy" onClick={conclude} disabled={action.submitting || isFuture}
            title={isFuture ? 'Só é possível concluir serviços de hoje ou de dias anteriores (RN02).' : undefined}
          >
            Concluir
          </button>
          <button
            type="button" className="btn btn--danger" onClick={() => setCancelOpen(true)}
            disabled={action.submitting || cancelOpen}
          >
            Cancelar serviço
          </button>
        </div>
      )}
      {isScheduled && cancelOpen && (
        <CancelServicePanel service={service} onClose={() => setCancelOpen(false)} onCancelled={onCancelled} />
      )}
      {isScheduled && isFuture && (
        <p className="subtitle-sm" style={{ marginTop: 10 }}>O botão Concluir é liberado a partir do dia do serviço.</p>
      )}

      {fromCustomer ? (
        <Link to={`/clientes/${service.customer_id}?aba=servicos`} className="link back-link" style={{ display: 'inline-flex', marginTop: 32 }}>
          ← Voltar para o cliente
        </Link>
      ) : (
        <Link to="/agenda" className="link back-link" style={{ display: 'inline-flex', marginTop: 32 }}>← Voltar para a agenda</Link>
      )}
    </div>
  );
}
function cancelSummary(r: CancelServiceResult): string {
  const services = r.cancelled_services > 1
    ? `${plural(r.cancelled_services, 'atendimento cancelado', 'atendimentos cancelados')}`
    : 'Serviço cancelado';
  const charges = r.deleted_charges
    ? ` e ${plural(r.deleted_charges, 'pagamento pendente apagado', 'pagamentos pendentes apagados')}`
    : '';
  return `${services}${charges}.`;
}

type CancelPanelProps = {
  service: Service;
  onClose: () => void;
  onCancelled: (result: CancelServiceResult) => void;
};

/** RN05 - Cancelamento: escolha do alcance (serviço recorrente) e motivo opcional */
function CancelServicePanel({ service, onClose, onCancelled }: CancelPanelProps) {
  const isRecurring = service.series_id !== null;
  const [scope, setScope] = useState<CancelScope>('single');
  const [reason, setReason] = useState('');
  const submit = useSubmit();

  // Pagamentos pendentes que seriam apagados (do serviço avulso ou de toda a série)
  const { data: charges } = useLoad(() => servicesApi.charges(service.service_id), [service.service_id]);
  const pending = (charges ?? []).filter((c) => c.payment_status === 'pendente');
  const pendingTotal = pending.reduce((sum, c) => sum + Number(c.amount), 0);
  const pendingText = pending.length
    ? `${plural(pending.length, 'pagamento pendente', 'pagamentos pendentes')} (${formatMoney(pendingTotal)})`
    : null;

  let warning: string;
  if (!isRecurring) {
    warning = pendingText
      ? `O horário ficará livre na agenda e o pagamento pendente deste serviço também será cancelado: ${pendingText}.`
      : 'O horário ficará livre na agenda. Este serviço não tem pagamento pendente.';
  } else if (scope === 'single') {
    warning = 'Somente o atendimento deste dia será cancelado. As mensalidades continuam como estão.';
  } else {
    warning = pendingText
      ? `Todos os atendimentos ainda agendados desta recorrência serão cancelados e ${pendingText} serão apagados. `
        + 'Atendimentos concluídos e pagamentos já pagos ficam no histórico.'
      : 'Todos os atendimentos ainda agendados desta recorrência serão cancelados. Não há pagamentos pendentes.';
  }

  function confirm() {
    submit.run(async () => {
      onCancelled(await servicesApi.cancel(service.service_id, {
        scope: isRecurring ? scope : 'single',
        reason: reason.trim() || undefined,
      }));
    });
  }

  return (
    <section className="card cancel-panel" aria-labelledby="cancel-title">
      <h2 id="cancel-title" className="cancel-panel__title">Cancelar serviço</h2>

      {isRecurring && (
        <fieldset className="cancel-panel__scope">
          <legend className="label">Este serviço faz parte de uma recorrência. O que deseja cancelar?</legend>
          <label className="radio cancel-panel__option">
            <input type="radio" name="cancel_scope" checked={scope === 'single'} onChange={() => setScope('single')} />
            <span>
              <strong>Somente este atendimento ({formatDate(service.scheduled_date)})</strong>
            </span>
          </label>
          <label className="radio cancel-panel__option">
            <input type="radio" name="cancel_scope" checked={scope === 'series'} onChange={() => setScope('series')} />
            <span>
              <strong>Toda a recorrência</strong>
            </span>
          </label>
        </fieldset>
      )}

      <div className="field">
        <label className="label" htmlFor="cancel_reason">Motivo do cancelamento (opcional)</label>
        <textarea
          id="cancel_reason" className="input cancel-panel__reason" maxLength={500} rows={3}
          placeholder="Ex.: chuva forte no dia" value={reason} onChange={(e) => setReason(e.target.value)}
        />
      </div>

      <div className={`alert ${!isRecurring || scope === 'series' ? 'alert--error' : 'alert--info'}`}>{warning}</div>
      <Alert>{submit.error}</Alert>

      <div className="cancel-panel__actions">
        <button type="button" className="btn btn--white" onClick={onClose} disabled={submit.submitting}>Voltar</button>
        <button type="button" className="btn btn--danger" onClick={confirm} disabled={submit.submitting}>
          {submit.submitting ? 'Cancelando...' : 'Confirmar cancelamento'}
        </button>
      </div>
    </section>
  );
}
