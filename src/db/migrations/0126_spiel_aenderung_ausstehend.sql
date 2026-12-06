CREATE TABLE IF NOT EXISTS "spiel_aenderung_ausstehend" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"verein_id" uuid NOT NULL,
	"termin_id" uuid NOT NULL,
	"empfaenger" text NOT NULL,
	"rolle" text,
	"daten" jsonb NOT NULL,
	"aktualisiert_am" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "spiel_aenderung_ausstehend" ADD CONSTRAINT "spiel_aenderung_ausstehend_verein_id_verein_id_fk" FOREIGN KEY ("verein_id") REFERENCES "public"."verein"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "spiel_aenderung_ausstehend" ADD CONSTRAINT "spiel_aenderung_ausstehend_termin_id_termin_id_fk" FOREIGN KEY ("termin_id") REFERENCES "public"."termin"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "spiel_aenderung_ausstehend_termin_empfaenger_idx" ON "spiel_aenderung_ausstehend" USING btree ("termin_id","empfaenger");--> statement-breakpoint
-- Systemweit wie verein_protokoll (0060): nur die privilegierte Rolle (adminDb) greift zu, nie ein Mandanten-Request (app_user).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    REVOKE ALL ON TABLE "spiel_aenderung_ausstehend" FROM app_user;
  END IF;
END $$;
