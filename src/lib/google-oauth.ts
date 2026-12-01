import { OAuth2Client } from "google-auth-library";

// Connexion OAuth Google d'un membre (Réglages → Boîtes Google). SERVEUR UNIQUEMENT.
// L'application OAuth est « interne » à l'organisation pergolab.fr : seuls les
// comptes @pergolab.fr peuvent se connecter, sans validation Google.
export const SCOPES_GOOGLE = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/calendar.events",
  // Drive complet : déposer le schéma à signer dans le Drive partagé « Schémas signés »
  // (drive.file ne permet pas d'écrire dans un dossier que l'app n'a pas créé).
  "https://www.googleapis.com/auth/drive",
];

export const COOKIE_ETAT = "pl_google_etat";

export function oauthGoogle(redirectUri?: string): OAuth2Client | null {
  const id = process.env.GOOGLE_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!id || !secret) return null;
  return new OAuth2Client(id, secret, redirectUri);
}

export function origineRequete(req: Request): string {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") ?? (host?.startsWith("localhost") ? "http" : "https");
  return host ? `${proto}://${host}` : new URL(req.url).origin;
}

export const redirectGoogle = (origine: string) => `${origine}/api/google/callback`;

// Jeton d'accès frais à partir d'un refresh token (null si révoqué / OAuth absent).
export async function jetonAcces(refreshToken: string): Promise<string | null> {
  const c = oauthGoogle();
  if (!c) return null;
  try {
    c.setCredentials({ refresh_token: refreshToken });
    const at = await c.getAccessToken();
    return (typeof at === "string" ? at : at?.token) ?? null;
  } catch (e) {
    console.error("[google] jeton refusé :", e instanceof Error ? e.message : e);
    return null;
  }
}
