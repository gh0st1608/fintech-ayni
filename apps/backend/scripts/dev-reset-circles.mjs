// Borra juntas de la base local, con sus membresías, contratos, firmas y avisos
// (docs/runbooks/piloto-5-personas.md §8.1). Pensado para dejar la app
// limpia antes de un piloto: las juntas de prueba antiguas confunden a quien entra por primera vez.
//
// Solo funciona contra el contenedor local. En los ambientes desplegados una junta se cancela o
// se pausa desde el back-office, nunca se borra: ahí el rastro de auditoría es obligatorio.
//
//   npm run dev:reset-circles                      muestra qué borraría, sin tocar nada
//   npm run dev:reset-circles -- --si              borra todas las juntas
//   npm run dev:reset-circles -- --si --id=<uuid>  borra solo esas (--id se puede repetir)
import pg from 'pg';

const args = process.argv.slice(2);
const ayuda = args.includes('--help') || args.includes('-h');
const confirmado = args.includes('--si');
const ids = args.filter((a) => a.startsWith('--id=')).map((a) => a.slice('--id='.length));
const desconocido = args.find(
  (a) => a !== '--si' && a !== '--help' && a !== '-h' && !a.startsWith('--id='),
);
if (desconocido) throw new Error(`Opción no reconocida: ${desconocido}. Prueba con --help`);
const malFormado = ids.find((i) => !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(i));
if (!ayuda && malFormado) throw new Error(`No parece el id de una junta: ${malFormado}`);

if (ayuda) {
  process.stdout.write(
    'Uso: npm run dev:reset-circles -- [--si] [--id=<uuid>]...\n' +
      '  sin --si solo informa; --id limita el borrado a esas juntas\n',
  );
}

if (!ayuda) await borrarJuntas();

async function borrarJuntas() {
  const host = process.env.DB_HOST ?? '127.0.0.1';
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error(`Solo se admite la base local, y DB_HOST apunta a ${host}`);
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('NODE_ENV=production: este script no se ejecuta contra un ambiente desplegado');
  }

  // Más hondo primero: ocho de las once claves foráneas hacia circles son RESTRICT, así que el orden
  // no es decorativo. Las tres CASCADE (invitaciones y propuestas de inicio) se borran aquí también,
  // para poder informar cuántas filas se llevó por delante.
  const EN_ORDEN = [
    [
      'circle_expulsion_reversals',
      'expulsion_id in (select id from circle_expulsions where circle_id = any($1))',
    ],
    [
      'debt_writeoffs',
      'expulsion_id in (select id from circle_expulsions where circle_id = any($1))',
    ],
    [
      'delinquency_waivers',
      'expulsion_id in (select id from circle_expulsions where circle_id = any($1))',
    ],
    [
      'refund_releases',
      'expulsion_id in (select id from circle_expulsions where circle_id = any($1))',
    ],
    [
      'installment_payment_methods',
      'installment_id in (select id from circle_installments where circle_id = any($1))',
    ],
    [
      'agreement_signature_challenges',
      'agreement_id in (select id from membership_agreements where circle_id = any($1))',
    ],
    [
      'agreement_signatures',
      'agreement_id in (select id from membership_agreements where circle_id = any($1))',
    ],
    ['membership_agreements', 'circle_id = any($1)'],
    ['circle_expulsions', 'circle_id = any($1)'],
    ['circle_installments', 'circle_id = any($1)'],
    ['circle_payouts', 'circle_id = any($1)'],
    ['circle_queue_entries', 'circle_id = any($1)'],
    ['circle_admin_events', 'circle_id = any($1)'],
    ['circle_invitations', 'circle_id = any($1)'],
    ['circle_start_responses', 'circle_id = any($1)'],
    ['circle_start_proposals', 'circle_id = any($1)'],
    ['circle_memberships', 'circle_id = any($1)'],
    // La notificación de «fulano se unió» guarda la junta en el JSON, sin clave foránea: si no se
    // borra aquí queda colgada en la bandeja de la app apuntando a una junta que ya no existe.
    ['notifications', "data->>'circleId' = any(select unnest($1::uuid[])::text)"],
    ['circles', 'id = any($1)'],
  ];

  // agreement_signatures y circle_admin_events son de solo inserción por diseño (ledger_reject_change).
  // Se apagan DENTRO de la transacción, para que un fallo las restaure sola al revertir.
  const PROTEGIDAS = [
    ['agreement_signatures', 'tr_agreement_signatures_insert_only'],
    ['circle_admin_events', 'tr_circle_admin_events_insert_only'],
  ];

  const cliente = new pg.Client({
    host,
    port: Number(process.env.DB_PORT ?? 5432),
    database: process.env.DB_NAME ?? 'ayni',
    user: process.env.DB_USERNAME ?? 'ayni',
    password: process.env.DB_PASSWORD ?? 'ayni',
  });
  await cliente.connect();

  try {
    const filtro = ids.length ? 'where id = any($1)' : '';
    const { rows: juntas } = await cliente.query(
      `select id, payout_amount, currency, turns, cycle_state from circles ${filtro} order by created_at`,
      ids.length ? [ids] : [],
    );
    // El id que no existe se avisa antes que la lista vacía: quien pasa --id pidió una junta
    // concreta, y «no hay juntas que borrar» le haría creer que ya estaba borrada.
    if (ids.length) {
      const halladas = new Set(juntas.map((j) => j.id));
      const faltan = ids.filter((i) => !halladas.has(i));
      if (faltan.length) throw new Error(`No existen estas juntas: ${faltan.join(', ')}`);
    }
    if (juntas.length === 0) {
      process.stdout.write('No hay juntas que borrar.\n');
      return;
    }
    const objetivo = juntas.map((j) => j.id);

    process.stdout.write(`Juntas (${juntas.length}):\n`);
    for (const j of juntas) {
      process.stdout.write(
        // payout_amount va en céntimos, como todo monto del dominio (Money).
        `  ${j.id}  ${(Number(j.payout_amount) / 100).toFixed(2)} ${j.currency}` +
          `  ${j.turns} turnos  ${j.cycle_state}\n`,
      );
    }

    // El dinero no se borra. Si una junta ya movió el libro contable, que decida una persona.
    const { rows: contable } = await cliente.query(
      'select count(*)::int as n from ledger_transactions where circle_id = any($1)',
      [objetivo],
    );
    if (contable[0].n > 0) {
      throw new Error(
        `Hay ${contable[0].n} transacciones contables en esas juntas. ledger_transactions y ` +
          'ledger_entries son inmutables incluso con los disparadores apagados: resuélvelo a mano ' +
          'o excluye esas juntas con --id.',
      );
    }

    if (!confirmado) {
      process.stdout.write(
        '\nEsto es solo un informe. Para borrarlas: npm run dev:reset-circles -- --si\n',
      );
      return;
    }

    await cliente.query('begin');
    try {
      for (const [tabla, disparador] of PROTEGIDAS) {
        await cliente.query(`alter table ${tabla} disable trigger ${disparador}`);
      }
      const borradas = [];
      for (const [tabla, condicion] of EN_ORDEN) {
        const { rowCount } = await cliente.query(`delete from ${tabla} where ${condicion}`, [
          objetivo,
        ]);
        if (rowCount > 0) borradas.push([tabla, rowCount]);
      }
      for (const [tabla, disparador] of PROTEGIDAS) {
        await cliente.query(`alter table ${tabla} enable trigger ${disparador}`);
      }
      await cliente.query('commit');
      process.stdout.write('\nBorrado:\n');
      for (const [tabla, n] of borradas) process.stdout.write(`  ${tabla}: ${n}\n`);
    } catch (error) {
      await cliente.query('rollback');
      throw error;
    }

    // Dejar un disparador apagado silenciaría la auditoría durante todo el piloto, así que se
    // comprueba siempre, y no solo cuando el borrado va bien.
    const { rows: estado } = await cliente.query(
      `select c.relname, t.tgname, t.tgenabled from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where not t.tgisinternal and t.tgfoid::regproc::text like '%ledger_reject%' order by 1, 2`,
    );
    const apagados = estado.filter((t) => t.tgenabled !== 'O');
    if (apagados.length > 0) {
      throw new Error(
        `Quedaron disparadores apagados: ${apagados.map((t) => t.tgname).join(', ')}. ` +
          'Reactívalos con: alter table <tabla> enable trigger <disparador>',
      );
    }
    process.stdout.write(`\nLos ${estado.length} disparadores de solo inserción siguen activos.\n`);
  } finally {
    await cliente.end();
  }
}
