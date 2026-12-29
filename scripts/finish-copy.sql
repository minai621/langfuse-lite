DROP TRIGGER IF EXISTS lite_copy_single ON otlp_requests;
DROP TRIGGER IF EXISTS lite_copy_single ON observations;
DROP FUNCTION IF EXISTS lite_copy_row();
SELECT setval(pg_get_serial_sequence('otlp_requests','id'),coalesce(max(id),1),count(*)>0) FROM otlp_requests;
ANALYZE observations;
