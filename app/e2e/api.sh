#!/usr/bin/env bash
# API para las pruebas de interfaz: base de pruebas desde cero, datos del demo y admin con PIN 111111.
# Nunca la base del servidor: exige TEST_DATABASE_URL (ver README).
set -euo pipefail
: "${TEST_DATABASE_URL:?Define TEST_DATABASE_URL, la base de pruebas de la API}"
cd "$(dirname "$0")/../../../../backend_engineer/apis/maldita_conducta_api"
export DATABASE_URL="$TEST_DATABASE_URL" SECRET_KEY=e2e-secret-e2e-secret-e2e-secret-e2e ADMIN_PIN=111111
# desde cero aunque pytest haya dejado tablas sin la marca de Alembic
uv run python -c "
import os
from sqlalchemy import create_engine, text
with create_engine(os.environ['DATABASE_URL']).begin() as c:
    c.execute(text('DROP SCHEMA public CASCADE; CREATE SCHEMA public'))
"
uv run alembic upgrade head
uv run python -m maldita_conducta_api.seed
exec uv run uvicorn maldita_conducta_api.main:app --port $((8001 + ${E2E_SLOT:-0}))
