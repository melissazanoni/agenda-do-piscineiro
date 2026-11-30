// Lista editável de parcelas: usada para conferir/ajustar os pagamentos ao agendar e ao alterar um serviço.
import { formatDate, formatMoney, parseMoney } from '../utils/format';
import { DateField } from './ui';

export type InstallmentRow = {
  key: string;
  label: string;          // "Parcela 2/6" ou "Pagamento"
  amount: string;         // texto digitado (ex.: "130,00")
  due_date: string;       // 'AAAA-MM-DD'
  charge_id?: number;     // cobrança já existente (alteração)
  locked?: boolean;       // cobrança paga: não pode ser alterada
  note?: string;          // informação extra (ex.: "serviço em 05/11/2026")
};

/** Valor da parcela como número com duas casas ('' -> null) */
export const rowAmount = (row: InstallmentRow) => parseMoney(row.amount);

/** '130.5' -> '130,50' para mostrar no campo */
export const moneyInput = (value: number) => value.toFixed(2).replace('.', ',');

/** Confere as parcelas antes de enviar: devolve os erros por campo ({} = tudo certo) */
export function validateRows(rows: InstallmentRow[]): Record<string, string> {
  const errors: Record<string, string> = {};
  rows.forEach((row, i) => {
    if (row.locked) return;
    const value = rowAmount(row);
    if (value === null || value <= 0) errors[`row.${i}.amount`] = 'Informe o valor.';
    if (!row.due_date) errors[`row.${i}.due_date`] = 'Informe o vencimento.';
  });
  return errors;
}

type Props = {
  rows: InstallmentRow[];
  onChange: (rows: InstallmentRow[]) => void;
  /** Erros por campo, no formato `row.<índice>.amount` / `row.<índice>.due_date` */
  errors?: Record<string, string>;
  showTotal?: boolean;
};

export function InstallmentsEditor({ rows, onChange, errors = {}, showTotal = rows.length > 1 }: Props) {
  const update = (index: number, patch: Partial<InstallmentRow>) =>
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  const totalCents = rows.reduce((sum, r) => sum + Math.round((rowAmount(r) ?? 0) * 100), 0);

  return (
    <div className="installments">
      <div className="installments__head" aria-hidden="true">
        <span>Parcela</span>
        <span>Vencimento</span>
        <span>Valor (R$)</span>
      </div>
      {rows.map((row, i) => (
        <div key={row.key} className={`installments__row ${row.locked ? 'installments__row--locked' : ''}`}>
          <div className="installments__label">
            {row.label}
            {row.note && <span className="cell-sub">{row.note}</span>}
            {row.locked && <span className="tag tag--concluido" style={{ marginTop: 4 }}>Pago</span>}
          </div>
          {row.locked ? (
            <>
              <span>{formatDate(row.due_date)}</span>
              <span>{formatMoney(rowAmount(row) ?? 0)}</span>
            </>
          ) : (
            <>
              <DateField
                label={`Vencimento — ${row.label}`} hideLabel name={`row.${i}.due_date`}
                value={row.due_date} onChange={(due_date) => update(i, { due_date })}
                error={errors[`row.${i}.due_date`]}
              />
              <div className="field">
                <label className="sr-only" htmlFor={`row.${i}.amount`}>Valor — {row.label}</label>
                <input
                  id={`row.${i}.amount`} name={`row.${i}.amount`} inputMode="decimal" placeholder="0,00"
                  className={`input ${errors[`row.${i}.amount`] ? 'input--error' : ''}`}
                  value={row.amount} onChange={(e) => update(i, { amount: e.target.value })}
                />
                {errors[`row.${i}.amount`] && <span className="field-error">{errors[`row.${i}.amount`]}</span>}
              </div>
            </>
          )}
        </div>
      ))}
      {showTotal && (
        <div className="payment-review__total">
          <span>Total</span>
          <span>{formatMoney(totalCents / 100)}</span>
        </div>
      )}
    </div>
  );
}
