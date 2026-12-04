// Règles du pipeline côté serveur (accès DB).
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { devis, echanges, leads, stages, type Stage } from "@/db/schema";
import { CYCLE_CHANTIER, STAGE, type StageCode } from "@/lib/pipeline";
import { ymdParis } from "@/lib/format";

// Étape par CLÉ stable (jamais par nom : le nom est modifiable par l'équipe).
export async function stageParCode(code: StageCode): Promise<Stage | null> {
  const [s] = await db.select().from(stages).where(eq(stages.code, code)).limit(1);
  return s ?? null;
}

// Étape d'entrée d'un nouveau lead : « À traiter », sinon 1ʳᵉ du cycle 1.
export async function stageEntree(): Promise<Stage | null> {
  const parCode = await stageParCode(STAGE.A_TRAITER);
  if (parCode) return parCode;
  const [s] = await db
    .select()
    .from(stages)
    .where(eq(stages.cycle, 1))
    .orderBy(asc(stages.position))
    .limit(1);
  return s ?? null;
}

// « Signée » est une étape de PASSAGE : la fiche devient un client et démarre
// aussitôt le parcours client — « Acompte en attente », ou « À métrer » si un
// paiement est déjà enregistré (leadId fourni). Avant (jusqu'au 04/12/2026) :
// directement « À métrer », sans attendre l'acompte.
export async function etapeEffective(stage: Stage, leadId?: string): Promise<Stage> {
  if (!stage.isGagnee) return stage;
  if (leadId) {
    const [l] = await db
      .select({ enc: sql<string>`coalesce(${leads.acompteEncaisse}, 0) + coalesce(${leads.paiementEspece}, 0)` })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1);
    if (l && Number(l.enc) > 0) {
      const metre = await stageParCode(STAGE.A_METRER);
      if (metre) return metre;
    }
  }
  const [premiere] = await db
    .select()
    .from(stages)
    .where(and(eq(stages.cycle, CYCLE_CHANTIER), eq(stages.isPerdue, false)))
    .orderBy(asc(stages.position))
    .limit(1);
  return premiere ?? stage;
}

// Passages AUTOMATIQUES du parcours client, déduits des données (jamais en
// arrière, journalisés) — appelés après un paiement, une pilule ou une date :
//   Acompte en attente + 1er paiement        → À métrer
//   Pose à planifier   + date de pose prévue → Pose planifiée
//   Posée              + tout encaissé (TTC) → Terminé
// La commande fournisseur reste MANUELLE (pilule « Commande passée »).
export async function avancerSelonDonnees(leadId: string, userId: string | null): Promise<string | null> {
  const [l] = await db
    .select({
      statut: leads.statut,
      code: stages.code,
      ttc: leads.montantTtc,
      enc: sql<string>`coalesce(${leads.acompteEncaisse}, 0) + coalesce(${leads.paiementEspece}, 0)`,
      posePrevue: leads.datePosePrevue,
    })
    .from(leads)
    .leftJoin(stages, eq(stages.id, leads.stageId))
    .where(eq(leads.id, leadId))
    .limit(1);
  if (!l || l.statut !== "gagnee") return null;
  const enc = Number(l.enc);
  const ttc = l.ttc != null ? Number(l.ttc) : null;

  let cible: StageCode | null = null;
  let raison = "";
  if (l.code === STAGE.ACOMPTE_ATTENTE && enc > 0) {
    cible = STAGE.A_METRER;
    raison = "acompte reçu";
  } else if (l.code === STAGE.POSE_A_PLANIFIER && l.posePrevue) {
    cible = STAGE.POSE_PLANIFIEE;
    raison = "date de pose fixée";
  } else if (l.code === STAGE.POSEE && ttc != null && ttc > 0 && enc >= ttc - 0.01) {
    cible = STAGE.TERMINE;
    raison = "posé et soldé";
  }
  if (!cible) return null;
  const s = await stageParCode(cible);
  if (!s) return null;
  await db.update(leads).set({ stageId: s.id, updatedAt: new Date() }).where(eq(leads.id, leadId));
  await db.insert(echanges).values({
    leadId,
    userId,
    type: "etape",
    contenu: `Déplacé automatiquement en « ${s.nom} » (${raison})`,
  });
  return s.nom;
}

// Libellé du déplacement pour le journal d'activité.
export function libelleDeplacement(demandee: Stage, effective: Stage): string {
  return demandee.id === effective.id
    ? `Déplacé en « ${demandee.nom} »`
    : `Signé (« ${demandee.nom} ») → chantier démarré en « ${effective.nom} »`;
}

// Un devis a RÉELLEMENT été envoyé au client (Gmail ou Pennylane) : la fiche
// avance en « Devis envoyé » (jamais en arrière), une relance est programmée à
// +3 j et l'activité est journalisée. Avant, c'était la simple CRÉATION du
// brouillon qui déclenchait tout ça.
export async function marquerDevisEnvoye(opts: {
  leadId: string;
  userId: string | null;
  numero: string | null;
  via: string; // « par email à x@y » / « via Pennylane »
  quoteId?: string | null; // id Pennylane → statut du devis « Envoyé »
}) {
  const { leadId, userId, numero, via, quoteId } = opts;

  // Le devis lui-même passe « Envoyé » (sauf s'il est déjà accepté).
  if (quoteId) {
    await db
      .update(devis)
      .set({ statut: "Envoyé" })
      .where(
        and(eq(devis.externalId, quoteId), eq(devis.leadId, leadId), isNull(devis.accepteAt)),
      );
  }
  const [lead] = await db
    .select({ stageId: leads.stageId, statut: leads.statut })
    .from(leads)
    .where(eq(leads.id, leadId))
    .limit(1);
  const cible = await stageParCode(STAGE.DEVIS_ENVOYE);
  const [actuelle] = lead?.stageId
    ? await db.select().from(stages).where(eq(stages.id, lead.stageId)).limit(1)
    : [undefined];

  const avance =
    !!cible &&
    lead?.statut === "en_cours" &&
    (!actuelle || cible.position > actuelle.position);

  const rappel = ymdParis(new Date(Date.now() + 3 * 86400000));

  await db
    .update(leads)
    .set({
      ...(avance && cible ? { stageId: cible.id } : {}),
      nextRelanceDate: rappel,
      updatedAt: new Date(),
      updatedBy: userId,
    })
    .where(eq(leads.id, leadId));

  await db.insert(echanges).values({
    leadId,
    userId,
    type: "devis_envoye",
    contenu: `Devis ${numero ?? ""} envoyé ${via} — relance prévue le ${rappel
      .split("-")
      .reverse()
      .join("/")}`.replace(/\s+/g, " "),
  });
}
