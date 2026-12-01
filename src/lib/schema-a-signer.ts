import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { devis, documents, echanges, leads, profiles, validationsChantier } from "@/db/schema";
import { adresseChantier } from "@/lib/chantier-validation";
import { validationCourante } from "@/lib/chantier-validation-server";
import {
  lireSchemaEnregistre,
  resumeDetails,
  type ConfigClient,
  type DetailsClient,
  type SchemaEnregistre,
} from "@/lib/schema-production";
import { genererSchemaPdf, type PlanPdf } from "@/lib/schema-pdf";
import { getOptionsConfigurateur } from "@/app/(app)/reglages/actions";
import { modeleDe } from "@/app/(app)/leads/[id]/devis/[devisId]/sur-mesure";
import { getInfosEntreprise } from "@/lib/parametres";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { adresseDe, resolveSender } from "@/lib/email-sender";
import { jetonAcces } from "@/lib/google-oauth";
import { encodeHeader, escapeHtml } from "@/lib/gmail";
import { formatDate, formatHorodatage, ymdParis } from "@/lib/format";
import { OAuth2Client } from "google-auth-library";

// PDF du schéma de production à signer (2ᵉ signature) — SERVEUR UNIQUEMENT.
// Partagé par « Vérifié : générer le PDF » (fiche, `approuverSchema`) et par
// la validation du client dans son espace (`apresValidationClient`).

export const BUCKET_DOCUMENTS = "documents";

type Validation = NonNullable<Awaited<ReturnType<typeof validationCourante>>>;

// Données du plan (vue de dessus) du PDF à signer.
async function planDuSchema(c: ConfigClient, d: DetailsClient | null): Promise<PlanPdf> {
  const options = await getOptionsConfigurateur(true);
  const lib = (id: string | null) => (id ? (options.find((o) => o.id === id)?.label ?? id) : null);
  const m = modeleDe(c.modele);
  return {
    modele: m.libelle ?? m.code,
    largeurMm: c.largeurMm,
    avanceeMm: c.avanceeMm,
    hauteurMm: c.hauteurMm,
    adossee: c.pose === "adossee",
    coteMaison: c.pose === "adossee" ? (d?.coteMaison ?? "back") : null,
    lames: !!m.lames,
    fermetures: {
      front: lib(c.fermetures.front),
      back: lib(c.fermetures.back),
      left: lib(c.fermetures.left),
      right: lib(c.fermetures.right),
    },
  };
}

export async function construirePdfSchema(
  leadId: string,
  courante: Validation,
  schema: SchemaEnregistre,
  verifiePar: string | null,
): Promise<{ bytes: Uint8Array; reference: string }> {
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead) throw new Error("Fiche introuvable.");
  const [devisSigne] = await db
    .select({ numero: devis.numero, accepteAt: devis.accepteAt })
    .from(devis)
    .where(and(eq(devis.leadId, leadId), isNotNull(devis.accepteAt)))
    .orderBy(desc(devis.accepteAt))
    .limit(1);
  const infos = await getInfosEntreprise();
  const reference = courante.id.slice(0, 8).toUpperCase();
  const details = (courante.details as DetailsClient | null) ?? null;
  const bytes = await genererSchemaPdf({
    reference,
    entreprise: {
      raisonSociale: infos.raisonSociale,
      siret: infos.siret,
      adresse: infos.adresse,
      telephone: infos.telephone,
      email: infos.email,
    },
    client: {
      nom: lead.nom,
      entreprise: lead.entreprise,
      adresseChantier: adresseChantier(lead),
      telephone: lead.telephone,
      email: lead.email,
    },
    devis: devisSigne?.accepteAt
      ? { numero: devisSigne.numero, accepteLe: formatDate(ymdParis(devisSigne.accepteAt)) }
      : null,
    configuration: schema.resume,
    precisions: details ? resumeDetails(details).filter((l) => !/photo/i.test(l)) : [],
    modifications: schema.ecarts,
    verifiePar,
    genereLe: formatHorodatage(new Date()),
    plan: await planDuSchema(schema.config, details),
  });
  return { bytes, reference };
}

// Email HTML + PDF en pièce jointe (API Gmail).
async function envoyerAvecPdf(opts: {
  from: string;
  refreshToken: string;
  to: string;
  subject: string;
  html: string;
  pdf: { base64: string; nom: string } | null;
}): Promise<boolean> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return false;
  const client = new OAuth2Client(clientId, clientSecret);
  client.setCredentials({ refresh_token: opts.refreshToken });
  const at = await client.getAccessToken();
  const token = typeof at === "string" ? at : at?.token;
  if (!token) return false;
  const b = `=_pl_${Date.now().toString(36)}`;
  const nom = opts.pdf?.nom.replace(/[^\w .()-]/g, "_");
  const lignes = [
    `From: ${opts.from}`,
    `To: ${opts.to}`,
    `Subject: ${encodeHeader(opts.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${b}"`,
    "",
    `--${b}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(opts.html, "utf-8").toString("base64"),
    "",
    ...(opts.pdf
      ? [
          `--${b}`,
          `Content-Type: application/pdf; name="${nom}"`,
          `Content-Disposition: attachment; filename="${nom}"`,
          "Content-Transfer-Encoding: base64",
          "",
          opts.pdf.base64,
          "",
        ]
      : []),
    `--${b}--`,
    "",
  ];
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: Buffer.from(lignes.join("\r\n"), "utf-8").toString("base64url") }),
  });
  if (!res.ok) console.error("[schema-a-signer] Gmail", res.status, (await res.text()).slice(0, 300));
  return res.ok;
}

// Dossier du Drive partagé « Schémas signés » (id tiré de DRIVE_SCHEMAS_SIGNES_URL).
export function dossierSchemasDrive(): string | null {
  const u = process.env.DRIVE_SCHEMAS_SIGNES_URL?.trim() ?? "";
  return u.match(/folders\/([\w-]{10,})/)?.[1] ?? (/^[\w-]{10,}$/.test(u) ? u : null);
}

// Dépose le PDF dans le Drive partagé « Schémas signés » avec la boîte Google
// de l'ADV (droit Drive requis : Réglages → Boîtes Google). Lien du fichier, ou
// null (pas de dossier, pas de droit Drive, erreur) — jamais bloquant.
export async function deposerSchemaDrive(refreshToken: string, bytes: Uint8Array, nom: string): Promise<string | null> {
  const dossier = dossierSchemasDrive();
  if (!dossier) return null;
  const token = await jetonAcces(refreshToken);
  if (!token) return null;
  try {
    const b = `=_pl_${Date.now().toString(36)}`;
    const corps = Buffer.concat([
      Buffer.from(
        [
          `--${b}`,
          "Content-Type: application/json; charset=UTF-8",
          "",
          JSON.stringify({ name: nom, parents: [dossier], mimeType: "application/pdf" }),
          `--${b}`,
          "Content-Type: application/pdf",
          "",
          "",
        ].join("\r\n"),
        "utf-8",
      ),
      Buffer.from(bytes),
      Buffer.from(`\r\n--${b}--\r\n`, "utf-8"),
    ]);
    const res = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${b}` },
        body: corps,
      },
    );
    if (!res.ok) {
      console.error("[schema-a-signer] Drive", res.status, (await res.text()).slice(0, 300));
      return null;
    }
    const j = (await res.json()) as { id: string; webViewLink?: string };
    return j.webViewLink ?? `https://drive.google.com/file/d/${j.id}/view`;
  } catch (e) {
    console.error("[schema-a-signer] Drive", e);
    return null;
  }
}

function htmlEmailAdv(o: {
  nom: string;
  emailClient: string | null;
  validationLe: string;
  resume: string[];
  ecarts: string[];
  ficheUrl: string;
  driveUrl: string | null;
  fichierDrive: string | null;
  pdfJoint: boolean;
}) {
  const e = escapeHtml;
  const li = (l: string) => `<li style="margin:2px 0">${e(l)}</li>`;
  const bouton = (url: string, txt: string) =>
    `<a href="${e(url)}" style="background:#1e3a2f;color:#fff;text-decoration:none;font-weight:bold;padding:11px 20px;border-radius:8px;display:inline-block;font-size:14px;margin:4px 6px 4px 0">${txt}</a>`;
  const etapes = o.pdfJoint && o.fichierDrive
    ? `<ol style="font-size:14px;line-height:1.6;padding-left:20px">
  <li>Le schéma est déjà dans le Drive <b>« Schémas signés »</b> : ouvrez-le (bouton ci-dessous).</li>
  <li>Cliquez <b>« Demandez une signature électronique »</b> et indiquez l'email du client${o.emailClient ? ` : <b>${e(o.emailClient)}</b>` : ""}.</li>
  <li>Quand le client a signé, téléchargez le PDF signé et cliquez <b>« Joindre le schéma signé »</b> sur la fiche.</li>
</ol>`
    : o.pdfJoint
    ? `<ol style="font-size:14px;line-height:1.6;padding-left:20px">
  <li>Enregistrez le PDF joint dans le Drive partagé <b>« Schémas signés »</b>${o.driveUrl ? ` (bouton ci-dessous)` : ""}.</li>
  <li>Double-cliquez dessus, puis <b>« Demandez une signature électronique »</b>, et indiquez l'email du client${o.emailClient ? ` : <b>${e(o.emailClient)}</b>` : ""}.</li>
  <li>Quand le client a signé, téléchargez le PDF signé et cliquez <b>« Joindre le schéma signé »</b> sur la fiche.</li>
</ol>`
    : !o.ecarts.length
      ? `<p style="font-size:14px;line-height:1.5">Le PDF n'a pas pu être généré automatiquement : ouvrez la fiche et cliquez <b>« Vérifié : générer le PDF à signer »</b>, puis envoyez-le en signature électronique depuis le Drive partagé <b>« Schémas signés »</b>.</p>`
      : `<p style="font-size:14px;line-height:1.5;background:#fff7ed;border:1px solid #fdba74;border-radius:8px;padding:10px 12px"><b>Le client a modifié son projet par rapport au devis signé.</b> Vérifiez ces différences sur la fiche (prix, faisabilité), corrigez si besoin, puis cliquez <b>« Vérifié : générer le PDF à signer »</b>. Le PDF n'a pas été généré automatiquement.</p>`;
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#1f2937">
<p style="font-size:16px"><b>${e(o.nom)}</b> a validé son chantier dans son espace client le ${e(o.validationLe)}.</p>
${
  o.ecarts.length
    ? `<p style="font-size:14px;margin:12px 0 4px;color:#c2410c"><b>⚠ ${o.ecarts.length} différence${o.ecarts.length > 1 ? "s" : ""} avec le devis signé :</b></p><ul style="font-size:14px;color:#c2410c;padding-left:20px">${o.ecarts.map(li).join("")}</ul>`
    : `<p style="font-size:14px;color:#166534"><b>✓ Conforme au devis signé.</b>${o.pdfJoint ? " Le schéma à signer est en pièce jointe : il ne reste qu'à le faire signer." : ""}</p>`
}
${etapes}
<p>${o.fichierDrive ? bouton(o.fichierDrive, "Ouvrir le schéma dans le Drive") : ""}${bouton(o.ficheUrl, "Ouvrir la fiche")}${o.driveUrl && o.pdfJoint && !o.fichierDrive ? bouton(o.driveUrl, "Drive « Schémas signés »") : ""}</p>
<p style="font-size:13px;margin:16px 0 4px;color:#6b7280"><b>Configuration validée par le client</b></p>
<ul style="font-size:13px;color:#6b7280;padding-left:20px">${o.resume.map(li).join("")}</ul>
<p style="font-size:12px;color:#9ca3af">Email automatique du CRM Pergolab.</p>
</div>`;
}

// Après la validation du client (route publique de l'espace, exécutée dans
// `after`) : si le schéma est CONFORME au devis, le PDF à signer est généré et
// la validation passe « approuvée » (l'ADV n'a plus qu'à l'envoyer en signature
// électronique Google) ; s'il y a des écarts, l'ADV doit d'abord vérifier.
// Dans les deux cas, l'ADV responsable reçoit un email. Jamais bloquant.
export async function apresValidationClient(leadId: string, origin: string) {
  try {
    const courante = await validationCourante(leadId);
    if (courante?.statut !== "validee") return;
    const schema = lireSchemaEnregistre(courante.schema);
    if (!schema) return;
    const [lead] = await db
      .select({ nom: leads.nom, email: leads.email, assignedTo: leads.assignedTo })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1);
    if (!lead) return;

    // Boîte utilisée : celle du responsable de la fiche, sinon la 1ʳᵉ connectée.
    const responsable = lead.assignedTo
      ? (await db.select({ email: profiles.email }).from(profiles).where(eq(profiles.id, lead.assignedTo)).limit(1))[0]
      : undefined;
    const compte = (responsable?.email ? await resolveSender(responsable.email) : null) ?? (await resolveSender(null));

    let pdf: { base64: string; nom: string } | null = null;
    let fichierDrive: string | null = null;
    const sb = supabaseAdmin();
    if (!schema.ecarts.length && sb) {
      const { bytes, reference } = await construirePdfSchema(leadId, courante, schema, null);
      const chemin = `${leadId}/${crypto.randomUUID()}-schema-a-signer-${reference}.pdf`;
      const { error } = await sb.storage
        .from(BUCKET_DOCUMENTS)
        .upload(chemin, new Blob([bytes as BlobPart], { type: "application/pdf" }), {
          contentType: "application/pdf",
          upsert: false,
        });
      if (error) {
        console.error("[schema-a-signer] stockage", error.message);
      } else {
        const nom = `Schéma de production à signer — réf. ${reference}.pdf`;
        const [doc] = await db
          .insert(documents)
          .values({
            leadId,
            nom,
            chemin,
            mime: "application/pdf",
            taille: bytes.byteLength,
            userId: null,
            categorie: "schema_a_signer",
          })
          .returning({ id: documents.id });
        const maj = await db
          .update(validationsChantier)
          .set({ statut: "approuvee", approuveeAt: new Date(), approuveePar: null, pdfDocumentId: doc.id })
          .where(and(eq(validationsChantier.id, courante.id), eq(validationsChantier.statut, "validee")))
          .returning({ id: validationsChantier.id });
        if (maj.length) {
          pdf = { base64: Buffer.from(bytes).toString("base64"), nom };
          if (compte) fichierDrive = await deposerSchemaDrive(compte.refreshToken, bytes, `${lead.nom} — ${nom}`);
          await db.insert(echanges).values({
            leadId,
            userId: null,
            type: "espace_client",
            contenu: `Schéma conforme au devis : PDF à signer généré automatiquement (réf. ${reference})${fichierDrive ? ", déposé dans le Drive « Schémas signés »" : ""} et envoyé par email au conseiller${fichierDrive ? `
${fichierDrive}` : ""}`,
          });
        }
      }
    }

    if (!compte) return;
    const to = responsable?.email ?? adresseDe(compte.from);
    const ok = await envoyerAvecPdf({
      from: compte.from,
      refreshToken: compte.refreshToken,
      to,
      subject: schema.ecarts.length
        ? `À vérifier — ${lead.nom} a modifié son projet`
        : `À faire signer — schéma de ${lead.nom}`,
      html: htmlEmailAdv({
        nom: lead.nom,
        emailClient: lead.email,
        validationLe: courante.reponduAt ? formatHorodatage(courante.reponduAt) : formatHorodatage(new Date()),
        resume: schema.resume,
        ecarts: schema.ecarts,
        ficheUrl: `${origin}/leads/${leadId}`,
        driveUrl: process.env.DRIVE_SCHEMAS_SIGNES_URL?.trim() || null,
        fichierDrive,
        pdfJoint: !!pdf,
      }),
      pdf,
    });
    if (!ok) console.error(`[schema-a-signer] email non envoyé pour le lead ${leadId}`);
  } catch (e) {
    console.error(`[schema-a-signer] échec pour le lead ${leadId}`, e);
  }
}
