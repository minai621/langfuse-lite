-- Force single-row inserts during binary COPY of large bytea/text values.
CREATE OR REPLACE FUNCTION lite_copy_row() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
CREATE TRIGGER lite_copy_single BEFORE INSERT ON otlp_requests FOR EACH ROW EXECUTE FUNCTION lite_copy_row();
CREATE TRIGGER lite_copy_single BEFORE INSERT ON observations FOR EACH ROW EXECUTE FUNCTION lite_copy_row();
