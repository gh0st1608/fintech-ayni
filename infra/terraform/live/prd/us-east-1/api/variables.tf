variable "aws_account_id" {
  description = "Cuenta AWS dedicada de prd (ADR, D2)."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id)) && var.aws_account_id != "000000000000"
    error_message = "Definir el ID real de la cuenta dedicada (12 dígitos) en terraform.tfvars."
  }
}

variable "region" {
  description = "Región de prd (ADR, D1)."
  type        = string
  default     = "us-east-1"
}

variable "owner" {
  description = "Responsable del stack (etiqueta Owner)."
  type        = string
}

variable "cost_center" {
  description = "Centro de costos (etiqueta CostCenter)."
  type        = string
}

variable "image_tag" {
  description = "SHA del commit de la imagen a desplegar. Lo pasa el pipeline."
  type        = string

  validation {
    condition     = can(regex("^[0-9a-f]{7,40}$", var.image_tag))
    error_message = "Usar el SHA del commit: las etiquetas del repositorio son inmutables."
  }
}

variable "api_domain_name" {
  description = "Dominio público de la API (ADR, D3)."
  type        = string
}

variable "backoffice_domain_name" {
  description = "Dominio del back-office. Dentro de la zona delegada de la API para no depender de otra delegación en GoDaddy (COPAYNI-74)."
  type        = string
}

variable "backoffice_oidc_issuer" {
  description = "Emisor OIDC del login del personal, para que la CSP del back-office deje hablar con él. Vacío hasta verificar el proveedor (COPAYNI-72)."
  type        = string
  default     = ""
}

variable "app_config" {
  description = "Configuración no secreta de la API (variables de entorno). Ver apps/backend/.env.example."
  type        = map(string)
}

variable "new_relic" {
  description = "Cuenta de New Relic de prd. Debe coincidir con la del stack account."
  type = object({
    enabled    = bool
    account_id = number
    region     = optional(string, "US")
  })

  validation {
    condition     = !var.new_relic.enabled || var.new_relic.account_id > 0
    error_message = "Con New Relic activo, definir account_id."
  }

  validation {
    condition     = contains(["US", "EU"], var.new_relic.region)
    error_message = "Valores permitidos: US, EU."
  }
}

variable "slo" {
  description = "SLO en New Relic. Activar (enabled = true) después del primer despliegue, cuando la API ya reportó."
  type = object({
    enabled              = bool
    availability_target  = optional(number, 99.9)
    latency_target       = optional(number, 99)
    latency_threshold_ms = optional(number, 800)
  })
  default = { enabled = false }
}

variable "alert_emails" {
  description = "Correos que reciben las alarmas."
  type        = list(string)
  default     = []
}

variable "alarm_config" {
  description = "Umbrales de las alarmas de respaldo de CloudWatch. null: los valores iniciales del módulo."
  type = object({
    latency_p95_ms        = number
    error_rate_percent    = number
    cpu_percent           = number
    memory_percent        = number
    db_cpu_percent        = number
    db_free_storage_gb    = number
    evaluation_periods    = number
    datapoints_to_alarm   = number
    period_seconds        = number
    min_requests_for_rate = number
  })
  default = null
}

variable "new_relic_api_key" {
  description = "User API key de New Relic (TF_VAR_new_relic_api_key, desde el secreto NEW_RELIC_API_KEY). Efímera: no queda en el estado ni en el plan."
  type        = string
  default     = null
  sensitive   = true
  ephemeral   = true
}

variable "circle_cycle_enabled" {
  description = "Habilita la tarea diaria del ciclo de los círculos. Requiere CIRCLE_PAYMENTS_ADAPTER real en app_config."
  type        = bool
  default     = false
}

variable "otp_messaging" {
  description = "Envío real del OTP (modules/otp-messaging): email con SES, y SMS con End User Messaging SMS (sms) o con Infobip (infobip), que son dos proveedores del mismo canal. Vacío: sin envío."
  type = object({
    email = optional(object({
      domain          = string
      from_address    = string
      route53_zone_id = optional(string)
    }))
    sms = optional(object({
      origination_identity_arn = string
    }))
    infobip = optional(object({
      base_url = string
      sender   = string
    }))
  })
  default = {}
}

variable "dmarc_report_email" {
  description = "Buzón que recibe los informes agregados de DMARC (rua). null: política sin informes."
  type        = string
  default     = null
}

variable "database_app_username" {
  description = "Usuario de PostgreSQL con el que se conecta la API. Lo crea el runner de migraciones con la credencial maestra; no tiene permisos de DDL (COPAYNI-12)."
  type        = string
  default     = "ayni_app"

  validation {
    condition     = can(regex("^[a-z_][a-z0-9_]{2,62}$", var.database_app_username))
    error_message = "Tiene que ser un identificador PostgreSQL en minúsculas."
  }
}
