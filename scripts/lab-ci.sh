#!/bin/bash
set -euo pipefail
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
export LAB_TEST_TOKEN=$(openssl rand -hex 24)
export LAB_USERS="{\"$LAB_TEST_TOKEN\":\"test\"}"
export LAB_TEST_URL=http://127.0.0.1:8080
trap 'docker compose down' EXIT
docker compose up -d --build
curl -fsS --retry 20 --retry-all-errors --retry-delay 2 "$LAB_TEST_URL/api/v1/capabilities"
node scripts/check-providers.mjs
pnpm e2e lab.spec
