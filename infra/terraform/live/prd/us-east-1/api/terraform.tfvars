# Valores de prd sin secretos. image_tag no va aquí: lo pasa el pipeline (-var image_tag=<sha>).

# Cuenta AWS dedicada de prd (ADR, D2), gestión de la organización o-z52poswyp2.
aws_account_id = "079982009754"

# Responsables para las etiquetas de costos.
owner       = "plataforma-ayni"
cost_center = "ayni-prd"

# Delegado desde GoDaddy a una zona de Route 53 de esta cuenta (README, dominio).
api_domain_name = "backend-ayni.solutionserj.com"

# Zona propia, delegada desde GoDaddy igual que backend-ayni y creada por el stack dns, que se
# aplica antes que este. El sitio vive en el ápice de esa zona.
backoffice_domain_name = "backoffice.solutionserj.com"

# CAMBIAR al verificar Identity Center (COPAYNI-72). Vacío: la CSP solo deja hablar con la API.
backoffice_oidc_issuer = ""

# Cuenta de New Relic de prd, la misma del stack account.
new_relic = {
  enabled    = true
  account_id = 8067917
  region     = "US"
}

# Activar después del primer despliegue, cuando la API ya reportó a New Relic.
slo = {
  enabled = false
}

alert_emails = []

# Envio del codigo de verificacion por correo (pending-scope T6). El remitente vive en la zona de
# la API, que ya esta delegada desde GoDaddy, asi que Terraform publica solo los 3 CNAME de DKIM.
#
# route53_zone_id es el id de aws_route53_zone.api, y tiene que ser un valor literal: si se tomara
# del recurso, su id no se conoce durante el plan y el count de los registros DKIM queda
# indeterminado. Si alguna vez se recrea la zona, el nuevo id se obtiene con:
#   terraform apply -target=aws_route53_zone.api && terraform output route53_zone_id
# CAMBIAR el buzon que recibira los informes de DMARC (null: politica sin informes).
# SMS por Infobip (COPAYNI-200). AWS queda descartado para Peru: exige un short code cuyo cargo
# mensual el PO no autorizo (COPAYNI-198). Infobip no crea ningun recurso en AWS, solo variables de
# entorno; la API Key va al secreto de la API bajo la clave otp_infobip_api_key.
#
# ATENCION, porque este bloque YA NO ESTA COMENTADO: en cuanto se aplique el stack con la API Key
# cargada en el secreto, el canal de SMS queda ENCENDIDO y el OTP empieza a costar dinero. La
# barrera ya no es este fichero, es el apply. Antes de ese apply faltan dos cosas:
#
#   1. El resultado del spike COPAYNI-200: que un SMS llegue de verdad a un celular peruano, con
#      que remitente, en cuanto tiempo y a que tarifa real. Hoy no ha salido ningun mensaje.
#   2. El tope de envios por numero de destino (COPAYNI-201). Sin el, el contador arranca en cero
#      con cada numero nuevo y una sola IP puede gastar unos US$ 19.90 por minuto.
#
# El remitente "Ayni" esta por confirmar: la tabla de paises de AWS dice que Peru no admite
# remitente alfanumerico, y esta por ver si eso es de AWS o del pais. Si el spike dice que no, aqui
# va el numero compartido que lo sustituya.
otp_messaging = {
  email = {
    domain          = "backend-ayni.solutionserj.com"
    from_address    = "Ayni <no-reply@backend-ayni.solutionserj.com>"
    route53_zone_id = "Z0628311B0DF39706VFE"
  }
  infobip = {
    base_url = "https://m9gkp2.api.infobip.com" # la de la cuenta, del portal; no hay una generica
    sender   = "Ayni"
  }
}
dmarc_report_email = null

# Configuración no secreta de la API en prd: solo lo que cambia respecto de los valores de
# producto, que viven una sola vez en modules/app-config.
app_config = {
  APP_NAME    = "ayni-api"
  APP_VERSION = "0.1.0"
  LOG_LEVEL   = "info"
  # El back-office sí es un frontend web y llama a /admin desde su propio dominio.
  CORS_ALLOWED_ORIGINS = "https://backend-ayni.solutionserj.com,https://backoffice.solutionserj.com"
  REQUEST_TIMEOUT      = "30000"
  BODY_LIMIT           = "100kb"
  RATE_LIMIT_TTL       = "60000"
  RATE_LIMIT_MAX       = "100"
  # Tope propio de /admin, agregado por IP para toda la API de administración (COPAYNI-74).
  ADMIN_RATE_LIMIT_TTL = "60000"
  ADMIN_RATE_LIMIT_MAX = "300"
  # Sin esto la API no arranca: el valor por defecto es fake y production lo prohíbe (COPAYNI-85).
  # Expo Push Service no pide credenciales salvo que se active su seguridad reforzada.
  PUSH_PROVIDER = "expo"
}
