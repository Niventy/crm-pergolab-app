import { sql } from "drizzle-orm";
import { db } from "@/db";
import { STAGE } from "@/lib/pipeline";

// Suivi commercial (/suivi) — tout ce qui a été ENVOYÉ au client et attend une
// réponse : devis à rédiger, devis envoyés par ancienneté (relance à J+14, à
// J+30), acomptes et soldes non encaissés. SERVEUR UNIQUEMENT.

export const SEUIL_RELANCE_J = 14;
export const SEUIL_CLOTURE_J = 30;
// Une carte « relancée » il y a moins de N jours n'est plus urgente.
export const RELANCE_RECENTE_J = 7;

export type ColonneSuivi =
  | "devis_a_envoyer"
  | "envoye_recent"
  | "relance_14"
  | "relance_30"
  | "acompte"
  | "solde";

export type CarteSuivi = {
  id: string;
  nom: string;
  telephone: string | null;
  adv: string | null;
  etape: string | null;
  montantTtc: number | null;
  montantHt: number | null;
  encaisse: number;
  depuis: string | null; // date de référence (envoi du devis, signature, pose…)
  jours: number | null;
  dernierContact: string | null; // dernière relance / appel / email
  relanceCount: number;
  prochaineRelance: string | null;
  aJour: boolean; // relancé récemment ou relance programmée à venir
};

const jours = (d: string | Date | null, now: number) =>
  d ? Math.max(0, Math.floor((now - new Date(d).getTime()) / 86_400_000)) : null;

type Row = {
  id: string;
  nom: string;
  telephone: string | null;
  adv: string | null;
  etape: string | null;
  code: string | null;
  cycle: number | null;
  statut: string;
  montant: string | null;
  montant_ttc: string | null;
  encaisse: string | null;
  envoi: Date | null;
  dernier_contact: Date | null;
  relance_count: number;
  next_relance: string | null;
  date_signature: string | null;
  date_pose: string | null;
  updated_at: Date;
};

export async function getSuivi(scope: { userId: string | null }): Promise<Record<ColonneSuivi, CarteSuivi[]>> {
  const filtreAdv = scope.userId ? sql`AND l.assigned_to = ${scope.userId}` : sql``;
  const res = await db.execute(sql`
    SELECT l.id, l.nom, l.telephone, p.nom AS adv, s.nom AS etape, s.code, s.cycle, l.statut,
           l.montant, l.montant_ttc,
           (COALESCE(l.acompte_encaisse, 0) + COALESCE(l.paiement_espece, 0)) AS encaisse,
           (SELECT max(e.date) FROM echanges e WHERE e.lead_id = l.id AND e.type = 'devis_envoye') AS envoi,
           (SELECT max(e.date) FROM echanges e WHERE e.lead_id = l.id AND e.type IN ('relance', 'appel', 'email')) AS dernier_contact,
           l.relance_count, l.next_relance_date::text AS next_relance,
           l.date_signature::text AS date_signature, l.date_pose_reelle::text AS date_pose, l.updated_at
    FROM leads l
    LEFT JOIN stages s ON s.id = l.stage_id
    LEFT JOIN profiles p ON p.id = l.assigned_to
    WHERE l.deleted_at IS NULL
      AND COALESCE(l.source, '') <> 'test'
      AND (
        (l.statut = 'en_cours' AND s.code IN (${STAGE.DEVIS_A_ENVOYER}, ${STAGE.DEVIS_ENVOYE}, ${STAGE.RENDEZ_VOUS}))
        OR l.statut = 'gagnee'
      )
      ${filtreAdv}
  `);
  const rows = res as unknown as Row[];

  const now = Date.now();
  const today = new Date().toISOString().slice(0, 10);
  const cols: Record<ColonneSuivi, CarteSuivi[]> = {
    devis_a_envoyer: [],
    envoye_recent: [],
    relance_14: [],
    relance_30: [],
    acompte: [],
    solde: [],
  };

  for (const r of rows) {
    const ttc = r.montant_ttc != null ? Number(r.montant_ttc) : null;
    const encaisse = Number(r.encaisse ?? 0);
    const base = (depuis: string | Date | null): CarteSuivi => {
      const dc = r.dernier_contact ? new Date(r.dernier_contact).toISOString() : null;
      const contactRecent = dc != null && (jours(dc, now) ?? 99) < RELANCE_RECENTE_J;
      const relanceAVenir = !!r.next_relance && r.next_relance > today;
      return {
        id: r.id,
        nom: r.nom,
        telephone: r.telephone,
        adv: r.adv,
        etape: r.etape,
        montantTtc: ttc,
        montantHt: r.montant != null ? Number(r.montant) : null,
        encaisse,
        depuis: depuis ? new Date(depuis).toISOString() : null,
        jours: jours(depuis, now),
        dernierContact: dc,
        relanceCount: r.relance_count ?? 0,
        prochaineRelance: r.next_relance,
        aJour: contactRecent || relanceAVenir,
      };
    };

    if (r.statut === "gagnee") {
      // Encaissement : base TTC uniquement (TTC inconnu ⇒ on ne conclut rien).
      if (ttc == null || ttc <= 0 || encaisse >= ttc - 0.01) continue;
      if (r.code === STAGE.ANNULEE) continue;
      if (encaisse <= 0.01) cols.acompte.push(base(r.date_signature));
      else if (r.code === STAGE.POSEE || r.code === STAGE.SAV || r.date_pose)
        cols.solde.push(base(r.date_pose ?? r.date_signature));
      continue;
    }

    if (r.code === STAGE.DEVIS_A_ENVOYER) {
      cols.devis_a_envoyer.push(base(r.updated_at));
      continue;
    }
    // « Rendez-vous » sans devis envoyé : pas encore dans le suivi des devis.
    if (r.code === STAGE.RENDEZ_VOUS && !r.envoi) continue;
    const c = base(r.envoi ?? r.updated_at);
    const j = c.jours ?? 0;
    if (j >= SEUIL_CLOTURE_J) cols.relance_30.push(c);
    else if (j >= SEUIL_RELANCE_J) cols.relance_14.push(c);
    else cols.envoye_recent.push(c);
  }

  // Les plus urgentes d'abord : pas relancées récemment, puis les plus anciennes.
  for (const k of Object.keys(cols) as ColonneSuivi[])
    cols[k].sort((a, b) => Number(a.aJour) - Number(b.aJour) || (b.jours ?? 0) - (a.jours ?? 0));
  return cols;
}

// Pastilles de la navigation : devis à relancer (≥ 14 j, pas relancés récemment)
// côté Prospects ; acomptes non reçus côté Clients.
export async function compteSuiviUrgent(userId: string | null): Promise<{ relances: number; encaissements: number }> {
  if (!userId) return { relances: 0, encaissements: 0 };
  try {
    const c = await getSuivi({ userId });
    return {
      relances: [...c.relance_14, ...c.relance_30].filter((x) => !x.aJour).length,
      encaissements: c.acompte.filter((x) => !x.aJour).length,
    };
  } catch {
    return { relances: 0, encaissements: 0 };
  }
}
