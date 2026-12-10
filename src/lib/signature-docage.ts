// Signature électronique du schéma de production via Docage — SERVEUR UNIQUEMENT.
// Utilisé par les actions de la fiche (`signature-actions.ts`), le webhook public
// (`/api/docage/webhook`) et le retour de signature de l'espace client.
//
// Deux modes :
// • INTÉGRÉ (défaut dès qu'une boîte Gmail d'envoi est connectée) : Docage
//   n'envoie AUCUN email ; le CRM envoie l'email Pergolab « Votre schéma est prêt
//   à signer » vers l'espace client, où la page de signature Docage est affichée
//   dans un iframe (`docage_member_id`). Docage renvoie ensuite vers
//   `/espace/signature-retour` qui relit le statut. Seul le code de confirmation
//   (SMS / email) vient encore de Docage.
// • INVITATION DOCAGE (repli sans Gmail) : email d'invitation Docage personnalisé.
//
// Statuts : la validation reste « approuvee » pendant la signature ; les colonnes
// `docage_*` suivent le parcours ; « signee » quand Docage dit « Done » (PDF signé
// + preuve joints automatiquement).

import { and, desc, eq, inArray } from "drizzle-orm";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { db } from "@/db";
import { comptesGoogle, documents, echanges, leads, profiles, validationsChantier } from "@/db/schema";
import { donneesConfigurateur, validationCourante } from "@/lib/chantier-validation-server";
import { SENS_LAMES, ecartsConfig, lireSchemaEnregistre, resumeConfig, type DetailsClient, type SensLames } from "@/lib/schema-production";
import { modeleDe } from "@/app/(app)/leads/[id]/devis/[devisId]/sur-mesure";
import { BUCKET_DOCUMENTS, construirePdfSchema, envoyerAvecPdf } from "@/lib/schema-a-signer";
import {
  annulerParcours,
  creerParcoursSignature,
  docageConfigure,
  DocageError,
  membreSignataire,
  relancerParcours,
  statutParcours,
  telechargerDocument,
  telechargerPreuve,
  type StatutDocage,
} from "@/lib/docage";
import { notifier } from "@/lib/notifications";
import { resolveSender } from "@/lib/email-sender";
import { escapeHtml, envoyerGmail } from "@/lib/gmail";
import { formatHorodatage } from "@/lib/format";
import { assurerLienAcces } from "@/lib/espace-client-email";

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
  acteur: { id: string; nom: string | null; email: string | null },
  sb: SupabaseClient,
  opts: { origin: string | null; documentsIds?: string[]; sensLames?: string | null } = { origin: null },
): Promise<Res> {
  if (!docageConfigure()) return ko("Docage n'est pas configuré (DOCAGE_API_EMAIL / DOCAGE_API_KEY).");
  // Le schéma du FABRICANT peut partir en signature directement (le client
  // valide tout en signant), sans attendre qu'il ait validé son plan dans
  // l'espace : validation « demandee » (ou aucune, créée ici) acceptée.
  let courante = await validationCourante(leadId);
  if (courante && !["demandee", "validee", "approuvee"].includes(courante.statut))
    return ko("Le schéma est déjà signé.");
  if (courante?.statut === "validee")
    return ko("Le client a envoyé son plan : vérifiez-le d'abord (« Vérifié : générer le PDF »).");
  if (courante?.docageTransactionId && courante.docageStatut === "en_cours")
    return ko("Une signature est déjà en cours : relancez ou annulez-la.");
  if (!courante) {
    [courante] = await db
      .insert(validationsChantier)
      .values({ leadId, statut: "demandee", points: [], demandeePar: acteur.id })
      .returning();
  }
  const direct = courante.statut === "demandee";
  // Récapitulatif du PDF : plan préparé / envoyé, sinon devis signé + métré.
  let schema = lireSchemaEnregistre(courante.schema);
  if (!schema && direct) {
    const donnees = await donneesConfigurateur(leadId);
    if (donnees)
      schema = {
        config: donnees.initiale,
        reference: donnees.reference,
        ecarts: ecartsConfig(donnees.initiale, donnees.reference, donnees.options),
        resume: resumeConfig(donnees.initiale, donnees.options),
      };
  }
  if (!schema) return ko("Schéma illisible.");
  // Sens des lames (perpendiculaire / parallèle à la façade) : exigé sur le
  // document signé ; choisi dans la fenêtre d'envoi, sinon celui des précisions.
  if (modeleDe(schema.config.modele).lames) {
    const anciens = (courante.details as DetailsClient | null) ?? null;
    const choisi = SENS_LAMES.find((s) => s.id === opts.sensLames)?.id ?? anciens?.sensLames ?? null;
    if (!choisi) return ko("Indiquez le sens des lames (perpendiculaire ou parallèle à la façade).");
    if (choisi !== anciens?.sensLames) {
      const details: DetailsClient = {
        ...(anciens ?? { coteMaison: null, ouvertureLames: null, sol: null, solPrecision: null, hauteurDispoMm: null, photos: [] }),
        sensLames: choisi as SensLames,
      };
      [courante] = await db
        .update(validationsChantier)
        .set({ details })
        .where(eq(validationsChantier.id, courante.id))
        .returning();
    }
  }
  const [lead] = await db
    .select({ nom: leads.nom, email: leads.email, telephone: leads.telephone, assignedTo: leads.assignedTo })
    .from(leads)
    .where(eq(leads.id, leadId))
    .limit(1);
  if (!lead) return ko("Fiche introuvable.");
  if (!lead.email?.includes("@")) return ko("Ajoutez l'email du client sur la fiche.");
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
  const expediteur = opts.origin ? await expediteurPour(acteur.email) : null;
  const integre = !!(expediteur && opts.origin);
  const acces = integre ? await assurerLienAcces(leadId, acteur.id) : null;

  let ids;
  let memberId: string | null = null;
  // Code par SMS si mobile ; Docage le refuse hors production → on refait par email.
  let codePar: "sms" | "email" = mobile ? "sms" : "email";
  const creer = (par: "sms" | "email") =>
    creerParcoursSignature({
      nom: `Schéma de production — ${lead.nom} — réf. ${reference}`,
      pdf: bytes,
      nomFichier: `schema-production-${reference}.pdf`,
      signataire: { email: lead.email!, ...prenomNom(lead.nom), mobile: par === "sms" ? mobile : null },
      modeCode: par,
      page: "TXT",
      coordonnees: "0, 0, 170, 70",
      test: docageModeTest(),
      externalId: courante.id,
      joursAvantExpiration: 15,
      ...(integre
        ? {
            // Docage remplace {{TransactionMember_Status}} par Signed / Refused.
            integre: { retourUrl: `${opts.origin}/espace/signature-retour?v=${courante.id}&statut={{TransactionMember_Status}}` },
          }
        : { email: emailInvitation(prenomNom(lead.nom).prenom, par === "sms" ? "SMS" : "email") }),
    });
  try {
    try {
      ids = await creer(codePar);
    } catch (e) {
      if (codePar === "sms" && e instanceof DocageError && /SMS/i.test(e.corps ?? "")) {
        const brouillon = /\(([0-9a-f-]{36})\)/i.exec(e.corps ?? "")?.[1];
        if (brouillon) await annulerParcours(brouillon).catch(() => undefined);
        codePar = "email";
        ids = await creer(codePar);
      } else throw e;
    }
    // Docage remplace l'identifiant du signataire : on relit le vrai (requis pour l'iframe).
    if (integre) memberId = await membreSignataire(ids.transactionId);
  } catch (e) {
    console.error("[signature-docage] création", e instanceof DocageError ? `${e.message} ${e.corps}` : e);
    // Docage garde un BROUILLON du parcours refusé : on l'annule pour ne rien laisser traîner.
    const brouillon = e instanceof DocageError ? /\(([0-9a-f-]{36})\)/i.exec(e.corps ?? "")?.[1] : undefined;
    if (brouillon) await annulerParcours(brouillon).catch(() => undefined);
    const detail = e instanceof DocageError ? messageDocage(e.corps) : null;
    return ko(`Docage a refusé l'envoi${detail ? ` : ${detail}` : e instanceof DocageError ? ` (${e.status})` : ""}.`);
  }
  if (integre && !memberId) {
    // Sans signataire, la page de signature ne peut pas s'afficher : on annule proprement.
    await annulerParcours(ids.transactionId).catch(() => undefined);
    return ko("Docage n'a pas renvoyé le signataire : réessayez dans un instant.");
  }

  await db
    .update(validationsChantier)
    .set({
      // Envoi direct : le schéma passe « en signature » sans validation préalable du client.
      ...(direct ? { statut: "approuvee", approuveeAt: new Date(), approuveePar: acteur.id, schema } : {}),
      pdfDocumentId: pdfId,
      docageTransactionId: ids.transactionId,
      docageFileId: ids.fileId,
      docageMemberId: memberId,
      docageCodePar: codePar,
      docageStatut: "en_cours",
      docageEnvoyeAt: new Date(),
      docageEnvoyePar: acteur.id,
    })
    .where(eq(validationsChantier.id, courante.id));

  // Documents joints à l'envoi : partagés dans l'espace client.
  const joints = await partagerDocuments(leadId, opts.documentsIds ?? []);

  await db.insert(echanges).values({
    leadId,
    userId: acteur.id,
    type: "espace_client",
    contenu: `Schéma de production envoyé en signature électronique (Docage${docageModeTest() ? ", mode TEST" : ""}${
      integre ? ", signature dans l'espace client" : ""
    }) à ${lead.email} — code de signature par ${codePar === "sms" ? `SMS (${mobile})` : "email"} — réf. ${reference}${
      joints.length ? ` — documents joints : ${joints.join(", ")}` : ""
    }`,
  });

  if (!integre) return { ok: true, error: null, message: `Invitation Docage envoyée à ${lead.email}` };
  const mail = await emailSignatureClient(leadId, { origin: opts.origin!, jeton: acces!.jeton, acteur, expediteur: expediteur! });
  if (!mail.ok)
    return {
      ok: true,
      error: null,
      message: `Signature prête, mais l'email n'est pas parti (${mail.error}) : utilisez « Renvoyer l'email ».`,
    };
  return { ok: true, error: null, message: `Email envoyé à ${lead.email} : le client signe depuis son espace` };
}

/** Message lisible d'une erreur Docage : la raison après « : », sans l'identifiant du brouillon. */
function messageDocage(corps: string | undefined): string | null {
  if (!corps) return null;
  const t = corps
    .replace(/^"|"$/g, "")
    .replace(/\\n/g, " ")
    .replace(/\s*\([0-9a-f-]{36}\)/gi, "")
    .trim();
  const raison = t.split(" : ").slice(1).join(" : ").trim() || t;
  return raison.slice(0, 220) || null;
}

/**
 * Boîte Gmail d'envoi = celle de la personne qui envoie (jamais au nom d'un
 * collègue, comme les autres emails du CRM). Aucune → invitation Docage.
 */
async function expediteurPour(acteurEmail: string | null) {
  return acteurEmail ? resolveSender(acteurEmail) : null;
}

/** Catégories techniques jamais proposées comme « documents joints » au client. */
export const CATEGORIES_NON_PARTAGEABLES = [
  CATEGORIE_SCHEMA_FABRICANT,
  "schema_a_signer",
  "schema_signe",
  "preuve_signature",
];

async function partagerDocuments(leadId: string, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const docs = await db
    .select({ id: documents.id, nom: documents.nom, categorie: documents.categorie })
    .from(documents)
    .where(and(eq(documents.leadId, leadId), inArray(documents.id, ids)));
  const ok = docs.filter((d) => !CATEGORIES_NON_PARTAGEABLES.includes(d.categorie ?? ""));
  if (ok.length)
    await db
      .update(documents)
      .set({ partage: "client" })
      .where(inArray(documents.id, ok.map((d) => d.id)));
  return ok.map((d) => d.nom);
}

function htmlEmailSignature(o: {
  prenom: string;
  url: string;
  canal: string;
  documents: string[];
  conseiller: string | null;
  test: boolean;
}) {
  const u = escapeHtml(o.url);
  const docs = o.documents.length
    ? `<p style="font-size:15px;line-height:1.5;margin:18px 0 6px">Vous trouverez aussi dans votre espace :</p>
  <ul style="font-size:14px;line-height:1.6;margin:0 0 8px;padding-left:20px">${o.documents.map((d) => `<li>${escapeHtml(d)}</li>`).join("")}</ul>`
    : "";
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#1f2937">
  ${o.test ? `<p style="background:#fef3c7;color:#92400e;padding:8px 12px;border-radius:6px;font-size:13px"><b>TEST</b> — signature sans valeur juridique.</p>` : ""}
  <p style="font-size:16px">Bonjour ${escapeHtml(o.prenom)},</p>
  <p style="font-size:15px;line-height:1.5">Suite à la visite de métré, le <b>schéma de production</b> de votre pergola, établi par notre fabricant, est prêt.</p>
  <p style="font-size:15px;line-height:1.5">Merci de le vérifier attentivement (dimensions, coloris, type de pose, équipements) puis de le <b>signer en ligne</b> depuis votre espace client Pergolab. Un code de confirmation vous sera envoyé par ${escapeHtml(o.canal)}. Votre signature lance la fabrication.</p>
  <p style="text-align:center;margin:28px 0">
    <a href="${u}" style="background:#1e3a2f;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 26px;border-radius:8px;display:inline-block;font-size:15px">Vérifier et signer mon schéma</a>
  </p>
  ${docs}
  <p style="font-size:15px;line-height:1.5">Une question ou une modification avant de signer ? Répondez simplement à cet email.</p>
  <p style="font-size:13px;color:#6b7280;line-height:1.5">Ce lien est personnel, merci de ne pas le transférer. Si le bouton ne fonctionne pas, copiez cette adresse dans votre navigateur :<br><a href="${u}" style="color:#1e3a2f;word-break:break-all">${u}</a></p>
  <p style="font-size:15px">À très vite,<br>${o.conseiller ? `${escapeHtml(o.conseiller)} — ` : ""}L'équipe Pergolab</p>
</div>`;
}

/** Email Pergolab « Votre schéma est prêt à signer » → espace client (#signature). */
async function emailSignatureClient(
  leadId: string,
  o: {
    origin: string;
    jeton: string;
    acteur: { id: string; nom: string | null; email: string | null };
    expediteur: NonNullable<Awaited<ReturnType<typeof resolveSender>>>;
    relance?: boolean;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const [lead] = await db
    .select({ nom: leads.nom, email: leads.email, telephone: leads.telephone })
    .from(leads)
    .where(eq(leads.id, leadId))
    .limit(1);
  if (!lead?.email) return { ok: false, error: "pas d'email client" };
  const partages = await db
    .select({ nom: documents.nom, categorie: documents.categorie })
    .from(documents)
    .where(and(eq(documents.leadId, leadId), eq(documents.partage, "client")));
  const docs = partages.filter((d) => !CATEGORIES_NON_PARTAGEABLES.includes(d.categorie ?? "") && d.categorie !== "visite_technique");
  const v = await validationCourante(leadId);
  const parSms = (v?.docageCodePar ?? (mobileFr(lead.telephone) ? "sms" : "email")) === "sms";
  const conseiller = o.acteur.nom && !/^adv\b/i.test(o.acteur.nom) ? o.acteur.nom : null;
  const r = await envoyerGmail({
    account: o.expediteur,
    to: lead.email,
    subject: `${o.relance ? "Rappel — " : ""}Votre schéma de production Pergolab est prêt à signer`,
    html: htmlEmailSignature({
      prenom: prenomNom(lead.nom).prenom,
      url: `${o.origin}/espace/${o.jeton}#signature`,
      canal: parSms ? "SMS" : "email",
      documents: docs.map((d) => d.nom),
      conseiller,
      test: docageModeTest(),
    }),
    replyTo: o.acteur.email ?? undefined,
  });
  if (!r.ok) return r;
  await db.insert(echanges).values({
    leadId,
    userId: o.acteur.id,
    type: "email",
    contenu: `${o.relance ? "Relance : email" : "Email"} « Votre schéma de production est prêt à signer » envoyé à ${lead.email} (lien vers l'espace client)`,
  });
  return { ok: true };
}

/** Renvoie l'email Pergolab de signature (mode intégré). */
export async function renvoyerEmailSignature(
  leadId: string,
  acteur: { id: string; nom: string | null; email: string | null },
  origin: string,
): Promise<Res> {
  const v = await validationCourante(leadId);
  if (!v?.docageMemberId || v.docageStatut !== "en_cours") return ko("Aucune signature en cours dans l'espace client.");
  const expediteur = await expediteurPour(acteur.email);
  if (!expediteur) return ko("Votre boîte Gmail n'est pas connectée (Réglages → Boîtes Google).");
  const acces = await assurerLienAcces(leadId, acteur.id);
  const r = await emailSignatureClient(leadId, { origin, jeton: acces.jeton, acteur, expediteur, relance: true });
  return r.ok ? { ok: true, error: null, message: "Email renvoyé au client" } : ko(r.error);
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
    // Email à toute l'équipe (PDF signé joint), après la réponse : jamais bloquant.
    const envoi = () =>
      emailEquipeSchemaSigne({ leadId: v.leadId, nom: lead?.nom ?? "Client", reference, signe, expediteurId: v.docageEnvoyePar }).catch((e) =>
        console.error("[signature-docage] email équipe", e),
      );
    try {
      after(envoi);
    } catch {
      void envoi(); // hors requête (script) : envoi direct
    }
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

/** URL publique du CRM (liens dans les emails internes). */
function urlCrm(): string {
  const u = process.env.NEXT_PUBLIC_APP_URL?.trim() || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
  return u.replace(/\/$/, "");
}

/**
 * « Schéma signé » : email à TOUTE l'équipe active, sur la boîte Google connectée
 * de chacun (le login CRM peut être une adresse disparue, ex. adv@ → Myriam),
 * sinon son email de connexion. Envoyé depuis la boîte de l'ADV qui a lancé la
 * signature, sinon la 1ʳᵉ boîte connectée. PDF signé en pièce jointe.
 */
async function emailEquipeSchemaSigne(o: {
  leadId: string;
  nom: string;
  reference: string;
  signe: Uint8Array;
  expediteurId: string | null;
}) {
  const equipe = await db
    .select({ id: profiles.id, email: profiles.email, boite: comptesGoogle.email })
    .from(profiles)
    .leftJoin(comptesGoogle, eq(comptesGoogle.userId, profiles.id))
    .where(eq(profiles.actif, true));
  const to = [...new Set(equipe.map((p) => (p.boite ?? p.email)?.trim().toLowerCase()).filter((e): e is string => !!e?.includes("@")))];
  if (!to.length) return;
  const [boite] = o.expediteurId
    ? await db.select().from(comptesGoogle).where(eq(comptesGoogle.userId, o.expediteurId)).limit(1)
    : [undefined];
  const compte = boite
    ? { from: boite.nom ? `${boite.nom} <${boite.email}>` : boite.email, refreshToken: boite.refreshToken }
    : await resolveSender(null);
  if (!compte) return;
  const base = urlCrm();
  const fiche = base ? `${base}/leads/${o.leadId}` : null;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#1f2937">
  <p style="font-size:18px;font-weight:bold;color:#15803d;margin:0 0 10px">✅ Schéma de production signé</p>
  <p style="font-size:15px;line-height:1.5"><b>${escapeHtml(o.nom)}</b> a signé électroniquement son schéma de production (réf. ${escapeHtml(o.reference)}) le ${escapeHtml(formatHorodatage(new Date()))}.${docageModeTest() ? " <i>(mode TEST Docage, sans valeur juridique)</i>" : ""}</p>
  <p style="font-size:15px;line-height:1.5"><b>Prochaine étape :</b> passer la commande fournisseur, puis cliquer « Commande passée » sur la fiche.</p>
  <p style="font-size:14px;line-height:1.5">Le PDF signé est joint ; il est aussi sur la fiche avec la preuve de signature, et dans l'espace client.</p>
  ${fiche ? `<p style="text-align:center;margin:24px 0"><a href="${escapeHtml(fiche)}" style="background:#1e3a2f;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px;display:inline-block">Ouvrir la fiche</a></p>` : ""}
  <p style="font-size:12px;color:#6b7280">Email automatique du CRM Pergolab.</p>
</div>`;
  const ok = await envoyerAvecPdf({
    from: compte.from,
    refreshToken: compte.refreshToken,
    to: to.join(", "),
    subject: `✅ Schéma signé — ${o.nom}`,
    html,
    pdf: { base64: Buffer.from(o.signe).toString("base64"), nom: `Schéma signé — ${o.nom} — ${o.reference}.pdf` },
  });
  if (!ok) console.error(`[signature-docage] email équipe non envoyé (${o.leadId})`);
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
    .set({
      docageTransactionId: null,
      docageFileId: null,
      docageMemberId: null,
      docageCodePar: null,
      docageStatut: null,
      docageEnvoyeAt: null,
      docageEnvoyePar: null,
    })
    .where(eq(validationsChantier.id, v.id));
  return { ok: true, error: null };
}
