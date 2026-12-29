#!/bin/sh
# db2-import.sh — Import all Db2 tables from /backup (or $DB2_EXPORT_DIR).
#
# Connection is configured via the same environment variables used by the
# ingestion service.  Override any of them at docker run time:
#
#   podman run --rm --network=host \
#     -v $(pwd)/backup:/backup \
#     -e DB2_PASSWORD=secret \
#     ingestion-openliberty:latest \
#     db2-import.sh
#
# The target database must already have the schema initialised (start the
# ingestion service against an empty database once before importing).
#
# Optional overrides (all have defaults):
#   DB2_HOST         default: localhost
#   DB2_PORT         default: 50000
#   DB2_DATABASE     default: ragdb
#   DB2_USER         default: db2inst1
#   DB2_PASSWORD     default: changeme
#   DB2_EXPORT_DIR   default: /backup

DB2_HOST="${DB2_HOST:-localhost}"
DB2_PORT="${DB2_PORT:-50000}"
DB2_DATABASE="${DB2_DATABASE:-ragdb}"
DB2_USER="${DB2_USER:-db2inst1}"
DB2_PASSWORD="${DB2_PASSWORD:-changeme}"
DB2_EXPORT_DIR="${DB2_EXPORT_DIR:-/backup}"

CP="/config/apps/cli/WEB-INF/classes:/config/apps/cli/WEB-INF/lib/*"

exec java -cp "$CP" lab.aidemo.ingestion.db.Db2TransferCli \
  --mode import \
  --url "jdbc:db2://${DB2_HOST}:${DB2_PORT}/${DB2_DATABASE}" \
  --user "${DB2_USER}" \
  --password "${DB2_PASSWORD}" \
  --dir "${DB2_EXPORT_DIR}"
