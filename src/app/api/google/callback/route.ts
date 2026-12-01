import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { comptesGoogle, parametres } from "@/db/schema";
import { CLE_BOITE_OFFRE, type BoiteOffre } from "@/lib/email-bienvenue";
import { currentProfile } from "@/lib/current-user";
import { COOKIE_ETAT, oauthGoogle, origineRequete, redirectGoogle } from "@/lib/google-oauth";

export const dynamic = "force-dynamic";

// Retour de Google : échange le code contre un refresh token, enregistré pour
// le membre connecté (une boîte par membre, remplacée à chaque reconnexion).
export async function GET(req: NextRequest) {
  const origine = origineRequete(req);
  const retour = (q: string) => {
    const r = NextResponse.redirect(`${origine}/reglages/google?${q}`);
    r.cookies.delete({ name: COOKIE_ETAT, path: "/api/google" });
    return r;
  };
  const moi = await currentProfile();
  if (!moi) return NextResponse.redirect(`${origine}/login`);
  const p = req.nextUrl.searchParams;
  if (p.get("error")) return retour(`erreur=${encodeURIComponent(p.get("error") ?? "refus")}`);
  const [etat, userId, mode] = (req.cookies.get(COOKIE_ETAT)?.value ?? "").split(".");
  if (!etat || etat !== p.get("state") || userId !== moi.id) return retour("erreur=etat");
  const code = p.get("code");
  const client = oauthGoogle(redirectGoogle(origine));
  if (!code || !client) return retour("erreur=oauth");

  try {
    const { tokens } = await client.getToken(code);
    if (!tokens.refresh_token) return retour("erreur=sans_refresh");
    if (!tokens.id_token) return retour("erreur=identite");
    const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: process.env.GOOGLE_CLIENT_ID?.trim() });
    const info = ticket.getPayload();
    const email = info?.email?.toLowerCase();
    if (!email || !info?.email_verified) return retour("erreur=identite");
    const scopes = tokens.scope ?? "";
    if (!scopes.includes("gmail.send")) return retour("erreur=droits");
    if (mode === "offre") {
      if (moi.role !== "admin") return retour("erreur=admin");
      const valeur: BoiteOffre = {
        email,
        nom: info.name ?? null,
        refreshToken: tokens.refresh_token,
        scopes,
        connecteAt: new Date().toISOString(),
      };
      await db
        .insert(parametres)
        .values({ cle: CLE_BOITE_OFFRE, valeur, updatedBy: moi.id })
        .onConflictDoUpdate({ target: parametres.cle, set: { valeur, updatedAt: new Date(), updatedBy: moi.id } });
      return retour(`ok=${encodeURIComponent(email)}`);
    }
    await db
      .insert(comptesGoogle)
      .values({ userId: moi.id, email, nom: info.name ?? null, refreshToken: tokens.refresh_token, scopes })
      .onConflictDoUpdate({
        target: comptesGoogle.userId,
        set: { email, nom: info.name ?? null, refreshToken: tokens.refresh_token, scopes, connecteAt: new Date() },
      });
    return retour(`ok=${encodeURIComponent(email)}`);
  } catch (e) {
    console.error("[google] callback", e);
    return retour("erreur=echange");
  }
}
