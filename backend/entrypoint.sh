#!/bin/sh
set -e

python manage.py migrate --noinput
python manage.py collectstatic --noinput || true

exec daphne -b 0.0.0.0 -p 8000 transcendance.asgi:application