-- Private Kalender gehören ausschließlich ihrem Inhaber. Der Verein wird bei jeder Abfrage zusätzlich geprüft.
CREATE TABLE termin_pruefung (
  termin_id uuid PRIMARY KEY REFERENCES termin ON DELETE CASCADE,
  verein_id uuid NOT NULL REFERENCES verein ON DELETE CASCADE,
  stand jsonb NOT NULL,
  grund text NOT NULL,
  gemeldet timestamptz NOT NULL DEFAULT now(),
  behalten boolean NOT NULL DEFAULT false
);
--> statement-breakpoint
CREATE TABLE termin_papierkorb (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  verein_id uuid NOT NULL REFERENCES verein ON DELETE CASCADE,
  eigentuemer text REFERENCES "user" ON DELETE CASCADE,
  geloescht timestamptz NOT NULL DEFAULT now(),
  spiel jsonb NOT NULL,
  dienste jsonb NOT NULL,
  bedarf jsonb NOT NULL,
  mitfahrer jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX termin_papierkorb_ablauf ON termin_papierkorb(geloescht);
--> statement-breakpoint
DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['termin_pruefung','termin_papierkorb'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (verein_id = nullif(current_setting(''app.current_verein_id'', true), '''')::uuid)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_user',t);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE FUNCTION sichere_spiel() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM verein WHERE id = OLD.verein_id)
     OR (OLD.quelle = 'ics_feed' AND OLD.ics_schiedsrichter_id IS NULL) THEN
    RETURN OLD;
  END IF;
  INSERT INTO termin_papierkorb(verein_id,eigentuemer,spiel,dienste,bedarf,mitfahrer)
  VALUES (OLD.verein_id, OLD.ics_schiedsrichter_id, to_jsonb(OLD) - 'freigabe_token',
    coalesce((SELECT jsonb_agg(z) FROM termin_zuordnung z WHERE z.termin_id=OLD.id),'[]'),
    coalesce((SELECT jsonb_agg(b) FROM termin_dienst_bedarf b WHERE b.termin_id=OLD.id),'[]'),
    coalesce((SELECT jsonb_agg(m) FROM fahrt_mitfahrer m JOIN termin_zuordnung z ON z.id=m.zuordnung_id WHERE z.termin_id=OLD.id),'[]'));
  RETURN OLD;
END $$;
--> statement-breakpoint
CREATE TRIGGER sichere_spiel BEFORE DELETE ON termin FOR EACH ROW EXECUTE FUNCTION sichere_spiel();
