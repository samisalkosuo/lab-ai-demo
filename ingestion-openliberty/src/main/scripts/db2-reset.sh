#!/bin/sh
# db2-reset.sh — Drop all Db2 tables, view and stored procedure, then recreate
#                the schema from scratch (equivalent to a fresh container start).
#
# WARNING: This operation is IRREVERSIBLE. All data will be permanently deleted.
#
# Connection is configured via the same environment variables used by the
# ingestion service.  Override any of them at docker run time:
#
#   podman run --rm --network=host \
#     -e DB2_PASSWORD=secret \
#     ingestion-openliberty:latest \
#     db2-reset.sh
#
# The vector dimension is read from $EMBEDDING_DIMENSION (default: 4096).
#
# Optional overrides (all have defaults):
#   DB2_HOST             default: localhost
#   DB2_PORT             default: 50000
#   DB2_DATABASE         default: ragdb
#   DB2_USER             default: db2inst1
#   DB2_PASSWORD         default: changeme
#   EMBEDDING_DIMENSION  default: 4096

DB2_HOST="${DB2_HOST:-localhost}"
DB2_PORT="${DB2_PORT:-50000}"
DB2_DATABASE="${DB2_DATABASE:-ragdb}"
DB2_USER="${DB2_USER:-db2inst1}"
DB2_PASSWORD="${DB2_PASSWORD:-changeme}"

CP="/config/apps/cli/WEB-INF/classes:/config/apps/cli/WEB-INF/lib/*"

exec java -cp "$CP" lab.aidemo.ingestion.db.Db2TransferCli \
  --mode reset \
  --url "jdbc:db2://${DB2_HOST}:${DB2_PORT}/${DB2_DATABASE}" \
  --user "${DB2_USER}" \
  --password "${DB2_PASSWORD}"
