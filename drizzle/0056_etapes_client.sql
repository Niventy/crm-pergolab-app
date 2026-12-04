-- Parcours client du 04/12/2026 : Acompte en attente → À métrer → Schéma à valider
-- → Commande fournisseur → En livraison → Pose à planifier → Pose planifiée → Posée
-- → Terminé (+ SAV, Annulée). « Devis envoyé » devient « En attente de signature ».
-- Étapes référencées par CODE : les renommages ne cassent rien.

-- 1) Positions du cycle 3 (place pour les nouvelles étapes).
UPDATE "stages" SET "position" = CASE "code"
  WHEN 'a_metrer' THEN 15
  WHEN 'metre_realise' THEN 16
  WHEN 'commande_fournisseur' THEN 17
  WHEN 'en_livraison' THEN 18
  WHEN 'pose_planifiee' THEN 20
  WHEN 'posee' THEN 21
  WHEN 'sav' THEN 23
  WHEN 'annulee' THEN 24
  ELSE "position" END
WHERE "cycle" = 3;
--> statement-breakpoint

-- 2) Nouvelles étapes (idempotent).
INSERT INTO "stages" ("nom", "code", "position", "couleur", "cycle", "is_gagnee", "is_perdue")
SELECT v.nom, v.code, v.position, v.couleur, 3, false, false
FROM (VALUES
  ('Acompte en attente', 'acompte_attente', 14, '#f59e0b'),
  ('Pose à planifier', 'pose_a_planifier', 19, '#0891b2'),
  ('Terminé', 'termine', 22, '#15803d')
) AS v(nom, code, position, couleur)
WHERE NOT EXISTS (SELECT 1 FROM "stages" s WHERE s."code" = v.code);
--> statement-breakpoint

-- 3) Libellés.
UPDATE "stages" SET "nom" = 'En attente de signature' WHERE "code" = 'devis_envoye';
--> statement-breakpoint
UPDATE "stages" SET "nom" = 'Schéma à valider' WHERE "code" = 'metre_realise';
--> statement-breakpoint

-- 4) Fiches existantes : « À métrer » sans aucun paiement → « Acompte en attente ».
UPDATE "leads" SET "stage_id" = (SELECT "id" FROM "stages" WHERE "code" = 'acompte_attente')
WHERE "deleted_at" IS NULL
  AND "stage_id" = (SELECT "id" FROM "stages" WHERE "code" = 'a_metrer')
  AND coalesce("acompte_encaisse", 0) + coalesce("paiement_espece", 0) <= 0;
--> statement-breakpoint

-- 5) « Posée » et tout encaissé (TTC connu) → « Terminé ».
UPDATE "leads" SET "stage_id" = (SELECT "id" FROM "stages" WHERE "code" = 'termine')
WHERE "deleted_at" IS NULL
  AND "stage_id" = (SELECT "id" FROM "stages" WHERE "code" = 'posee')
  AND "montant_ttc" IS NOT NULL AND "montant_ttc" > 0
  AND coalesce("acompte_encaisse", 0) + coalesce("paiement_espece", 0) >= "montant_ttc" - 0.01;
