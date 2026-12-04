import { useState } from 'react';

import type { BusinessParameter } from '@/domain/parameters/BusinessParameter';

import { Button, Dialog, ErrorAlert, Field, inputClass } from '../components/ui';
import { usePreviewChange, useProposeChange } from './useParameters';

/**
 * Proponer un valor nuevo (COPAYNI-136). No publica nada: crea una propuesta que **otra** persona
 * tiene que aprobar.
 *
 * El valor actual se muestra al lado del propuesto, porque el error que esto evita es escribir un
 * número creyendo que el de ahora era otro. Y la vista previa se pide a mano antes de enviar: el
 * impacto depende del grupo del parámetro y conviene leerlo, no que aparezca y desaparezca
 * mientras se teclea.
 */
export function ProposeChangeDialog({
  parameter,
  open,
  onClose,
}: {
  parameter: BusinessParameter;
  open: boolean;
  onClose: () => void;
}) {
  const [value, setValue] = useState(parameter.value ?? '');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [reason, setReason] = useState('');
  const preview = usePreviewChange(parameter.key);
  const propose = useProposeChange(parameter.key);

  const close = () => {
    preview.reset();
    propose.reset();
    onClose();
  };

  const blocked = (preview.data?.violations.length ?? 0) > 0;

  return (
    <Dialog open={open} title={`Proponer un cambio en ${parameter.key}`} onClose={close}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          propose.mutate({ value, effectiveFrom, reason }, { onSuccess: close });
        }}
      >
        <dl className="rounded-md bg-muted p-3 text-sm">
          <dt className="text-ink-soft">Valor actual</dt>
          <dd className="font-mono break-all">
            {parameter.value ?? 'sin configurar'}
            {parameter.unit && <span className="ml-1 text-ink-soft">{parameter.unit}</span>}
          </dd>
        </dl>

        <Field label="Valor propuesto">
          {(field) => (
            <input
              {...field}
              className={inputClass}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              required
            />
          )}
        </Field>

        <Field
          label="Rige desde"
          hint="Tiene que ser posterior a hoy: deja ventana de revisión antes de que el valor rija."
        >
          {(field) => (
            <input
              {...field}
              type="date"
              className={inputClass}
              value={effectiveFrom}
              onChange={(event) => setEffectiveFrom(event.target.value)}
              required
            />
          )}
        </Field>

        <Field label="Motivo" hint="Queda en el registro de auditoría.">
          {(field) => (
            <textarea
              {...field}
              className={inputClass}
              rows={3}
              minLength={10}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              required
            />
          )}
        </Field>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={!value || preview.isPending}
            onClick={() => preview.mutate(value)}
          >
            Ver impacto
          </Button>
          {preview.isPending && <span className="text-sm text-ink-soft">Calculando…</span>}
        </div>

        {preview.isError && <ErrorAlert error={preview.error} />}

        {preview.data && (
          <section aria-label="Impacto" className="rounded-md border border-line p-3 text-sm">
            <p>{preview.data.impact.explanation}</p>
            {preview.data.impact.reached > 0 && (
              <p className="mt-1 font-medium">
                Alcanzaría a {preview.data.impact.reached} de {preview.data.impact.outOf}.
              </p>
            )}
            {preview.data.impact.removed.length > 0 && (
              <p className="mt-1">
                Deja de ofrecerse:{' '}
                <span className="font-mono">{preview.data.impact.removed.join(', ')}</span>
              </p>
            )}
            {preview.data.impact.added.length > 0 && (
              <p className="mt-1">
                Empieza a ofrecerse:{' '}
                <span className="font-mono">{preview.data.impact.added.join(', ')}</span>
              </p>
            )}
            {preview.data.violations.length > 0 && (
              <ul aria-label="Invariantes incumplidos" className="mt-2 flex flex-col gap-1">
                {preview.data.violations.map((violation) => (
                  <li key={violation.invariant} className="text-danger">
                    {violation.invariant}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {propose.isError && <ErrorAlert error={propose.error} />}

        <footer className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={close}>
            Cancelar
          </Button>
          <Button type="submit" disabled={propose.isPending || blocked}>
            {propose.isPending ? 'Enviando…' : 'Enviar propuesta'}
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}
