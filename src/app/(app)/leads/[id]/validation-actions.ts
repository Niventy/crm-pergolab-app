"use server";

import { and, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { documents, echanges, leads, profiles, validationsChantier } from "@/db/schema";
import { currentUserId, exigerUtilisateur } from "@/lib/current-user";
import { type Metre } from "@/lib/chantier-validation";
import { donneesConfigurateur, validationCourante } from "@/lib/chantier-validation-server";
import {
  ecartsConfig,
  lireConfig,
  lireDetails,
  lireSchemaEnregistre,
  resumeConfig,
  resumeDetails,
  type DetailsClient,
  type SchemaEnregistre,
} from "@/lib/schema-production";
import { construirePdfSchema, deposerSchemaDrive, envoyerSchemaAuClient } from "@/lib/schema-a-signer";
import { resolveSender } from "@/lib/email-sender";
import { createClient } from "@/lib/supabase/server";
import { annulerSignature } from "@/lib/signature-docage";
import { docageConfigure } from "@/lib/docage";
import { notifier } from "@/lib/notifications";

const BUCKET = "documents";

const entierMm = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 && n < 100_000 ? n : null;
};

// Enregistre le métré structuré (saisi par le métreur / l'ADV).
export async function enregistrerMetre(leadId: string, data: Metre) {
  await exigerUtilisateur();
  const userId = await currentUserId();
  if (!userId) return { ok: false as const, error: "Non connecté." };
  const [moi] = await db
    .select({ nom: profiles.nom, email: profiles.email })
    .from(profiles)
    .where(eq(profiles.id, userId))
    .limit(1);
  const metre: Metre = {
    largeurMm: entierMm(data.largeurMm),
    avanceeMm: entierMm(data.avanceeMm),
    hauteurMm: entierMm(data.hauteurMm),
    pose: data.pose === "adossee" || data.pose === "autoportee" ? data.pose : null,
    remarques: data.remarques?.trim() || null,
    saisiAt: new Date().toISOString(),
    saisiPar: moi?.nom ?? moi?.email ?? null,
  };
  if (!metre.largeurMm || !metre.avanceeMm || !metre.pose)
    return { ok: false as const, error: "Largeur, avancée et pose sont obligatoires." };

  await db
    .update(leads)
    .set({ metre, updatedAt: new Date(), updatedBy: userId })
    .where(eq(leads.id, leadId));
  await db.insert(echanges).values({
    leadId,
    userId,
    type: "metre",
    contenu: `Métré : ${metre.largeurMm} × ${metre.avanceeMm} mm${metre.hauteurMm ? ` × H ${metre.hauteurMm}` : ""}, ${metre.pose === "adossee" ? "adossée" : "autoportée"}`,
  });
  revalidatePath(`/leads/${leadId}`);
  return { ok: true as const, error: null };
}

// Rouvre le configurateur du client (ex. écart à corriger, nouveau métré) : le
// schéma validé est archivé (« annulee ») ; le client retrouve sa dernière
// configuration, à revoir puis revalider.
export async function rouvrirConfiguration(leadId: string) {
  await exigerUtilisateur();
  const userId = await currentUserId();
  if (!userId) return { ok: false as const, error: "Non connecté." };
  await annulerSignature(leadId).catch(() => null); // parcours Docage en cours éventuel
  const rouvertes = await db
    .update(validationsChantier)
    .set({ statut: "annulee" })
    .where(and(eq(validationsChantier.leadId, leadId), ne(validationsChantier.statut, "annulee")))
    .returning({ id: validationsChantier.id });
  // Nouvelle demande explicite : le configurateur rouvre même si le métré n'est pas daté.
  await db.insert(validationsChantier).values({ leadId, statut: "demandee", points: [], demandeePar: userId });
  if (rouvertes.length)
    await db.insert(echanges).values({
      leadId,
      userId,
      type: "espace_client",
      contenu: "Configuration du client rouverte : schéma de production à revalider",
    });
  revalidatePath(`/leads/${leadId}`);
  return { ok: true as const, error: null };
}

// Ouvre la validation du schéma AVANT que le métré soit enregistré (cas
// particulier : métré fait mais pas saisi, client pressé…). Par défaut, le
// configurateur s'ouvre seul dès que le métré est réalisé.
export async function demanderValidation(leadId: string) {
  await exigerUtilisateur();
  const userId = await currentUserId();
  if (!userId) return { ok: false as const, error: "Non connecté." };
  const [existante] = await db
    .select({ id: validationsChantier.id })
    .from(validationsChantier)
    .where(and(eq(validationsChantier.leadId, leadId), ne(validationsChantier.statut, "annulee")))
    .limit(1);
  if (existante) return { ok: false as const, error: "Une validation est déjà en cours pour ce client." };
  await db.insert(validationsChantier).values({ leadId, statut: "demandee", points: [], demandeePar: userId });
  await db.insert(echanges).values({
    leadId,
    userId,
    type: "espace_client",
    contenu: "Validation du schéma de production ouverte au client (avant métré)",
  });
  revalidatePath(`/leads/${leadId}`);
  return { ok: true as const, error: null };
}

// ---------------------------------------------------------------------------
// 2ᵉ signature : vérification par l'ADV → PDF → signature électronique (Google
// Workspace, envoyée à la main par l'ADV) → PDF signé rejoint à la fiche.
// ---------------------------------------------------------------------------

async function moi() {
  const userId = await currentUserId();
  if (!userId) return null;
  const [p] = await db
    .select({ nom: profiles.nom, email: profiles.email })
    .from(profiles)
    .where(eq(profiles.id, userId))
    .limit(1);
  return { id: userId, nom: p?.nom ?? p?.email ?? "Un membre de l'équipe", email: p?.email ?? null };
}

const detailsVides = (): DetailsClient => ({
  coteMaison: null,
  ouvertureLames: null,
  sol: null,
  solPrecision: null,
  hauteurDispoMm: null,
  photos: [],
});

// Correction du schéma par l'ADV AVANT approbation (cote, fermeture…) : le
// client signera la version corrigée, en connaissance de cause.
export async function corrigerSchema(leadId: string, configBrute: unknown, detailsBruts: unknown) {
  await exigerUtilisateur();
  const u = await moi();
  if (!u) return { ok: false as const, error: "Non connecté." };
  const courante = await validationCourante(leadId);
  if (courante?.statut !== "validee")
    return { ok: false as const, error: "Seul un schéma « à vérifier » peut être corrigé." };
  const ancien = lireSchemaEnregistre(courante.schema);
  const donnees = await donneesConfigurateur(leadId);
  if (!ancien || !donnees) return { ok: false as const, error: "Schéma introuvable." };

  const c = lireConfig(configBrute, donnees.options);
  if (!c.ok) return { ok: false as const, error: c.error };
  const d = lireDetails(detailsBruts, c.config);
  if (!d.ok) return { ok: false as const, error: d.error };
  // Les photos restent celles envoyées par le client.
  const details: DetailsClient = {
    ...d.details,
    photos: (courante.details as DetailsClient | null)?.photos ?? [],
  };

  const schema: SchemaEnregistre = {
    config: c.config,
    reference: ancien.reference,
    ecarts: ecartsConfig(c.config, ancien.reference, donnees.options),
    resume: resumeConfig(c.config, donnees.options),
  };
  const avant = new Set([
    ...ancien.resume,
    ...resumeDetails((courante.details as DetailsClient | null) ?? detailsVides()),
  ]);
  const changes = [...schema.resume, ...resumeDetails(details)].filter((l) => !avant.has(l));
  await db
    .update(validationsChantier)
    .set({ schema, details, corrigeAt: new Date(), corrigePar: u.id })
    .where(and(eq(validationsChantier.id, courante.id), eq(validationsChantier.statut, "validee")));
  await db.insert(echanges).values({
    leadId,
    userId: u.id,
    type: "espace_client",
    contenu: [
      `Schéma de production corrigé par ${u.nom} avant signature`,
      ...(changes.length ? changes.map((l) => `→ ${l}`) : ["(aucun changement visible)"]),
    ].join("\n"),
  });
  revalidatePath(`/leads/${leadId}`);
  return { ok: true as const, error: null };
}

// Approuve le schéma vérifié : génère le PDF à signer (document interne de la
// fiche), statut « approuvee ». L'ADV l'envoie ensuite en signature électronique.
export async function approuverSchema(leadId: string) {
  await exigerUtilisateur();
  const u = await moi();
  if (!u) return { ok: false as const, error: "Non connecté." };
  const courante = await validationCourante(leadId);
  if (courante?.statut !== "validee")
    return { ok: false as const, error: "Seul un schéma envoyé par le client (« à vérifier ») peut être approuvé." };
  const schema = lireSchemaEnregistre(courante.schema);
  if (!schema) return { ok: false as const, error: "Schéma illisible." };
  const maintenant = new Date();
  let bytes: Uint8Array;
  let reference: string;
  try {
    ({ bytes, reference } = await construirePdfSchema(leadId, courante, schema, u.nom));
  } catch (e) {
    console.error("[schema-pdf]", e);
    return { ok: false as const, error: "Génération du PDF impossible." };
  }

  const chemin = `${leadId}/${crypto.randomUUID()}-schema-a-signer-${reference}.pdf`;
  const sb = await createClient();
  const { error } = await sb.storage
    .from(BUCKET)
    .upload(chemin, new Blob([bytes as BlobPart], { type: "application/pdf" }), {
      contentType: "application/pdf",
      upsert: false,
    });
  if (error) return { ok: false as const, error: `PDF non enregistré : ${error.message}` };
  const [doc] = await db
    .insert(documents)
    .values({
      leadId,
      nom: `Schéma de production à signer — réf. ${reference}.pdf`,
      chemin,
      mime: "application/pdf",
      taille: bytes.byteLength,
      userId: u.id,
      categorie: "schema_a_signer",
    })
    .returning({ id: documents.id });

  const maj = await db
    .update(validationsChantier)
    .set({ statut: "approuvee", approuveeAt: maintenant, approuveePar: u.id, pdfDocumentId: doc.id })
    .where(and(eq(validationsChantier.id, courante.id), eq(validationsChantier.statut, "validee")))
    .returning({ id: validationsChantier.id });
  if (!maj.length) return { ok: false as const, error: "Le schéma a changé entre-temps : rechargez la page." };
  await db.insert(echanges).values({
    leadId,
    userId: u.id,
    type: "espace_client",
    contenu: `Schéma de production vérifié et approuvé par ${u.nom} — PDF à signer généré (réf. ${reference})`,
  });
  // Avec Docage, l'envoi au client se fait par « Envoyer en signature » (après le
  // dépôt du schéma du fabricant) : ni Drive ni email « presque validé ».
  if (docageConfigure()) {
    revalidatePath(`/leads/${leadId}`);
    return { ok: true as const, error: null, documentId: doc.id, fichierDrive: null };
  }
  // Dépôt dans le Drive « Schémas signés » avec la boîte Google de l'ADV (si connectée avec Drive).
  const compte = u.email ? await resolveSender(u.email) : null;
  const [l] = await db.select({ nom: leads.nom, email: leads.email }).from(leads).where(eq(leads.id, leadId)).limit(1);
  const depot = compte
    ? await deposerSchemaDrive(
        compte.refreshToken,
        bytes,
        `${l?.nom ?? "Client"} — Schéma de production à signer — réf. ${reference}.pdf`,
        l?.email,
      )
    : null;
  const fichierDrive = depot?.lien ?? null;
  if (depot)
    await db.insert(echanges).values({
      leadId,
      userId: u.id,
      type: "espace_client",
      contenu: `Schéma à signer déposé dans le Drive « Schémas signés »${depot.partageAvec ? ` et partagé avec le client (${depot.partageAvec})` : ""}
${depot.lien}`,
    });
  // Email « Votre projet est presque validé » au client, depuis la boîte de l'ADV.
  if (compte && l)
    await envoyerSchemaAuClient({
      leadId,
      compte,
      emailClient: l.email,
      nomClient: l.nom,
      conseiller: u.nom ?? null,
      lienDrive: depot?.partageAvec ? depot.lien : null,
      pdf: { base64: Buffer.from(bytes).toString("base64"), nom: `Schéma de production à signer — réf. ${reference}.pdf` },
      userId: u.id,
    });
  revalidatePath(`/leads/${leadId}`);
  return { ok: true as const, error: null, documentId: doc.id, fichierDrive };
}

// Retour à la vérification (erreur dans le PDF, client injoignable…) : le PDF
// non signé reste dans les documents ; un nouveau sera généré à la prochaine approbation.
export async function revenirVerification(leadId: string) {
  await exigerUtilisateur();
  const u = await moi();
  if (!u) return { ok: false as const, error: "Non connecté." };
  const courante = await validationCourante(leadId);
  if (courante?.statut !== "approuvee") return { ok: false as const, error: "Aucune signature en cours." };
  if (courante.docageTransactionId) await annulerSignature(leadId);
  // Envoyé directement (le client n'avait rien validé) : retour à « demandee ».
  await db
    .update(validationsChantier)
    .set({ statut: courante.reponduAt ? "validee" : "demandee", approuveeAt: null, approuveePar: null, pdfDocumentId: null })
    .where(and(eq(validationsChantier.id, courante.id), eq(validationsChantier.statut, "approuvee")));
  await db.insert(echanges).values({
    leadId,
    userId: u.id,
    type: "espace_client",
    contenu: `Signature du schéma annulée par ${u.nom} : retour à la vérification`,
  });
  revalidatePath(`/leads/${leadId}`);
  return { ok: true as const, error: null };
}

// Joint le PDF SIGNÉ électroniquement (téléchargé depuis Google Drive) : statut
// « signee », document partagé dans l'espace client, notification à l'équipe.
export async function joindreSchemaSigne(leadId: string, formData: FormData) {
  await exigerUtilisateur();
  const u = await moi();
  if (!u) return { ok: false as const, error: "Non connecté." };
  const courante = await validationCourante(leadId);
  if (courante?.statut !== "approuvee")
    return { ok: false as const, error: "Approuvez d'abord le schéma (PDF à signer)." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false as const, error: "Fichier vide." };
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf"))
    return { ok: false as const, error: "Joignez le PDF signé (format .pdf)." };
  if (file.size > 25 * 1024 * 1024) return { ok: false as const, error: "Fichier trop volumineux (max 25 Mo)." };

  const reference = courante.id.slice(0, 8).toUpperCase();
  const chemin = `${leadId}/${crypto.randomUUID()}-schema-signe-${reference}.pdf`;
  const sb = await createClient();
  const { error } = await sb.storage
    .from(BUCKET)
    .upload(chemin, file, { contentType: "application/pdf", upsert: false });
  if (error) return { ok: false as const, error: error.message };
  const [doc] = await db
    .insert(documents)
    .values({
      leadId,
      nom: `Schéma de production signé — réf. ${reference}.pdf`,
      chemin,
      mime: "application/pdf",
      taille: file.size,
      userId: u.id,
      categorie: "schema_signe",
      partage: "client",
    })
    .returning({ id: documents.id });
  const maj = await db
    .update(validationsChantier)
    .set({ statut: "signee", signeeAt: new Date(), signeePar: u.id, signeeDocumentId: doc.id })
    .where(and(eq(validationsChantier.id, courante.id), eq(validationsChantier.statut, "approuvee")))
    .returning({ id: validationsChantier.id });
  if (!maj.length) return { ok: false as const, error: "Le schéma a changé entre-temps : rechargez la page." };
  await db.insert(echanges).values({
    leadId,
    userId: u.id,
    type: "espace_client",
    contenu: `Schéma de production SIGNÉ par le client (PDF signé joint par ${u.nom}, réf. ${reference})`,
  });
  const [lead] = await db
    .select({ nom: leads.nom, assignedTo: leads.assignedTo, poseAssignedTo: leads.poseAssignedTo })
    .from(leads)
    .where(eq(leads.id, leadId))
    .limit(1);
  if (lead)
    await notifier({
      userIds: [lead.assignedTo, lead.poseAssignedTo],
      type: "validation_client",
      leadId,
      acteurId: u.id,
      message: `${lead.nom} : schéma de production signé — la commande fournisseur peut partir`,
    });
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/clients", "layout");
  return { ok: true as const, error: null };
}

// L'équipe PRÉPARE le plan technique (après la visite de métré, avant le client) :
// enregistré sur la demande en cours (créée au besoin, ce qui l'ouvre au client).
// Le client le retrouve pré-rempli, avec le devis signé et le relevé en référence.
export async function preparerSchema(leadId: string, configBrute: unknown, detailsBruts: unknown) {
  await exigerUtilisateur();
  const u = await moi();
  if (!u) return { ok: false as const, error: "Non connecté." };
  const courante = await validationCourante(leadId);
  if (courante && courante.statut !== "demandee")
    return { ok: false as const, error: "Le client a déjà envoyé son schéma : utilisez « Corriger »." };
  const donnees = await donneesConfigurateur(leadId);
  if (!donnees) return { ok: false as const, error: "Fiche introuvable." };
  const c = lireConfig(configBrute, donnees.options);
  if (!c.ok) return { ok: false as const, error: c.error };
  const d = lireDetails(detailsBruts, c.config);
  if (!d.ok) return { ok: false as const, error: d.error };
  const details: DetailsClient = { ...d.details, photos: [] };
  const schema: SchemaEnregistre = {
    config: c.config,
    reference: donnees.reference,
    ecarts: ecartsConfig(c.config, donnees.reference, donnees.options),
    resume: resumeConfig(c.config, donnees.options),
  };
  const maintenant = new Date();
  if (courante) {
    await db
      .update(validationsChantier)
      .set({ schema, details, prepareAt: maintenant, preparePar: u.id })
      .where(and(eq(validationsChantier.id, courante.id), eq(validationsChantier.statut, "demandee")));
  } else {
    await db.insert(validationsChantier).values({
      leadId,
      statut: "demandee",
      points: [],
      demandeePar: u.id,
      schema,
      details,
      prepareAt: maintenant,
      preparePar: u.id,
    });
  }
  await db.insert(echanges).values({
    leadId,
    userId: u.id,
    type: "espace_client",
    contenu: [
      `Plan technique préparé par ${u.nom} — le client le retrouve pré-rempli dans son espace`,
      ...schema.resume.map((l) => `· ${l}`),
      ...resumeDetails(details).map((l) => `· ${l}`),
    ].join("\n"),
  });
  revalidatePath(`/leads/${leadId}`);
  return { ok: true as const, error: null };
}
