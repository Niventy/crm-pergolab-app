import { eq } from "drizzle-orm";
import { db } from "@/db";
import { echanges, leads, parametres } from "@/db/schema";
import { escapeHtml, envoyerGmail } from "@/lib/gmail";

// Email de bienvenue envoyé AUTOMATIQUEMENT à chaque nouveau prospect Meta
// (POST /api/leads/inbound), depuis la boîte partagée offre@pergolab.fr.
// Boîte connectée et envoi activé/désactivé dans Réglages → Boîtes Google.
// SERVEUR UNIQUEMENT (refresh token).

export const CLE_BOITE_OFFRE = "boite_offre";
export const CLE_EMAIL_BIENVENUE = "email_bienvenue";

export type BoiteOffre = { email: string; nom: string | null; refreshToken: string; scopes: string; connecteAt: string };

export const SITE_PERGOLAB = "https://www.pergolab.fr";
export const TEL_PERGOLAB = "04 67 69 96 53";
export const SUJET_BIENVENUE = "Merci pour votre demande — Pergolab";

async function lire<T>(cle: string): Promise<T | null> {
  const [r] = await db.select({ v: parametres.valeur }).from(parametres).where(eq(parametres.cle, cle)).limit(1);
  return (r?.v as T | undefined) ?? null;
}

export const getBoiteOffre = () => lire<BoiteOffre>(CLE_BOITE_OFFRE);
export async function bienvenueActif(): Promise<boolean> {
  return (await lire<{ actif?: boolean }>(CLE_EMAIL_BIENVENUE))?.actif === true;
}

// Ce que le prospect a répondu dans le formulaire Meta (valeurs brutes « 3_m_x_6_m_(18_m²) »).
export type ReponsesForm = {
  nom: string | null;
  dimensions: string | null;
  dateInstallation: string | null;
  dateSouhaiteeAppel: string | null;
  source?: string | null; // « Facebook Lead Ads » / « Instagram Lead Ads »
};

const propre = (v: string | null) =>
  (v ?? "").replace(/_/g, " ").replace(/\s+/g, " ").replace(/ x /gi, " × ").trim() || null;

function creneau(v: string | null): string | null {
  const c = propre(v);
  if (!c) return null;
  const heures = c.match(/\(([^)]+)\)/)?.[1];
  const h = heures ? ` (${heures})` : "";
  if (/^matin/i.test(c)) return `le matin${h}`;
  if (/^apr/i.test(c)) return `l'après-midi${h}`;
  if (/^soir/i.test(c)) return `en soirée${h}`;
  return c;
}

export function htmlBienvenue(f: ReponsesForm): string {
  const e = escapeHtml;
  const nom = (f.nom ?? "").trim().replace(/\s+/g, " ");
  const bonjour = nom && !/\d|@/.test(nom) ? `Bonjour ${e(nom)},` : "Bonjour,";
  const dims = propre(f.dimensions);
  const delai = propre(f.dateInstallation);
  const appel = creneau(f.dateSouhaiteeAppel);
  const reseau = /insta/i.test(f.source ?? "") ? "Instagram" : /face|fb|meta/i.test(f.source ?? "") ? "Facebook" : null;

  const projet = [
    dims ? `<li>Pergola d'environ <b>${e(dims)}</b></li>` : "",
    delai ? `<li>Installation souhaitée : <b>${e(delai)}</b></li>` : "",
    appel ? `<li>Rappel de préférence <b>${e(appel)}</b></li>` : "",
  ].join("");
  const etape = (n: number, titre: string, texte: string) =>
    `<tr><td style="padding:7px 12px 7px 0;vertical-align:top"><span style="display:inline-block;width:24px;height:24px;line-height:24px;border-radius:12px;background:#1e3a2f;color:#fff;font-size:13px;font-weight:bold;text-align:center">${n}</span></td><td style="padding:7px 0;font-size:14px;line-height:1.5;color:#1f2937"><b>${titre}</b><br><span style="color:#4b5563">${texte}</span></td></tr>`;

  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#1f2937">
  <p style="font-size:16px">${bonjour}</p>
  <p style="font-size:15px;line-height:1.6">Merci d'avoir répondu à notre formulaire${reseau ? ` sur ${reseau}` : ""} pour votre projet de pergola bioclimatique. Nous avons bien reçu vos réponses : un conseiller Pergolab vous appelle <b>d'ici 24 à 48 heures</b>${appel ? `, ${e(appel)} comme vous l'avez indiqué` : ""}.</p>
  ${
    projet
      ? `<div style="background:#f3f6f4;border-radius:10px;padding:12px 16px;margin:18px 0"><p style="margin:0 0 6px;font-size:13px;color:#4b5563;text-transform:uppercase;letter-spacing:.04em"><b>Vos réponses au formulaire</b></p><ul style="margin:0;padding-left:18px;font-size:14px;line-height:1.7">${projet}</ul></div>`
      : ""
  }
  <p style="font-size:15px;line-height:1.6"><b>Pour ne pas manquer notre appel</b>, enregistrez notre numéro : <a href="tel:+33467699653" style="color:#1e3a2f;font-weight:bold">${TEL_PERGOLAB}</a>.</p>
  <p style="font-size:15px;line-height:1.6;margin-top:22px"><b>Comment ça se passe ensuite</b></p>
  <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%">
    ${etape(1, "Un appel pour comprendre votre projet", "Votre terrasse, l'usage, les options qui vous intéressent (lames orientables, éclairage, fermetures).")}
    ${etape(2, "Un devis gratuit et détaillé", "Sur mesure, sans engagement, avec la TVA à 10 % si votre logement y est éligible.")}
    ${etape(3, "Un métré technique chez vous", "Nos techniciens valident les cotes et la faisabilité avant toute fabrication.")}
    ${etape(4, "La pose par nos installateurs", "Installation garantie décennale, en moyenne 4 à 6 semaines après la commande.")}
  </table>
  <p style="font-size:15px;line-height:1.6;margin-top:22px"><b>Pourquoi Pergolab</b></p>
  <p style="font-size:14px;line-height:1.6;color:#374151">Nos pergolas bioclimatiques sont <b>conçues en France</b> par notre bureau d'études et vendues <b>en direct usine</b>, sans intermédiaire : vous payez la pergola, pas les marges. Structure en aluminium 6063-T6, dimensions et coloris sur mesure, financement possible sur 60 ou 120 mois.</p>
  <p style="text-align:center;margin:26px 0">
    <a href="${SITE_PERGOLAB}" style="background:#1e3a2f;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 26px;border-radius:8px;display:inline-block;font-size:15px">Voir nos pergolas</a>
  </p>
  <p style="font-size:14px;line-height:1.6;color:#4b5563">Une question, une photo de votre terrasse à nous montrer ? Répondez simplement à cet email.</p>
  <p style="font-size:15px">À très vite,<br>L'équipe Pergolab</p>
  <p style="font-size:11px;color:#9ca3af;margin-top:24px">Vous recevez cet email car vous avez demandé à être recontacté par Pergolab via notre formulaire. Pergolab — 19 rue Antoine de Saint-Exupéry, 34430 Saint-Jean-de-Védas.</p>
</div>`;
}

export const EXEMPLE_FORM: ReponsesForm = {
  nom: "Jean Dupont",
  dimensions: "3_m_x_6_m_(18_m²)",
  dateInstallation: "dans_3_à_6_mois",
  dateSouhaiteeAppel: "après-midi_(14h_–_18h)",
  source: "Facebook Lead Ads",
};

const expediteur = (b: BoiteOffre) => `Pergolab <${b.email}>`;

// Envoi à un prospect qui vient d'arriver (jamais bloquant, journalisé sur la fiche).
export async function envoyerBienvenue(leadId: string): Promise<void> {
  try {
    if (!(await bienvenueActif())) return;
    const boite = await getBoiteOffre();
    if (!boite) return;
    const [lead] = await db
      .select({
        nom: leads.nom,
        email: leads.email,
        source: leads.source,
        dimensions: leads.dimensions,
        dateInstallation: leads.dateInstallation,
        dateSouhaiteeAppel: leads.dateSouhaiteeAppel,
      })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1);
    if (!lead?.email?.includes("@") || lead.source === "test") return;
    const r = await envoyerGmail({
      account: { from: expediteur(boite), refreshToken: boite.refreshToken },
      to: lead.email,
      subject: SUJET_BIENVENUE,
      html: htmlBienvenue(lead),
      replyTo: boite.email,
    });
    await db.insert(echanges).values({
      leadId,
      userId: null,
      type: "email",
      contenu: r.ok
        ? `Email de bienvenue envoyé automatiquement à ${lead.email} (depuis ${boite.email})`
        : `Email de bienvenue NON envoyé à ${lead.email} : ${r.error}`,
    });
  } catch (e) {
    console.error(`[bienvenue] échec pour le lead ${leadId}`, e);
  }
}

// Aperçu envoyé à un membre (Réglages).
export async function envoyerApercuBienvenue(to: string) {
  const boite = await getBoiteOffre();
  if (!boite) return { ok: false as const, error: "Connecte d'abord la boîte offre@." };
  return envoyerGmail({
    account: { from: expediteur(boite), refreshToken: boite.refreshToken },
    to,
    subject: `[Aperçu] ${SUJET_BIENVENUE}`,
    html: htmlBienvenue(EXEMPLE_FORM),
    replyTo: boite.email,
  });
}
