/**
 * Datos de ejemplo del catálogo visual (solo ambiente dev, para la revisión con UX).
 * No son textos de la app: por eso no van en los JSON de idioma.
 */
export const CATALOG_SAMPLES = {
  sections: {
    typography: 'Tipografía',
    buttons: 'Botones',
    badges: 'Badges',
    cards: 'Tarjetas y listas',
    controls: 'Controles',
    feedback: 'Estados y avisos',
    forms: 'Formularios',
    illustrations: 'Ilustraciones (D16-1)',
    circle: 'CircleCard',
    sheet: 'BottomSheet',
  },
  text: {
    display: 'Display 28',
    title: 'Title 22',
    highlight: 'Highlight 16',
    body: 'Body 14',
    caption: 'Caption 12',
    footnote: 'Footnote 10',
  },
  buttons: { primary: 'Continuar', secondary: 'Cerrar sesión', disabled: 'Deshabilitado' },
  badges: { primary: 'Sin cargo', success: 'Nueva', subtle: 'Te uniste' },
  card: { title: 'Abril 2025', description: '1200 de descuento' },
  listItem: {
    title: 'Documento de identidad',
    description: 'Requerido para verificar tu identidad',
  },
  toggle: { label: 'Descontar la cuota del pozo', description: 'Se descuenta en el mismo mes' },
  tabs: [
    { key: 'active', label: 'Activas' },
    { key: 'finished', label: 'Terminadas' },
  ],
  illustrations: {
    circle: 'junta',
    saving: 'ahorro',
    noCircles: 'vacio-juntas',
    noMovements: 'vacio-pagos',
    document: 'documento',
    payout: 'cobro',
    streak: 'racha',
    offline: 'sin-conexion',
  },
  emptyState: {
    title: 'No tienes pagos pendientes',
    description: 'Aparecerán aquí cuando te unas a una junta.',
    action: 'Unirme a una junta',
  },
  infoBanner: {
    message: 'La comisión de administración se reparte hasta tu turno de cobro.',
    link: 'Saber más',
  },
  textField: {
    label: 'Correo o teléfono',
    placeholder: 'Ingresa tu correo o teléfono',
    error: 'Formato inválido',
  },
  phone: { label: 'Teléfono', regionCode: 'PE', callingCode: '+51' },
  otp: { label: 'Código de verificación' },
  radios: {
    group: 'Método de cobro',
    wallet: {
      title: 'Billeteras digitales',
      description: 'Recibe tu pozo en una billetera digital.',
    },
    bank: {
      title: 'Transferencia bancaria',
      description: 'Directo a tu cuenta bancaria.',
      badge: 'Sin cargo',
    },
    unavailable: {
      title: 'Pago en agentes',
      description: 'Cobra en tiendas afiliadas.',
      reason: 'No disponible',
    },
  },
  stepper: { label: 'Paso 2 de 4' },
  /** Montos en unidades mayores y fechas ISO: el catálogo los formatea con Money y formatDate. */
  circle: {
    total: 24000,
    installment: 2000,
    fees: 2880,
    start: '2024-11-15',
    end: '2025-10-15',
    installmentPeriod: '/mes',
    turnLabel: 'Tu turno',
    durationLabel: '12 meses',
    feesLabel: 'Comisión de administración:',
    action: 'Unirme ahora',
    badge: 'Te uniste',
  },
  sheet: {
    open: 'Abrir hoja inferior',
    title: 'Elige la duración',
    close: 'Cerrar',
    body: 'Contenido de la hoja.',
  },
} as const;
