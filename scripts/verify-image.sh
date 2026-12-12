#!/usr/bin/env bash
set -euo pipefail

python3 scripts/test_entrypoint.py
pnpm test:production
node scripts/verify-startup.mjs

if [[ "${1:-}" == "--release" ]]; then
  node scripts/template-smoke.mjs
fi
