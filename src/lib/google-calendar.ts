// Intégration Google Agenda (Calendar API) en OAuth, par compte ADV.
// Nécessite le scope https://www.googleapis.com/auth/calendar.events dans les
// refresh tokens de GOOGLE_SENDERS (à ajouter lors de la régénération OAuth).

import { jetonAcces } from "@/lib/google-oauth";

const CAL = "https://www.googleapis.com/calendar/v3";

// Jeton d'accès (null si la boîte est déconnectée / révoquée : jamais d'exception,
// sinon le bloc Agenda du Planning restait bloqué sur « Chargement… »).
const accessToken = jetonAcces;

export type CalEvent = {
  summary: string;
  description?: string;
  location?: string;
  // Soit un évènement horaire (startISO/endISO sans offset + fuseau Paris),
  // soit un évènement « journée entière » (allDayDate = « YYYY-MM-DD »).
  startISO?: string;
  endISO?: string;
  allDayDate?: string;
  attendeeEmail?: string | null;
};

// Crée (eventId null) ou met à jour l'évènement RDV dans l'agenda du compte.
// `status` = code HTTP en cas d'échec (404 / 410 : évènement absent de CET agenda
// ou supprimé → l'appelant essaie un autre agenda ou le recrée).
export async function upsertCalendarEvent(
  refreshToken: string,
  eventId: string | null,
  ev: CalEvent,
  invite: boolean,
): Promise<{ id: string | null; status?: number; error?: string }> {
  const token = await accessToken(refreshToken);
  if (!token) return { id: null, status: 401, error: "Auth Agenda échouée." };

  const body: Record<string, unknown> = {
    summary: ev.summary,
    description: ev.description,
    location: ev.location ?? null,
    // Un évènement supprimé à la main dans Google reste « cancelled » : on le rétablit.
    status: "confirmed",
  };
  if (ev.allDayDate) {
    body.start = { date: ev.allDayDate, dateTime: null };
    body.end = { date: ev.allDayDate, dateTime: null };
  } else {
    body.start = { dateTime: ev.startISO, timeZone: "Europe/Paris", date: null };
    body.end = { dateTime: ev.endISO, timeZone: "Europe/Paris", date: null };
  }
  const invited = invite && ev.attendeeEmail;
  if (invited) body.attendees = [{ email: ev.attendeeEmail }];

  const sendUpdates = invited ? "all" : "none";
  const url = eventId
    ? `${CAL}/calendars/primary/events/${encodeURIComponent(eventId)}?sendUpdates=${sendUpdates}`
    : `${CAL}/calendars/primary/events?sendUpdates=${sendUpdates}`;

  const res = await fetch(url, {
    method: eventId ? "PATCH" : "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.text();
    return { id: null, status: res.status, error: `Agenda ${res.status} — ${detail.slice(0, 200)}` };
  }
  const json = (await res.json()) as { id?: string };
  return { id: json.id ?? null };
}

// Supprime l'évènement (le client invité reçoit l'annulation si `prevenir`).
// Renvoie le code HTTP : 2xx / 410 = supprimé · 404 = pas dans CET agenda.
export async function deleteCalendarEvent(
  refreshToken: string,
  eventId: string,
  prevenir = true,
): Promise<number> {
  const token = await accessToken(refreshToken);
  if (!token) return 401;
  const res = await fetch(
    `${CAL}/calendars/primary/events/${encodeURIComponent(eventId)}?sendUpdates=${prevenir ? "all" : "none"}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
  );
  return res.status;
}

export type UpcomingEvent = {
  id: string;
  summary: string;
  start: string; // ISO (horaire) ou « YYYY-MM-DD » (journée)
  allDay: boolean;
  location?: string;
  htmlLink?: string;
};

// Liste les prochains évènements de l'agenda principal du compte.
export async function listUpcomingEvents(
  refreshToken: string,
  timeMinISO: string,
  maxResults = 15,
): Promise<{ ok: boolean; events?: UpcomingEvent[]; error?: string }> {
  const token = await accessToken(refreshToken);
  if (!token) return { ok: false, error: "auth" };

  const params = new URLSearchParams({
    timeMin: timeMinISO,
    maxResults: String(maxResults),
    singleEvents: "true",
    orderBy: "startTime",
  });
  const res = await fetch(`${CAL}/calendars/primary/events?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    if (res.status === 403) return { ok: false, error: "scope" };
    return { ok: false, error: `Agenda ${res.status}` };
  }
  const json = (await res.json()) as {
    items?: {
      id: string;
      summary?: string;
      location?: string;
      htmlLink?: string;
      start?: { dateTime?: string; date?: string };
    }[];
  };
  const events = (json.items ?? []).map((e) => ({
    id: e.id,
    summary: e.summary ?? "(sans titre)",
    start: e.start?.dateTime ?? e.start?.date ?? "",
    allDay: !e.start?.dateTime,
    location: e.location,
    htmlLink: e.htmlLink,
  }));
  return { ok: true, events };
}
