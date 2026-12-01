#!/bin/sh
# `mise run screenshots`: the README and docs screenshots (docs/screenshots/*.webp). Builds the
# image and its dev stage under tags of this run's own, starts compose.yaml with
# compose.screenshots.yaml as a project of its own on a network with no way out, seeds it with
# invented sample content, takes every shot in tools/screenshots/src/manifest.ts in light and dark,
# converts them to WebP into docs/screenshots, and removes the stack, its volumes and its images,
# also when a step fails. Needs only Docker. Commit the images it leaves.
set -eu

repo=$(cd "$(dirname "$0")/../.." && pwd)
cd "$repo"

run="$(date +%s)-$$"
project="uroboros-screenshots-${run}"
out=$(mktemp -d "${TMPDIR:-/tmp}/uroboros-screenshots.XXXXXX")

# Nothing in the developer's environment shapes this stack: compose.yaml reads UROBOROS_* from it.
for name in $(env | sed -n 's/^\(UROBOROS_[A-Za-z0-9_]*\)=.*/\1/p'); do
    unset "${name}"
done
SCREENSHOTS_RUN="${run}"
SCREENSHOTS_OUT="${out}"
SCREENSHOTS_UID=$(id -u)
SCREENSHOTS_GID=$(id -g)
SCREENSHOTS_USER=maya
SCREENSHOTS_PASSWORD=screenshots-only-password
export SCREENSHOTS_RUN SCREENSHOTS_OUT SCREENSHOTS_UID SCREENSHOTS_GID SCREENSHOTS_USER SCREENSHOTS_PASSWORD

stack() {
    # /dev/null in place of the repo's .env, which is the developer's.
    docker compose -p "${project}" --env-file /dev/null \
        -f compose.yaml -f compose.screenshots.yaml "$@"
}

cleanup() {
    status=$?
    trap - EXIT INT TERM
    stack --profile tools down --volumes --remove-orphans >/dev/null 2>&1 || true
    docker image rm "uroboros:screenshots-${run}" "uroboros:screenshots-dev-${run}" \
        >/dev/null 2>&1 || true
    rm -rf "${out}"
    exit "${status}"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

echo "==> building the images (${run})"
stack --profile tools build uroboros seed
echo "==> starting the stack"
stack up --detach --wait --wait-timeout 300
echo "==> seeding the sample content"
stack run --rm seed
echo "==> taking the screenshots"
mkdir -p "${out}/png"
stack run --rm shots

echo "==> converting to WebP"
mkdir -p "${out}/webp"
stack run --rm --no-deps -v "${repo}/scripts/screenshots:/scripts:ro" --entrypoint sh seed \
    /scripts/to-webp.sh /out/png /out/webp

mkdir -p docs/screenshots
rm -f docs/screenshots/*.webp
cp "${out}"/webp/*.webp docs/screenshots/
echo "==> $(find docs/screenshots -name '*.webp' | wc -l) screenshots in docs/screenshots"
