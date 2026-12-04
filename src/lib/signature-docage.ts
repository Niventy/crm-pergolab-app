// Signature électronique du schéma de production via Docage — SERVEUR UNIQUEMENT.
// Utilisé par les actions de la fiche (`signature-actions.ts`) et par le webhook
// public (`/api/docage/webhook`). Les emails au client partent de Docage, depuis
// le compte email connecté dans Docage (boîte du conseiller), modèle Pergolab.
//
// Statuts : la validation reste « approuvee » pendant la signature ; les colonnes
// `docage_*` suivent le parcours ; « signee » quand Docage dit « Done » (PDF signé
// + preuve joints automatiquement).

import { and, desc, eq } from "drizzle-orm";
import type { SupabaseClient } from "@supabase/supabase-js";
import { db } from "@/db";
import { documents, echanges, leads, validationsChantier } from "@/db/schema";
import { validationCourante } from "@/lib/chantier-validation-server";
import { lireSchemaEnregistre } from "@/lib/schema-production";
import { BUCKET_DOCUMENTS, construirePdfSchema } from "@/lib/schema-a-signer";
import {
  annulerParcours,
  creerParcoursSignature,
  docageConfigure,
  DocageError,
  relancerParcours,
  statutParcours,
  telechargerDocument,
  telechargerPreuve,
  type StatutDocage,
} from "@/lib/docage";
import { notifier } from "@/lib/notifications";

export const CATEGORIE_SCHEMA_FABRICANT = "schema_fabricant";
const BALISE = "{{TransactionMember[Client]_Signature}}";

type Res = { ok: true; error: null; message?: string } | { ok: false; error: string };
const ko = (error: string): Res => ({ ok: false, error });

/** Parcours de test Docage (sans crédit ni valeur juridique) tant que DOCAGE_TEST=1. */
export function docageModeTest(): boolean {
  return process.env.DOCAGE_TEST === "1";
}

/** Dernier schéma du fabricant déposé sur la fiche. */
export async function dernierSchemaFabricant(leadId: string) {
  const [d] = await db
    .select({ id: documents.id, nom: documents.nom, chemin: documents.chemin, mime: documents.mime, createdAt: documents.createdAt })
    .from(documents)
    .where(and(eq(documents.leadId, leadId), eq(documents.categorie, CATEGORIE_SCHEMA_FABRICANT)))
    .orderBy(desc(documents.createdAt))
    .limit(1);
  return d ?? null;
}

/** Mobile au format +33… (06 / 07 français), sinon null → code par email. */
export function mobileFr(tel: string | null | undefined): string | null {
  if (!tel) return null;
  let d = tel.replace(/\D/g, "");
  if (d.startsWith("0033")) d = d.slice(4);
  else if (d.startsWith("33") && d.length === 11) d = d.slice(2);
  else if (d.startsWith("0") && d.length === 10) d = d.slice(1);
  return /^[67]\d{8}$/.test(d) ? `+33${d}` : null;
}

/** Objet + message de l'invitation Docage (mise en page = modèle du compte Docage). */
export function emailInvitation(prenom: string, canal: "SMS" | "email"): { objet: string; message: string } {
  return {
    objet: "Pergolab — votre schéma de production à valider et signer",
    message: [
      `Bonjour ${prenom},`,
      "",
      "Suite à la visite de métré, voici le schéma de production de votre pergola, établi par notre fabricant.",
      "Merci de bien le vérifier : dimensions, coloris, type de pose et équipements.",
      "",
      `Si tout est conforme, signez-le en ligne avec le bouton ci-dessous : un code de confirmation vous sera envoyé par ${canal}.`,
      "Votre signature lance la fabrication.",
      "",
      "Une question ou une modification ? Répondez simplement à cet email.",
      "",
      "L'équipe Pergolab",
    ].join("\n"),
  };
}

/** Docage exige prénom ET nom : « Jean Dupont » → Jean / Dupont ; un seul mot → les deux. */
export function prenomNom(complet: string): { prenom: string; nom: string } {
  const mots = complet.replace(/\(.*?\)/g, " ").trim().split(/\s+/).filter(Boolean);
  if (mots.length <= 1) return { prenom: mots[0] ?? complet.trim(), nom: mots[0] ?? complet.trim() };
  return { prenom: mots[0], nom: mots.slice(1).join(" ") };
}

async function telechargerStockage(sb: SupabaseClient, chemin: string): Promise<Uint8Array | null> {
  const { data, error } = await sb.storage.from(BUCKET_DOCUMENTS).download(chemin);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

async function deposer(
  sb: SupabaseClient,
  leadId: string,
  o: { bytes: Uint8Array; nom: string; categorie: string; partage?: string; userId: string | null },
) {
  const chemin = `${leadId}/${crypto.randomUUID()}-${o.categorie}.pdf`;
  const { error } = await sb.storage
    .from(BUCKET_DOCUMENTS)
    .upload(chemin, new Blob([o.bytes as BlobPart], { type: "application/pdf" }), {
      contentType: "application/pdf",
      upsert: false,
    });
  if (error) throw new Error(`Stockage : ${error.message}`);
  const [doc] = await db
    .insert(documents)
    .values({
      leadId,
      nom: o.nom,
      chemin,
      mime: "application/pdf",
      taille: o.bytes.byteLength,
      userId: o.userId,
      categorie: o.categorie,
      ...(o.partage ? { partage: o.partage } : {}),
    })
    .returning({ id: documents.id });
  return doc.id;
}

/**
 * « Envoyer en signature » : régénère le PDF (schéma du fabricant en page 1,
 * balise de signature), le range sur la fiche puis crée et lance le parcours Docage.
 */
export async function envoyerEnSignature(
  leadId: string,
  acteur: { id: string; nom: string | null },
  sb: SupabaseClient,
): Promise<Res> {
  if (!docageConfigure()) return ko("Docage n'est pas configuré (DOCAGE_API_EMAIL / DOCAGE_API_KEY).");
  const courante = await validationCourante(leadId);
  if (courante?.statut !== "approuvee") return ko("Le schéma doit d'abord être vérifié (« Vérifié : générer le PDF »).");
  if (courante.docageTransactionId && courante.docageStatut === "en_cours")
    return ko("Une signature est déjà en cours : relancez ou annulez-la.");
  const schema = lireSchemaEnregistre(courante.schema);
  if (!schema) return ko("Schéma illisible.");
  const [lead] = await db
    .select({ nom: leads.nom, email: leads.email, telephone: leads.telephone })
    .from(leads)
    .where(eq(leads.id, leadId))
    .limit(1);
  if (!lead) return ko("Fiche introuvable.");
  if (!lead.email) return ko("Ajoutez l'email du client sur la fiche : Docage en a besoin pour l'inviter.");

  const fabricant = await dernierSchemaFabricant(leadId);
  if (!fabricant) return ko("Déposez d'abord le schéma du fabricant : il est présenté au client en page 1.");
  const visuelBytes = await telechargerStockage(sb, fabricant.chemin);
  if (!visuelBytes) return ko("Schéma du fabricant illisible dans le stockage.");

  let bytes: Uint8Array;
  let reference: string;
  try {
    ({ bytes, reference } = await construirePdfSchema(leadId, courante, schema, acteur.nom, {
      visuel: { bytes: visuelBytes, mime: fabricant.mime ?? "image/jpeg" },
      baliseSignature: BALISE,
    }));
  } catch (e) {
    console.error("[signature-docage] pdf", e);
    return ko("Génération du PDF impossible (image du fabricant au format PNG ou JPG ?).");
  }
  const nomPdf = `Schéma de production à signer — réf. ${reference}.pdf`;
  const pdfId = await deposer(sb, leadId, { bytes, nom: nomPdf, categorie: "schema_a_signer", userId: acteur.id });

  const mobile = mobileFr(lead.telephone);
  let ids;
  try {
    ids = await creerParcoursSignature({
      nom: `Schéma de production — ${lead.nom} — réf. ${reference}`,
      pdf: bytes,
      nomFichier: `schema-production-${reference}.pdf`,
      signataire: { email: lead.email, ...prenomNom(lead.nom), mobile },
      modeCode: mobile ? "sms" : "email",
      page: "TXT",
      coordonnees: "0, 0, 170, 70",
      test: docageModeTest(),
      externalId: courante.id,
      joursAvantExpiration: 15,
      email: emailInvitation(prenomNom(lead.nom).prenom, mobile ? "SMS" : "email"),
    });
  } catch (e) {
    console.error("[signature-docage] création", e instanceof DocageError ? `${e.message} ${e.corps}` : e);
    return ko(`Docage a refusé l'envoi${e instanceof DocageError ? ` (${e.status})` : ""}. Réessayez ou joignez le PDF signé à la main.`);
  }

  await db
    .update(validationsChantier)
    .set({
      pdfDocumentId: pdfId,
      docageTransactionId: ids.transactionId,
      docageFileId: ids.fileId,
      docageStatut: "en_cours",
      docageEnvoyeAt: new Date(),
      docageEnvoyePar: acteur.id,
    })
    .where(eq(validationsChantier.id, courante.id));
  await db.insert(echanges).values({
    leadId,
    userId: acteur.id,
    type: "espace_client",
    contenu: `Schéma de production envoyé en signature électronique (Docage${docageModeTest() ? ", mode TEST" : ""}) à ${lead.email} — code de signature par ${mobile ? `SMS (${mobile})` : "email"} — réf. ${reference}`,
  });
  return { ok: true, error: null, message: `Envoyé à ${lead.email}` };
}

const LIBELLE: Partial<Record<StatutDocage, string>> = {
  refuse: "REFUSÉE par le client",
  expire: "EXPIRÉE (non signée dans le délai)",
  annule: "annulée",
  erreur: "en erreur côté Docage",
};

/**
 * Relit le statut Docage et applique le résultat. Appelé par le webhook (sans
 * session : `sb` = client service_role) et par « Vérifier le statut ».
 */
export async function synchroniserSignature(
  validationId: string,
  sb: SupabaseClient,
  acteurId: string | null = null,
): Promise<Res & { statut?: StatutDocage }> {
  const [v] = await db.select().from(validationsChantier).where(eq(validationsChantier.id, validationId)).limit(1);
  if (!v?.docageTransactionId) return ko("Aucune signature Docage pour ce schéma.");
  if (v.statut === "signee") return { ok: true, error: null, statut: "signe" };
  const { statut } = await statutParcours(v.docageTransactionId);
  if (statut === "en_cours" || statut === "brouillon" || statut === "inconnu") {
    if (v.docageStatut !== "en_cours") await db.update(validationsChantier).set({ docageStatut: "en_cours" }).where(eq(validationsChantier.id, v.id));
    return { ok: true, error: null, statut };
  }

  const [lead] = await db
    .select({ nom: leads.nom, assignedTo: leads.assignedTo, poseAssignedTo: leads.poseAssignedTo })
    .from(leads)
    .where(eq(leads.id, v.leadId))
    .limit(1);
  const reference = v.id.slice(0, 8).toUpperCase();

  if (statut === "signe") {
    if (!v.docageFileId) return ko("Identifiant du document Docage manquant.");
    const signe = await telechargerDocument(v.docageFileId);
    let preuve: Uint8Array | null = null;
    for (let i = 0; i < 3 && !preuve; i++) {
      try {
        preuve = await telechargerPreuve(v.docageTransactionId);
      } catch {
        await new Promise((r) => setTimeout(r, 2000)); // la preuve se génère quelques secondes après la fin
      }
    }
    const signeId = await deposer(sb, v.leadId, {
      bytes: signe,
      nom: `Schéma de production signé — réf. ${reference}.pdf`,
      categorie: "schema_signe",
      partage: "client",
      userId: acteurId,
    });
    const preuveId = preuve
      ? await deposer(sb, v.leadId, {
          bytes: preuve,
          nom: `Preuve de signature Docage — réf. ${reference}.pdf`,
          categorie: "preuve_signature",
          userId: acteurId,
        })
      : null;
    const maj = await db
      .update(validationsChantier)
      .set({
        statut: "signee",
        signeeAt: new Date(),
        signeePar: null,
        signeeDocumentId: signeId,
        preuveDocumentId: preuveId,
        docageStatut: "signe",
      })
      .where(and(eq(validationsChantier.id, v.id), eq(validationsChantier.statut, "approuvee")))
      .returning({ id: validationsChantier.id });
    if (!maj.length) return { ok: true, error: null, statut }; // déjà traité (webhook + bouton)
    await db.insert(echanges).values({
      leadId: v.leadId,
      userId: null,
      type: "espace_client",
      contenu: `Schéma de production SIGNÉ électroniquement par le client (Docage) — PDF signé${preuveId ? " et preuve" : ""} joints, réf. ${reference}`,
    });
    if (lead)
      await notifier({
        userIds: [lead.assignedTo, lead.poseAssignedTo],
        type: "validation_client",
        leadId: v.leadId,
        acteurId,
        message: `${lead.nom} : schéma de production signé — la commande fournisseur peut partir`,
      });
    return { ok: true, error: null, statut };
  }

  // Refusé / expiré / annulé / erreur : signalé une seule fois.
  if (v.docageStatut !== statut) {
    await db.update(validationsChantier).set({ docageStatut: statut }).where(eq(validationsChantier.id, v.id));
    await db.insert(echanges).values({
      leadId: v.leadId,
      userId: null,
      type: "espace_client",
      contenu: `Signature du schéma ${LIBELLE[statut] ?? statut} (Docage) — réf. ${reference}`,
    });
    if (lead && statut !== "annule")
      await notifier({
        userIds: [lead.assignedTo],
        type: "validation_client",
        leadId: v.leadId,
        acteurId,
        message: `${lead.nom} : signature du schéma ${LIBELLE[statut] ?? statut}`,
      });
  }
  return { ok: true, error: null, statut };
}

export async function relancerSignature(leadId: string): Promise<Res> {
  const v = await validationCourante(leadId);
  if (!v?.docageTransactionId || v.docageStatut !== "en_cours") return ko("Aucune signature en cours.");
  await relancerParcours(v.docageTransactionId);
  return { ok: true, error: null };
}

/** Annule le parcours Docage en cours (sans toucher au statut du schéma). */
export async function annulerSignature(leadId: string): Promise<Res> {
  const v = await validationCourante(leadId);
  if (!v?.docageTransactionId) return ko("Aucune signature Docage.");
  if (v.docageStatut === "en_cours") {
    try {
      await annulerParcours(v.docageTransactionId);
    } catch (e) {
      console.error("[signature-docage] annulation", e);
    }
  }
  await db
    .update(validationsChantier)
    .set({ docageTransactionId: null, docageFileId: null, docageStatut: null, docageEnvoyeAt: null, docageEnvoyePar: null })
    .where(eq(validationsChantier.id, v.id));
  return { ok: true, error: null };
}
