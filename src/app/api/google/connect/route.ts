import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { currentProfile } from "@/lib/current-user";
import { COOKIE_ETAT, SCOPES_GOOGLE, oauthGoogle, origineRequete, redirectGoogle } from "@/lib/google-oauth";

export const dynamic = "force-dynamic";

// « Connecter ma boîte Google » : redirige le membre connecté vers Google.
export async function GET(req: Request) {
  const origine = origineRequete(req);
  const moi = await currentProfile();
  if (!moi) return NextResponse.redirect(`${origine}/login`);
  // ?boite=offre : boîte partagée des emails automatiques (admin uniquement).
  const offre = new URL(req.url).searchParams.get("boite") === "offre";
  if (offre && moi.role !== "admin") return NextResponse.redirect(`${origine}/reglages/google?erreur=admin`);
  const client = oauthGoogle(redirectGoogle(origine));
  if (!client) return NextResponse.redirect(`${origine}/reglages/google?erreur=oauth`);
  const etat = randomBytes(24).toString("base64url");
  const url = client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent select_account",
    include_granted_scopes: true,
    scope: SCOPES_GOOGLE,
    state: etat,
    hd: "pergolab.fr",
    ...(offre ? { login_hint: "offre@pergolab.fr" } : {}),
  });
  const res = NextResponse.redirect(url);
  res.cookies.set(COOKIE_ETAT, `${etat}.${moi.id}${offre ? ".offre" : ""}`, {
    httpOnly: true,
    secure: origine.startsWith("https"),
    sameSite: "lax",
    path: "/api/google",
    maxAge: 600,
  });
  return res;
}
