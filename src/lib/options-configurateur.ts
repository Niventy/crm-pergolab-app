// Lecture des options du configurateur — SERVEUR, SANS contrôle de session :
// utilisée aussi par l'espace client (public, jeton) et les tâches en arrière-plan.
// Côté CRM, passer par l'action gardée `getOptionsConfigurateur` (reglages/actions).

import { asc } from "drizzle-orm";
import { db } from "@/db";
import { optionsConfigurateur } from "@/db/schema";
import {
  OPTIONS,
  type OptionSM,
  type OptionType,
} from "@/app/(app)/leads/[id]/devis/[devisId]/sur-mesure";

const versOptionSM = (r: typeof optionsConfigurateur.$inferSelect): OptionSM => ({
  id: r.id,
  label: r.label,
  type: (["surface", "surface_forfait", "unite"].includes(r.type) ? r.type : "surface") as OptionType,
  prix: Number(r.prix ?? 0),
  forfait: r.forfait != null ? Number(r.forfait) : undefined,
  defL: r.defL != null ? Number(r.defL) : undefined,
  defH: r.defH != null ? Number(r.defH) : undefined,
  actif: r.actif,
});

// Liste des options (actives par défaut ; `tousLesEtats` = retirées incluses).
// Table vide (avant amorçage) → liste codée par défaut.
export async function chargerOptionsConfigurateur(tousLesEtats = false): Promise<OptionSM[]> {
  const rows = await db
    .select()
    .from(optionsConfigurateur)
    .orderBy(asc(optionsConfigurateur.position), asc(optionsConfigurateur.label));
  if (rows.length === 0) return OPTIONS.map((o) => ({ ...o, actif: true }));
  return rows.filter((r) => tousLesEtats || r.actif).map(versOptionSM);
}
