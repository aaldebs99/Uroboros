#!/usr/bin/env bash
# Prints the `image:` of a service in a compose file. The third-party images are pinned there by
# exact tag and digest: Postgres, RustFS and Caddy in compose.yaml, and the Postgres with pgvector
# in compose/smart-search.yaml. Renovate's docker-compose manager keeps them current. CI and
# smoke-test.sh read them through this, the test setup through apps/server/test/composeImage.ts.
#
# Usage: compose-image.sh <service> [file, compose.yaml by default]
set -euo pipefail

SERVICE="${1:?Usage: compose-image.sh <service> [file]}"
FILE="${2:-compose.yaml}"
COMPOSE="$(dirname "$0")/../../${FILE}"

image="$(awk -v svc="  ${SERVICE}:" '
    $0 == svc { inside = 1; next }
    inside && /^  [^ ]/ { exit }
    inside && $1 == "image:" { print $2; exit }
' "${COMPOSE}")"
if [ -z "${image}" ]; then
    echo "${FILE} has no image for a service named ${SERVICE}" >&2
    exit 1
fi
echo "${image}"
