#!/bin/sh
set -eu
for origin in "${PUBLIC_ORIGIN:-}" "${ADMIN_ORIGIN:-}"; do
  printf '%s\n' "$origin" | grep -Eq '^https://[a-zA-Z0-9][a-zA-Z0-9.-]*[a-zA-Z0-9]$' || {
    echo 'PUBLIC_ORIGIN and ADMIN_ORIGIN must be HTTPS domain origins' >&2; exit 1;
  }
done
PUBLIC_HOST=$(printf '%s' "${PUBLIC_ORIGIN#https://}" | tr '[:upper:]' '[:lower:]')
ADMIN_HOST=$(printf '%s' "${ADMIN_ORIGIN#https://}" | tr '[:upper:]' '[:lower:]')
[ "$PUBLIC_HOST" != "$ADMIN_HOST" ] || { echo 'Separate admin hostname required' >&2; exit 1; }
export PUBLIC_HOST ADMIN_HOST
variables='${PUBLIC_ORIGIN} ${ADMIN_ORIGIN} ${PUBLIC_HOST} ${ADMIN_HOST}'
mkdir -p /etc/nginx/snippets
envsubst "$variables" < /etc/nginx/site-template.conf > /etc/nginx/conf.d/default.conf
for source in /etc/nginx/security-templates/security-*.conf; do
  name=$(basename "$source")
  envsubst "$variables" < "$source" > "/etc/nginx/snippets/dreamfactory-$name"
done
nginx -t
exec nginx -g 'daemon off;'
