import { cache } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { profiles } from "@/db/schema";
import { createClient } from "@/lib/supabase/server";

export type CurrentProfile = { id: string; email: string; role: string };

// Profil du connecté (rôle "admin" ou "membre"), ou null si : pas de session,
// pas de ligne `profiles`, ou compte désactivé (`actif = false`, membre parti).
// Mis en cache pour la durée de la requête (plusieurs appels = une requête DB).
export const currentProfile = cache(async (): Promise<CurrentProfile | null> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const [p] = await db
    .select({ id: profiles.id, email: profiles.email, role: profiles.role, actif: profiles.actif })
    .from(profiles)
    .where(eq(profiles.id, user.id))
    .limit(1);

  // Sans profil ou désactivé : AUCUN accès (avant : membre par défaut).
  if (!p || !p.actif) return null;
  return { id: p.id, email: p.email, role: p.role };
});

// Id du profil connecté ET actif, ou null.
export async function currentUserId(): Promise<string | null> {
  return (await currentProfile())?.id ?? null;
}

// L'admin voit les chiffres sensibles (CA global, marge, trésorerie, perf ADV).
export async function isAdmin(): Promise<boolean> {
  const p = await currentProfile();
  return p?.role === "admin";
}

export class AccesRefuse extends Error {
  constructor(message = "Accès refusé : reconnectez-vous.") {
    super(message);
    this.name = "AccesRefuse";
  }
}

/**
 * GARDE à appeler en tête de CHAQUE server action et page privée : une server
 * action est un point d'entrée HTTP public, le proxy ne suffit pas (un trou dans
 * son filtre = toutes les actions ouvertes). Lève une erreur sinon.
 */
export async function exigerUtilisateur(): Promise<CurrentProfile> {
  const p = await currentProfile();
  if (!p) throw new AccesRefuse();
  return p;
}

/** Comme `exigerUtilisateur`, réservé aux admins. */
export async function exigerAdmin(): Promise<CurrentProfile> {
  const p = await exigerUtilisateur();
  if (p.role !== "admin") throw new AccesRefuse("Réservé à l'administrateur.");
  return p;
}
