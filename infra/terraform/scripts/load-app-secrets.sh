#!/usr/bin/env bash
#
# Carga los secretos de la API en Secrets Manager sin que pasen por el estado de Terraform.
#
# Terraform crea los contenedores (aws_secretsmanager_secret) y nunca ve su contenido; este script
# los rellena. Lee el JSON que ya tiene cada secreto, le anade solo las claves que faltan y lo
# vuelve a escribir entero, porque put-secret-value reemplaza la version completa: escribir una
# clave suelta borraria las demas.
#
#   infra/terraform/scripts/load-app-secrets.sh --env prd
#   infra/terraform/scripts/load-app-secrets.sh --env prd --dry-run
#   infra/terraform/scripts/load-app-secrets.sh --env prd --rotate otp_pepper
#
# Una clave que ya tiene valor no se pisa salvo que se pida con --rotate. Los valores no se
# imprimen nunca, ni se pasan por la linea de ordenes: el JSON viaja en un fichero temporal con
# permisos 600 que se borra al terminar.
set -euo pipefail

readonly SECRET_API_KEYS=(jwt_private_key otp_pepper field_encryption_key)
readonly SECRET_DB_KEYS=(username password)
readonly DB_APP_USERNAME=ayni_app

env_name=""
region="us-east-1"
profile=""
dry_run=false
rotate=()
force_field_key=false

uso() {
  sed -n '3,16p' "$0" | sed 's/^# \{0,1\}//'
  cat <<'TXT'

Opciones:
  --env <dev|prd>       Obligatoria. Prefija los secretos como ayni-<env>.
  --region <region>     Por defecto us-east-1.
  --profile <perfil>    Por defecto ayni-<env>.
  --rotate <clave>      Regenera una clave que ya tiene valor. Repetible.
  --dry-run             Dice que haria y no escribe nada.
  --force-field-key     Exigido para rotar field_encryption_key.
  -h, --help            Esta ayuda.

La API Key de Infobip no se puede generar: llega del portal. Se toma de la variable de entorno
OTP_INFOBIP_API_KEY, y si no esta y hay terminal, se pide sin mostrarla en pantalla.
TXT
}

error() {
  printf '\033[31merror:\033[0m %s\n' "$1" >&2
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env) env_name="${2:-}"; shift 2 ;;
    --region) region="${2:-}"; shift 2 ;;
    --profile) profile="${2:-}"; shift 2 ;;
    --rotate) rotate+=("${2:-}"); shift 2 ;;
    --dry-run) dry_run=true; shift ;;
    --force-field-key) force_field_key=true; shift ;;
    -h|--help) uso; exit 0 ;;
    *) error "opcion desconocida: $1 (--help para la ayuda)" ;;
  esac
done

[[ -n "$env_name" ]] || error "falta --env (dev o prd)"
[[ "$env_name" == "dev" || "$env_name" == "prd" ]] || error "--env admite dev o prd, no '$env_name'"
[[ -n "$profile" ]] || profile="ayni-${env_name}"

for binario in aws openssl python3; do
  command -v "$binario" >/dev/null 2>&1 || error "hace falta '$binario' en el PATH"
done

readonly name="ayni-${env_name}"
readonly secret_api="${name}/api/secrets"
readonly secret_db="${name}/db/app"

# Los valores van a Secrets Manager en un fichero, no en argv: 'ps' muestra la linea de ordenes de
# cualquier proceso de la maquina.
umask 077
tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT

# El AWS CLI de Windows no entiende las rutas de MSYS: file:///tmp/x no resuelve, file://C:/... si.
ruta_file() {
  if command -v cygpath >/dev/null 2>&1; then
    printf 'file://%s' "$(cygpath -m "$1")"
  else
    printf 'file://%s' "$1"
  fi
}

aws_ses() { aws --profile "$profile" --region "$region" "$@"; }

# Un contenedor que no existe es un apply que falta: este script no crea secretos, los rellena.
comprobar_contenedor() {
  aws_ses secretsmanager describe-secret --secret-id "$1" --query Name --output text >/dev/null 2>&1 ||
    error "el secreto '$1' no existe. Crearlo antes con:
    terraform apply -target=aws_secretsmanager_secret.api -target=aws_secretsmanager_secret.database_app_user"
}

# Devuelve el JSON actual, o {} si el contenedor todavia no tiene ninguna version.
leer_secreto() {
  local salida
  if salida="$(aws_ses secretsmanager get-secret-value --secret-id "$1" --query SecretString --output text 2>/dev/null)"; then
    [[ -n "$salida" && "$salida" != "None" ]] && printf '%s' "$salida" || printf '{}'
  else
    printf '{}'
  fi
}

contiene() {
  local aguja="$1"; shift
  local x
  for x in "$@"; do [[ "$x" == "$aguja" ]] && return 0; done
  return 1
}

generar() {
  case "$1" in
    # P-256 en PKCS#8, que es lo que valida la API (JWT_PRIVATE_KEY, ES256).
    jwt_private_key) openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 2>/dev/null ;;
    # 32 bytes en base64: OTP_PEPPER pide 32 caracteres y FIELD_ENCRYPTION_KEY exactamente 44.
    otp_pepper|field_encryption_key) openssl rand -base64 32 ;;
    # Sin comillas ni barras: el runner de migraciones la interpola en un CREATE ROLE.
    password) openssl rand -base64 24 | tr -d '/+=' ;;
    username) printf '%s' "$DB_APP_USERNAME" ;;
    *) return 1 ;;
  esac
}

# Mezcla las claves nuevas en el JSON actual. Todo por stdin: ni los valores ni el JSON pasan por
# la linea de ordenes.
fusionar() {
  PYTHONIOENCODING=utf-8 python3 -I -c '
import json, sys
actual = json.loads(sys.stdin.readline() or "{}")
nuevas = json.loads(sys.stdin.read() or "{}")
actual.update(nuevas)
sys.stdout.write(json.dumps(actual, indent=2, sort_keys=True, ensure_ascii=False) + "\n")
'
}

json_de_pares() {
  PYTHONIOENCODING=utf-8 python3 -I -c '
import json, sys
d = {}
for linea in sys.stdin.read().split("\x00"):
    if not linea:
        continue
    k, _, v = linea.partition("=")
    d[k] = v
sys.stdout.write(json.dumps(d))
'
}

tiene_clave() {
  printf '%s' "$1" | PYTHONIOENCODING=utf-8 python3 -I -c '
import json, sys
d = json.load(sys.stdin)
v = d.get(sys.argv[1])
sys.exit(0 if isinstance(v, str) and v.strip() else 1)
' "$2"
}

procesar() {
  local secret_id="$1"; shift
  local claves=("$@")
  local actual clave pendientes=() acciones=0

  comprobar_contenedor "$secret_id"
  actual="$(leer_secreto "$secret_id")"

  printf '\n\033[1m%s\033[0m\n' "$secret_id"

  local pares=""
  for clave in "${claves[@]}"; do
    local valor=""
    if tiene_clave "$actual" "$clave"; then
      if contiene "$clave" "${rotate[@]+"${rotate[@]}"}"; then
        if [[ "$clave" == "field_encryption_key" && "$force_field_key" != true ]]; then
          error "rotar field_encryption_key deja ilegible lo ya cifrado (el CCI de las cuentas de
    cobro). Si de verdad es lo que se quiere, repetir con --force-field-key."
        fi
        valor="$(generar "$clave")" || error "no se sabe generar '$clave'"
        printf '  %-22s rotada\n' "$clave"
      else
        printf '  %-22s ya tiene valor, se conserva\n' "$clave"
        continue
      fi
    else
      valor="$(generar "$clave")" || error "no se sabe generar '$clave'"
      printf '  %-22s creada\n' "$clave"
    fi
    pares+="${clave}=${valor}"$'\x00'
    acciones=$((acciones + 1))
  done

  # La API Key de Infobip no se genera: o llega del entorno, o se pide, o se deja para otra vez.
  if [[ "$secret_id" == "$secret_api" ]]; then
    local infobip="${OTP_INFOBIP_API_KEY:-}"
    if tiene_clave "$actual" otp_infobip_api_key && ! contiene otp_infobip_api_key "${rotate[@]+"${rotate[@]}"}"; then
      printf '  %-22s ya tiene valor, se conserva\n' "otp_infobip_api_key"
    else
      if [[ -z "$infobip" && -t 0 ]]; then
        printf '  API Key de Infobip (Enter para omitir): ' >&2
        read -rs infobip || true
        printf '\n' >&2
      fi
      if [[ -n "$infobip" ]]; then
        [[ ${#infobip} -ge 32 ]] || error "la API Key de Infobip es mas corta de 32 caracteres: revisar que se copio entera"
        pares+="otp_infobip_api_key=${infobip}"$'\x00'
        acciones=$((acciones + 1))
        printf '  %-22s cargada\n' "otp_infobip_api_key"
      else
        printf '  %-22s sin valor, se omite\n' "otp_infobip_api_key"
      fi
    fi
  fi

  if [[ "$acciones" -eq 0 ]]; then
    printf '  nada que hacer\n'
    return 0
  fi

  if [[ "$dry_run" == true ]]; then
    printf '  \033[33m--dry-run: no se escribe nada\033[0m\n'
    return 0
  fi

  local destino="${tmp_dir}/$(printf '%s' "$secret_id" | tr '/' '_').json"
  { printf '%s\n' "$actual"; printf '%s' "$pares" | json_de_pares; } | fusionar >"$destino"

  aws_ses secretsmanager put-secret-value \
    --secret-id "$secret_id" \
    --secret-string "$(ruta_file "$destino")" \
    --query VersionId --output text >/dev/null

  rm -f "$destino"
  printf '  \033[32mescrito\033[0m\n'
}

printf 'Cuenta: ' 
aws_ses sts get-caller-identity --query Account --output text | tr -d "\r"

procesar "$secret_api" "${SECRET_API_KEYS[@]}"
procesar "$secret_db" "${SECRET_DB_KEYS[@]}"

printf '\nListo. Los valores no se han impreso en ningun momento.\n'
