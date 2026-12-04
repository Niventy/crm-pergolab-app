-- Leads du formulaire du site pergolab.fr (raw_payload.platform = 'site') :
-- ils arrivaient étiquetés « Meta Lead Ads ». Source corrigée + modèle (audience).
UPDATE "leads" SET "source" = 'Site web'
WHERE "raw_payload"->>'platform' = 'site' AND "source" = 'Meta Lead Ads';
--> statement-breakpoint
UPDATE "leads" SET "gamme" = "raw_payload"->>'audience'
WHERE "raw_payload"->>'platform' = 'site' AND "gamme" IS NULL
  AND coalesce("raw_payload"->>'audience', '') NOT IN ('', 'BROAD');
