#!/usr/bin/env bash
# What the image needs of ONNX Runtime (docs/smart-search.md), from the installed workspace: its
# npm package holds a library for every platform, 300 MB of them, and the image takes Linux x64's
# alone, with the JavaScript that loads it. The server bundle leaves it out (tsdown.config.ts), as a
# native library can't be bundled.
#
# Usage: bundle-onnxruntime.sh <workspace> <destination node_modules>
set -euo pipefail

WORKSPACE="${1:?Usage: bundle-onnxruntime.sh <workspace> <destination node_modules>}"
TO="${2:?Usage: bundle-onnxruntime.sh <workspace> <destination node_modules>}"

NODE="$(readlink -f "${WORKSPACE}/apps/server/node_modules/onnxruntime-node")"
# pnpm puts a package's own dependencies beside it.
COMMON="$(readlink -f "${NODE}/../onnxruntime-common")"

mkdir -p "${TO}/onnxruntime-node/bin/napi-v6/linux" "${TO}/onnxruntime-common"
cp -r "${NODE}/package.json" "${NODE}/dist" "${TO}/onnxruntime-node/"
cp -r "${NODE}/bin/napi-v6/linux/x64" "${TO}/onnxruntime-node/bin/napi-v6/linux/"
cp -r "${COMMON}/package.json" "${COMMON}/dist" "${TO}/onnxruntime-common/"
