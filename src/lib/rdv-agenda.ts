// Synchronisation du RDV d'un lead avec Google Agenda (sens unique CRM → Google).
// Partagée par la page Modifier, l'action « RDV fixé », « RDV à reprogrammer » et
// le passage en perdu. Silencieuse en cas d'échec (scope absent, compte non configuré…).
//
// L'évènement vit dans l'agenda de l'ADV qui a fixé le RDV ; un collègue peut le
// modifier / l'annuler : on cherche l'agenda qui le contient (le sien d'abord).
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { leads } from "@/db/schema";
import { createClient } from "@/lib/supabase/server";
import { allSenders, resolveSender } from "@/lib/email-sender";
import { deleteCalendarEvent, upsertCalendarEvent, type CalEvent } from "@/lib/google-calendar";
import { todayParis } from "@/lib/format";

// Heure de fin = +1h (bornée à 23:59 pour rester le même jour).
export function endHeure(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  if (Number.isNaN(h)) return hhmm;
  if (h >= 23) return "23:59";
  return `${String(h + 1).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

// Boîte Google de la personne connectée (null : pas de boîte connectée).
async function monCompte(): Promise<string | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return (await resolveSender(user?.email))?.refreshToken ?? null;
}

// Refresh tokens à essayer pour retrouver un évènement : le mien, puis les autres.
async function comptesAEssayer(mien: string | null): Promise<string[]> {
  const autres = (await allSenders()).map((s) => s.refreshToken);
  return [...new Set([...(mien ? [mien] : []), ...autres])];
}

type LeadRdv = typeof leads.$inferSelect;

function evenement(lead: LeadRdv, leadId: string): CalEvent {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
  const appel = lead.rdvType === "telephone";
  const summary = appel ? `Appel ${lead.nom} — Pergolab` : `RDV ${lead.nom} — Pergolab`;
  const description = [
    lead.typeProjet ? `Projet : ${lead.typeProjet}` : null,
    lead.telephone ? `Tél : ${lead.telephone}` : null,
    `Fiche : ${appUrl}/leads/${leadId}`,
  ]
    .filter(Boolean)
    .join("\n");
  const location = appel
    ? undefined
    : (lead.adressePose ??
      ([lead.adresse, [lead.codePostal, lead.ville].filter(Boolean).join(" ")]
        .filter(Boolean)
        .join(", ") ||
        undefined));
  return lead.rdvHeure
    ? {
        summary,
        description,
        location,
        startISO: `${lead.rdvDate}T${lead.rdvHeure}:00`,
        endISO: `${lead.rdvDate}T${endHeure(lead.rdvHeure)}:00`,
        attendeeEmail: lead.email,
      }
    : { summary, description, location, allDayDate: lead.rdvDate!, attendeeEmail: lead.email };
}

// Supprime l'évènement lié (annulation envoyée au client) et le détache de la fiche.
// `seulementAVenir` : un RDV passé reste dans l'agenda (historique), simplement détaché.
export async function annulerRdvAgenda(
  leadId: string,
  opts: { seulementAVenir?: boolean } = {},
): Promise<{ annule: boolean }> {
  try {
    const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
    const eventId = lead?.rdvEventId;
    if (!lead || !eventId) return { annule: false };
    const aVenir = !!lead.rdvDate && lead.rdvDate >= todayParis();
    if (opts.seulementAVenir && !aVenir) return { annule: false };

    let annule = false;
    if (aVenir) {
      for (const token of await comptesAEssayer(await monCompte())) {
        const st = await deleteCalendarEvent(token, eventId, true);
        if ((st >= 200 && st < 300) || st === 410) {
          annule = true;
          break;
        }
      }
    }
    await db.update(leads).set({ rdvEventId: null }).where(eq(leads.id, leadId));
    return { annule };
  } catch (e) {
    console.error("Annulation Google Agenda échouée:", e);
    return { annule: false };
  }
}

export async function syncRdvAgenda(leadId: string): Promise<{ synced: boolean }> {
  try {
    const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
    if (!lead) return { synced: false };

    // Fiche perdue ou RDV retiré : plus d'évènement à venir dans l'agenda.
    if (lead.statut === "perdue" || !lead.rdvDate) {
      if (lead.rdvEventId) await annulerRdvAgenda(leadId, { seulementAVenir: lead.statut === "perdue" });
      return { synced: true };
    }

    const mien = await monCompte();
    const ev = evenement(lead, leadId);
    const existant = lead.rdvEventId ?? null;

    // 1. Mise à jour de l'évènement existant, dans l'agenda qui le contient.
    if (existant) {
      for (const token of await comptesAEssayer(mien)) {
        const r = await upsertCalendarEvent(token, existant, ev, true);
        if (r.id) return { synced: true };
        // 404 / 410 : pas dans cet agenda (ou supprimé) → agenda suivant ; 401 : boîte morte.
        if (r.status !== 404 && r.status !== 410 && r.status !== 401) {
          console.error("Sync Google Agenda échouée:", r.error);
          return { synced: false };
        }
      }
    }

    // 2. Pas d'évènement (ou introuvable / supprimé dans Google) : création dans MON agenda.
    if (!mien) return { synced: false };
    const r = await upsertCalendarEvent(mien, null, ev, true);
    if (!r.id) {
      console.error("Création Google Agenda échouée:", r.error);
      return { synced: false };
    }
    await db.update(leads).set({ rdvEventId: r.id }).where(eq(leads.id, leadId));
    return { synced: true };
  } catch (e) {
    console.error("Sync Google Agenda échouée:", e);
    return { synced: false };
  }
}
