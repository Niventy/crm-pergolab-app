import { asc, eq } from "drizzle-orm";
import { Mail } from "lucide-react";
import { db } from "@/db";
import { comptesGoogle, profiles } from "@/db/schema";
import { currentProfile } from "@/lib/current-user";
import { formatHorodatage } from "@/lib/format";
import { ReglagesNav } from "../reglages-nav";
import { GoogleClient, type LigneGoogle } from "./google-client";
import { BienvenueClient } from "./bienvenue-client";
import { EXEMPLE_FORM, SUJET_BIENVENUE, bienvenueActif, getBoiteOffre, htmlBienvenue } from "@/lib/email-bienvenue";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, string> = {
  oauth: "Connexion Google non configurée sur le serveur (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).",
  etat: "La connexion a expiré ou a été ouverte dans un autre onglet : recommence.",
  sans_refresh: "Google n'a pas donné d'accès durable : recommence la connexion.",
  identite: "Impossible de vérifier l'adresse Google : recommence.",
  droits: "Coche toutes les autorisations demandées (envoi d'emails notamment), puis recommence.",
  echange: "Google a refusé la connexion : recommence dans quelques instants.",
  access_denied: "Connexion annulée.",
  admin: "Réservé à l'admin.",
};

// Ouverte à toute l'équipe : chacun connecte SA boîte Google (envoi des devis,
// emails de l'espace client, Agenda, dépôt des schémas dans le Drive).
export default async function ReglagesGooglePage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; erreur?: string }>;
}) {
  const sp = await searchParams;
  const moi = await currentProfile();
  const rows = await db
    .select({
      userId: profiles.id,
      login: profiles.email,
      nomCrm: profiles.nom,
      email: comptesGoogle.email,
      scopes: comptesGoogle.scopes,
      connecteAt: comptesGoogle.connecteAt,
    })
    .from(profiles)
    .leftJoin(comptesGoogle, eq(comptesGoogle.userId, profiles.id))
    .where(eq(profiles.actif, true))
    .orderBy(asc(profiles.nom));
  const lignes: LigneGoogle[] = rows.map((r) => ({
    userId: r.userId,
    membre: r.nomCrm || r.login || "—",
    login: r.login,
    email: r.email,
    connecteLe: r.connecteAt ? formatHorodatage(r.connecteAt) : null,
    agenda: !!r.scopes?.includes("calendar"),
    drive: !!r.scopes?.includes("auth/drive"),
    moi: r.userId === moi?.id,
  }));
  const oauth = !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET;
  const [boiteOffre, actifBienvenue] = await Promise.all([getBoiteOffre(), bienvenueActif()]);

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 space-y-5 px-6 py-6 pb-28">
      <ReglagesNav />
      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-xl bg-brand text-brand-foreground">
          <Mail className="size-5" />
        </span>
        <div>
          <h1 className="text-display text-2xl">Boîtes Google</h1>
          <p className="text-sm text-muted-foreground">
            Chacun connecte sa boîte @pergolab.fr : les devis, les emails de l&apos;espace client et
            les schémas à signer partent de SA boîte, ses RDV vont dans SON agenda.
          </p>
        </div>
      </div>
      {sp.ok ? (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Boîte <b>{sp.ok}</b> connectée.
        </p>
      ) : null}
      {sp.erreur ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {MESSAGES[sp.erreur] ?? `Connexion impossible (${sp.erreur}).`}
        </p>
      ) : null}
      <GoogleClient lignes={lignes} oauth={oauth} admin={moi?.role === "admin"} />
      <BienvenueClient
        boite={
          boiteOffre ? { email: boiteOffre.email, connecteLe: formatHorodatage(new Date(boiteOffre.connecteAt)) } : null
        }
        actif={actifBienvenue}
        admin={moi?.role === "admin"}
        oauth={oauth}
        sujet={SUJET_BIENVENUE}
        html={htmlBienvenue(EXEMPLE_FORM)}
      />
    </main>
  );
}
