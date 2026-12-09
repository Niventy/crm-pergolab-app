import { NextResponse, after } from "next/server";
import { and, count, desc, eq, gt, isNull, like, lt, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { accesClient, echanges, leads, stages } from "@/db/schema";
import { assurerLienAcces, DELAI_RENVOI_MS, envoyerLienAcces, PREFIXE_DEMANDE } from "@/lib/espace-client-email";

const MAX_ENVOIS_JOUR = 5; // par fiche, sur 24 h glissantes
const MAX_ENVOIS_HEURE = 30; // toutes fiches confondues
import { emailDisponible } from "@/lib/espace-client-config";
import { urlPubliqueConfiguree } from "@/lib/url-publique";
import { origineEtrangere } from "@/lib/origine";

// Page de connexion de l'espace client : le client saisit son email ; s'il a un
// projet SIGNÉ (fiche client non supprimée), on lui envoie son lien d'accès par
// email. Réponse IDENTIQUE dans tous les cas (on ne révèle pas si l'adresse est
// cliente). Anti-rafale : un envoi par fiche toutes les 2 minutes.
export async function POST(req: Request) {
  const reponse = NextResponse.json({ ok: true });
  const ici = new URL(req.url);
  if (origineEtrangere(req))
    return NextResponse.json({ ok: false }, { status: 403 });

  let email = "";
  try {
    const b = (await req.json()) as { email?: unknown };
    email = typeof b.email === "string" ? b.email.trim().toLowerCase().slice(0, 200) : "";
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ ok: false }, { status: 400 });

  // Recherche ET envoi APRÈS la réponse : même temps de réponse que l'adresse
  // soit cliente ou non.
  if (!(await emailDisponible())) return reponse; // envoi pas encore configuré : rien à faire
  after(async () => {
    const fiches = await db
      .select({ id: leads.id })
      .from(leads)
      .leftJoin(stages, eq(stages.id, leads.stageId))
      .where(
        and(
          sql`lower(trim(${leads.email})) = ${email}`,
          isNull(leads.deletedAt),
          or(eq(leads.statut, "gagnee"), eq(stages.cycle, 3)),
        ),
      )
      .orderBy(desc(leads.createdAt))
      .limit(3);

    // Plafond GLOBAL (toutes fiches) : protège les boîtes Gmail de l'équipe
    // (quota d'envoi, réputation) contre un robot qui enchaîne les adresses.
    const [{ n: dernieresHeure }] = await db
      .select({ n: count() })
      .from(echanges)
      .where(and(eq(echanges.type, "espace_client"), like(echanges.contenu, `${PREFIXE_DEMANDE}%`), gt(echanges.date, sql`now() - interval '1 hour'`)));
    if (dernieresHeure >= MAX_ENVOIS_HEURE) return;

    for (const f of fiches) {
      // Plafond par fiche : 5 envois / 24 h.
      const [{ n: jour }] = await db
        .select({ n: count() })
        .from(echanges)
        .where(and(eq(echanges.leadId, f.id), eq(echanges.type, "espace_client"), like(echanges.contenu, `${PREFIXE_DEMANDE}%`), gt(echanges.date, sql`now() - interval '24 hours'`)));
      if (jour >= MAX_ENVOIS_JOUR) continue;
      // Réservation ATOMIQUE du créneau (2 min) AVANT l'envoi : des requêtes
      // simultanées ne passent plus toutes le contrôle (une seule gagne).
      const acces = await assurerLienAcces(f.id, null);
      const [reserve] = await db
        .update(accesClient)
        .set({ dernierEnvoiAt: new Date() })
        .where(
          and(
            eq(accesClient.id, acces.id),
            or(isNull(accesClient.dernierEnvoiAt), lt(accesClient.dernierEnvoiAt, new Date(Date.now() - DELAI_RENVOI_MS))),
          ),
        )
        .returning({ id: accesClient.id });
      if (!reserve) continue;
      const r = await envoyerLienAcces({ leadId: f.id, origin: urlPubliqueConfiguree() ?? ici.origin });
      if (!r.ok) console.error("Espace client — envoi du lien impossible :", f.id, r.error);
    }
  });
  return reponse;
}
