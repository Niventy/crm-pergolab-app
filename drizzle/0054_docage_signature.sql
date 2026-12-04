ALTER TABLE "validations_chantier" ADD COLUMN "docage_transaction_id" text;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD COLUMN "docage_file_id" text;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD COLUMN "docage_statut" text;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD COLUMN "docage_envoye_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD COLUMN "docage_envoye_par" uuid;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD COLUMN "preuve_document_id" uuid;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD CONSTRAINT "validations_chantier_docage_envoye_par_profiles_id_fk" FOREIGN KEY ("docage_envoye_par") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD CONSTRAINT "validations_chantier_preuve_document_id_documents_id_fk" FOREIGN KEY ("preuve_document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;