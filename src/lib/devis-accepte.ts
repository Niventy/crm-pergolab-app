// Devis ACCEPTÉ(S) (signés) d'un lead. Par défaut UN seul (les autres = variantes
// non retenues) ; un client qui signe PLUSIEURS commandes (ex. pergola + carport)
// les cumule sur la même fiche (`cumuler`). Les devis acceptés fixent le montant
// du lead (SOMME : pipeline / CA) et la base de la facturation.
import { and, asc, eq, isNotNull, ne } from "drizzle-orm";
import { db } from "@/db";
import { devis, leads } from "@/db/schema";

// Montant du lead = somme des devis acceptés (le plus ancien donne le devis Pennylane de référence).
export async function recalculerMontantsSignes(leadId: string) {
  const acc = await db
    .select({ montant: devis.montant, montantTtc: devis.montantTtc, externalId: devis.externalId })
    .from(devis)
    .where(and(eq(devis.leadId, leadId), isNotNull(devis.accepteAt)))
    .orderBy(asc(devis.accepteAt));
  if (!acc.length) return false;
  const somme = (k: "montant" | "montantTtc") =>
    acc.every((d) => d[k] == null)
      ? null
      : String(Math.round(acc.reduce((a, d) => a + Number(d[k] ?? 0), 0) * 100) / 100);
  await db
    .update(leads)
    .set({ montant: somme("montant"), montantTtc: somme("montantTtc"), pennylaneQuoteId: acc[0].externalId ?? undefined })
    .where(eq(leads.id, leadId));
  return true;
}

export async function accepterDevis(leadId: string, devisId: string, opts: { cumuler?: boolean } = {}) {
  const d = await db.query.devis.findFirst({
    where: and(eq(devis.id, devisId), eq(devis.leadId, leadId)),
  });
  if (!d) return { ok: false as const, error: "Devis introuvable." };

  // Les autres devis du lead perdent leur acceptation (variantes non retenues),
  // sauf commande supplémentaire.
  if (!opts.cumuler)
    await db
      .update(devis)
      .set({ accepteAt: null, statut: "Non retenu" })
      .where(
        and(eq(devis.leadId, leadId), ne(devis.id, devisId), isNotNull(devis.accepteAt)),
      );
  await db
    .update(devis)
    .set({ accepteAt: new Date(), statut: "Accepté" })
    .where(eq(devis.id, devisId));

  // Le lead prend les montants du (des) devis signé(s).
  await recalculerMontantsSignes(leadId);

  return { ok: true as const, error: null };
}

// À la signature : si le lead n'a qu'UN devis et aucun accepté, on l'accepte
// automatiquement (cas courant). Plusieurs devis → l'ADV choisit sur la fiche.
export async function autoAccepterDevisSiUnique(leadId: string) {
  const rows = await db
    .select({ id: devis.id, accepteAt: devis.accepteAt })
    .from(devis)
    .where(eq(devis.leadId, leadId));
  if (rows.some((r) => r.accepteAt)) return;
  if (rows.length === 1) await accepterDevis(leadId, rows[0].id);
}
