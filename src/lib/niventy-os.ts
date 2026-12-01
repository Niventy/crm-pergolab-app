import { after } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { leads } from "@/db/schema";

// Signale à Niventy OS (l'outil de l'agence qui reçoit les leads Meta) qu'un
// prospect est devenu client. L'OS met son statut à « gagné », et son scénario
// « Remonter le lead à Meta » l'envoie à la Conversions API : Meta apprend quels
// profils signent et cible mieux (Gestionnaire de prospects, prospects de conversion).
//
// Variables (Vercel) : NIVENTY_OS_STATUT_URL = https://…/api/leads/statut/<clientId>,
// NIVENTY_OS_STATUT_TOKEN = jeton fourni par l'OS. Absentes → rien n'est envoyé.
// L'OS est idempotent (statut déjà « gagné » → rien) : appeler plusieurs fois est sans effet.
// Envoi après la réponse (`after`) : une panne de l'OS ne bloque jamais l'ADV.
export function signalerSignatureOs(leadId: string) {
  const url = process.env.NIVENTY_OS_STATUT_URL?.trim();
  const token = process.env.NIVENTY_OS_STATUT_TOKEN?.trim();
  if (!url || !token) return;
  after(async () => {
    try {
      const [l] = await db
        .select({ email: leads.email, telephone: leads.telephone, source: leads.source })
        .from(leads)
        .where(eq(leads.id, leadId))
        .limit(1);
      if (!l || (!l.email && !l.telephone) || l.source === "test") return;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ statut: "gagne", email: l.email, telephone: l.telephone }),
        signal: AbortSignal.timeout(10_000),
      });
      // 404 = lead inconnu de l'OS (saisi à la main, reçu avant l'OS) : normal.
      if (!res.ok && res.status !== 404) {
        console.error(`[niventy-os] statut ${res.status} pour le lead ${leadId} : ${(await res.text()).slice(0, 200)}`);
      }
    } catch (e) {
      console.error(`[niventy-os] échec pour le lead ${leadId}`, e);
    }
  });
}
