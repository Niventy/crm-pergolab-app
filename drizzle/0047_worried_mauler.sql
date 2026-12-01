ALTER TABLE "validations_chantier" ADD COLUMN "corrige_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD COLUMN "corrige_par" uuid;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD COLUMN "approuvee_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD COLUMN "approuvee_par" uuid;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD COLUMN "pdf_document_id" uuid;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD COLUMN "signee_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD COLUMN "signee_par" uuid;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD COLUMN "signee_document_id" uuid;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD CONSTRAINT "validations_chantier_corrige_par_profiles_id_fk" FOREIGN KEY ("corrige_par") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD CONSTRAINT "validations_chantier_approuvee_par_profiles_id_fk" FOREIGN KEY ("approuvee_par") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD CONSTRAINT "validations_chantier_pdf_document_id_documents_id_fk" FOREIGN KEY ("pdf_document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD CONSTRAINT "validations_chantier_signee_par_profiles_id_fk" FOREIGN KEY ("signee_par") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "validations_chantier" ADD CONSTRAINT "validations_chantier_signee_document_id_documents_id_fk" FOREIGN KEY ("signee_document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;