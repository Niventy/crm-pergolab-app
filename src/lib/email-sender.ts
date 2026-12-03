import { asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { comptesGoogle, profiles } from "@/db/schema";

// Boîte Gmail (et Agenda / Drive) à utiliser selon l'utilisateur. SERVEUR UNIQUEMENT.
// Source principale : les boîtes connectées depuis Réglages → Boîtes Google
// (table comptes_google, une par membre). Secours : GOOGLE_SENDERS / GOOGLE_SENDER
// (variables Vercel historiques).

export type SenderAccount = { from: string; refreshToken: string };
export type SenderEntry = { label: string; from: string; refreshToken: string };

const expediteur = (nom: string | null, email: string) =>
  nom?.trim() ? `${nom.trim().replace(/[<>"]/g, "")} <${email}>` : email;

type EnvSender = { login: string; from: string; refreshToken: string };
function sendersEnv(): EnvSender[] {
  const raw = process.env.GOOGLE_SENDERS;
  if (raw) {
    try {
      const list = JSON.parse(raw) as EnvSender[];
      const ok = list.filter((s) => s?.from && s?.refreshToken);
      if (ok.length) return ok;
    } catch {
      // JSON invalide → repli sur l'expéditeur unique.
    }
  }
  const from = process.env.GOOGLE_SENDER;
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;
  return from && refreshToken ? [{ login: "", from, refreshToken }] : [];
}

async function comptesConnectes() {
  try {
    return await db
      .select({
        email: comptesGoogle.email,
        nom: comptesGoogle.nom,
        refreshToken: comptesGoogle.refreshToken,
        login: profiles.email,
      })
      .from(comptesGoogle)
      .innerJoin(profiles, eq(profiles.id, comptesGoogle.userId))
      .orderBy(asc(comptesGoogle.connecteAt));
  } catch (e) {
    console.error("[email-sender] lecture comptes_google", e);
    return [];
  }
}

// `userEmail` = email de connexion au CRM. Connu mais sans boîte : null (on
// n'envoie JAMAIS au nom de quelqu'un d'autre). Sans `userEmail` : 1ʳᵉ boîte.
export async function resolveSender(userEmail?: string | null): Promise<SenderAccount | null> {
  const comptes = await comptesConnectes();
  const env = sendersEnv();
  if (userEmail) {
    const e = userEmail.trim().toLowerCase();
    const c = comptes.find((x) => x.login?.toLowerCase() === e || x.email.toLowerCase() === e);
    if (c) return { from: expediteur(c.nom, c.email), refreshToken: c.refreshToken };
    const m = env.find((s) => s.login?.trim().toLowerCase() === e);
    return m ? { from: m.from, refreshToken: m.refreshToken } : null;
  }
  const c = comptes[0];
  if (c) return { from: expediteur(c.nom, c.email), refreshToken: c.refreshToken };
  const s = env[0];
  return s ? { from: s.from, refreshToken: s.refreshToken } : null;
}

// Toutes les boîtes (lecture des emails d'un contact dans toutes les boîtes).
export async function allSenders(): Promise<SenderEntry[]> {
  const comptes = await comptesConnectes();
  const vus = new Set(comptes.map((c) => c.email.toLowerCase()));
  // Membres ayant connecté leur boîte : leur ancienne entrée GOOGLE_SENDERS (jeton
  // souvent révoqué → « invalid_grant » à chaque lecture) est ignorée.
  const logins = new Set(comptes.map((c) => c.login?.toLowerCase()).filter(Boolean));
  const env = sendersEnv().filter((s) => {
    const m = s.from.match(/<([^>]+)>/)?.[1] ?? s.from;
    return !vus.has(m.trim().toLowerCase()) && !logins.has(s.login?.trim().toLowerCase());
  });
  return [
    ...comptes.map((c) => ({ label: c.email, from: expediteur(c.nom, c.email), refreshToken: c.refreshToken })),
    ...env.map((s) => ({ label: s.login || s.from, from: s.from, refreshToken: s.refreshToken })),
  ];
}

// Adresse email seule d'un « Nom <email> ».
export const adresseDe = (from: string) => (from.match(/<([^>]+)>/)?.[1] ?? from).trim();

// Au moins une boîte utilisable (OAuth configuré + un compte).
export async function gmailDisponible(): Promise<boolean> {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) return false;
  const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(comptesGoogle).catch(() => [{ n: 0 }]);
  return (n?.n ?? 0) > 0 || sendersEnv().length > 0;
}
