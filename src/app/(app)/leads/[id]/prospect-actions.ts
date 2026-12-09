"use server";

import { eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { echanges, leads, stages } from "@/db/schema";
import { currentUserId, exigerUtilisateur } from "@/lib/current-user";
import { STAGE, type StageCode } from "@/lib/pipeline";
import { stageParCode } from "@/lib/pipeline-server";
import { annulerRdvAgenda, syncRdvAgenda } from "@/lib/rdv-agenda";
import { formatDate, todayParis } from "@/lib/format";

// Actions « un clic » de la prospection : ce que l'ADV fait 20 fois par jour au
// téléphone. Chacune journalise, met à jour les champs liés et déplace l'étape
// quand ça a du sens — plus besoin d'ouvrir la page Modifier.

function revalider(leadId: string) {
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/kanban");
  revalidatePath("/liste");
  revalidatePath("/aujourdhui");
  revalidatePath("/dashboard");
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Déplace vers une étape (par code) si la fiche est en cours et que ça change
// quelque chose. `seulementEnAvant` : ne recule jamais (ex. Devis à envoyer).
async function deplacer(
  leadId: string,
  code: StageCode,
  userId: string | null,
  opts: { seulementEnAvant?: boolean; motif?: string } = {},
) {
  const [lead] = await db
    .select({ stageId: leads.stageId, statut: leads.statut })
    .from(leads)
    .where(eq(leads.id, leadId))
    .limit(1);
  if (!lead || lead.statut !== "en_cours") return false;
  const cible = await stageParCode(code);
  if (!cible || cible.id === lead.stageId) return false;
  if (opts.seulementEnAvant && lead.stageId) {
    const [actuelle] = await db.select().from(stages).where(eq(stages.id, lead.stageId)).limit(1);
    if (actuelle && actuelle.position >= cible.position) return false;
  }
  await db.update(leads).set({ stageId: cible.id }).where(eq(leads.id, leadId));
  await db.insert(echanges).values({
    leadId,
    userId,
    type: "etape",
    contenu: `Déplacé en « ${cible.nom} »${opts.motif ? ` (${opts.motif})` : ""}`,
  });
  return true;
}

// Appel sans réponse : journalise la tentative, marque le 1er contact tenté,
// passe en « Pas de réponse » et programme la relance (par défaut +2 j).
export async function pasDeReponse(leadId: string, relanceDate: string | null) {
  await exigerUtilisateur();
  const userId = await currentUserId();
  if (relanceDate && !DATE_RE.test(relanceDate))
    return { ok: false as const, error: "Date de relance invalide." };

  await db.insert(echanges).values({
    leadId,
    userId,
    type: "appel",
    contenu: `Appel — pas de réponse${relanceDate ? ` · rappel le ${formatDate(relanceDate)}` : ""}`,
  });
  await db
    .update(leads)
    .set({
      datePremierContact: sql`COALESCE(${leads.datePremierContact}, now())`,
      ...(relanceDate ? { nextRelanceDate: relanceDate } : {}),
      updatedAt: new Date(),
      updatedBy: userId,
    })
    .where(eq(leads.id, leadId));
  await deplacer(leadId, STAGE.PAS_DE_REPONSE, userId, { motif: "pas de réponse" });
  revalider(leadId);
  return { ok: true as const, error: null };
}

// RDV fixé (ou modifié) : date / heure / type → fiche à jour, étape « Rendez-vous »
// (jamais en arrière), évènement Google Agenda créé ou mis à jour (client invité).
// Type « telephone » = appel planifié : étape « RDV Téléphonique » (jamais en
// arrière) ; sa date s'affiche en pilule sur la carte du Kanban.
export async function fixerRdv(
  leadId: string,
  data: { date: string; heure?: string | null; type: "physique" | "visio" | "telephone" },
) {
  await exigerUtilisateur();
  const userId = await currentUserId();
  if (!DATE_RE.test(data.date)) return { ok: false as const, error: "Date invalide." };
  const heure = data.heure?.trim() || null;
  if (heure && !/^\d{2}:\d{2}$/.test(heure))
    return { ok: false as const, error: "Heure invalide (HH:MM)." };
  const type = data.type === "visio" || data.type === "telephone" ? data.type : "physique";
  const appel = type === "telephone";

  // Nouveau RDV ≠ déplacement : après un appel (téléphone → RDV physique / visio,
  // ou l'inverse) ou un RDV déjà passé, on crée un NOUVEL évènement Google ;
  // l'ancien reste dans l'agenda comme historique.
  const [avant] = await db
    .select({ date: leads.rdvDate, type: leads.rdvType, eventId: leads.rdvEventId })
    .from(leads)
    .where(eq(leads.id, leadId))
    .limit(1);
  const nouveau =
    !!avant?.eventId &&
    ((avant.type === "telephone") !== appel || (!!avant.date && avant.date < todayParis()));

  await db
    .update(leads)
    .set({
      ...(nouveau ? { rdvEventId: null } : {}),
      rdvDate: data.date,
      rdvHeure: heure,
      rdvType: type,
      rdvStatut: "prevu",
      datePremierContact: sql`COALESCE(${leads.datePremierContact}, now())`,
      updatedAt: new Date(),
      updatedBy: userId,
    })
    .where(eq(leads.id, leadId));
  await db.insert(echanges).values({
    leadId,
    userId,
    type: "rdv",
    contenu: appel
      ? `RDV téléphonique fixé le ${formatDate(data.date)}${heure ? ` à ${heure}` : ""}`
      : `RDV fixé le ${formatDate(data.date)}${heure ? ` à ${heure}` : ""} (${type})`,
  });
  // Nouveau créneau d'appel pour un RDV manqué : retour de « RDV téléphonique à
  // reprogrammer » vers « RDV Téléphonique » (seul recul autorisé).
  const [actuelle] = appel
    ? await db
        .select({ code: stages.code })
        .from(leads)
        .leftJoin(stages, eq(stages.id, leads.stageId))
        .where(eq(leads.id, leadId))
        .limit(1)
    : [];
  await deplacer(leadId, appel ? STAGE.RDV_TEL : STAGE.RENDEZ_VOUS, userId, {
    seulementEnAvant: actuelle?.code !== STAGE.RDV_TEL_A_REPROGRAMMER,
    motif: appel ? "RDV téléphonique fixé" : "RDV fixé",
  });
  const agenda = await syncRdvAgenda(leadId);
  revalider(leadId);
  return { ok: true as const, error: null, agenda: agenda.synced };
}

// RDV à reprogrammer (client absent / a annulé) : statut + journal ; l'évènement
// Google à venir est supprimé (annulation envoyée au client), un RDV passé reste
// dans l'agenda. Le prochain « RDV fixé » crée un nouvel évènement.
export async function rdvAReprogrammer(leadId: string, commentaire?: string | null) {
  await exigerUtilisateur();
  const userId = await currentUserId();
  // RDV téléphonique manqué : la fiche quitte « RDV Téléphonique » pour l'étape dédiée.
  const [l] = await db
    .select({ code: stages.code })
    .from(leads)
    .leftJoin(stages, eq(stages.id, leads.stageId))
    .where(eq(leads.id, leadId))
    .limit(1);
  if (l?.code === STAGE.RDV_TEL) await deplacer(leadId, STAGE.RDV_TEL_A_REPROGRAMMER, userId);
  await db
    .update(leads)
    .set({ rdvStatut: "a_reprogrammer", updatedAt: new Date(), updatedBy: userId })
    .where(eq(leads.id, leadId));
  await annulerRdvAgenda(leadId);
  await db.insert(echanges).values({
    leadId,
    userId,
    type: "rdv",
    contenu: `RDV à reprogrammer${commentaire?.trim() ? ` : ${commentaire.trim()}` : ""}`,
  });
  revalider(leadId);
  return { ok: true as const, error: null };
}

// Le devis est à rédiger : étape « Devis à envoyer » (jamais en arrière).
export async function devisAEnvoyer(leadId: string) {
  await exigerUtilisateur();
  const userId = await currentUserId();
  const bouge = await deplacer(leadId, STAGE.DEVIS_A_ENVOYER, userId, { seulementEnAvant: true });
  if (bouge) {
    await db
      .update(leads)
      .set({ updatedAt: new Date(), updatedBy: userId })
      .where(eq(leads.id, leadId));
  }
  revalider(leadId);
  return { ok: true as const, error: null, bouge };
}

// Réactive un prospect perdu : retour en « Rappeler », statut en cours, raison
// de perte effacée, commentaire obligatoire (pourquoi on le rappelle).
export async function reactiverLead(leadId: string, commentaire: string) {
  await exigerUtilisateur();
  const c = commentaire.trim();
  if (!c) return { ok: false as const, error: "Indique pourquoi tu réactives cette fiche." };
  const userId = await currentUserId();
  const cible = await stageParCode(STAGE.RAPPELER);
  if (!cible) return { ok: false as const, error: "Étape « Rappeler » introuvable." };
  await db
    .update(leads)
    .set({
      stageId: cible.id,
      statut: "en_cours",
      raisonPerte: null,
      updatedAt: new Date(),
      updatedBy: userId,
    })
    .where(eq(leads.id, leadId));
  await db.insert(echanges).values({
    leadId,
    userId,
    type: "etape",
    contenu: `Réactivé → « ${cible.nom} » : ${c}`,
  });
  revalider(leadId);
  return { ok: true as const, error: null };
}
