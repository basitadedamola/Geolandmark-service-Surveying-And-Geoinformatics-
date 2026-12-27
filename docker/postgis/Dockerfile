# PostgreSQL 17 with PostGIS 3, built on the official multi-architecture image so it
# runs natively on both Intel/AMD and ARM (Apple Silicon) machines. The postgres
# image already has the PGDG apt repository configured.
FROM postgres:16-bookworm
RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-16-postgis-3 \
  && rm -rf /var/lib/apt/lists/*
