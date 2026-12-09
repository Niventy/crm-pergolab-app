"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { profiles } from "@/db/schema";

export type LoginState = { error: string | null };

export async function login(
  _prevState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    return { error: "Email et mot de passe requis." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    return { error: "Identifiants invalides." };
  }

  // Compte sans profil ou désactivé (membre parti) : pas d'accès au CRM.
  const { data } = await supabase.auth.getUser();
  const [p] = data.user
    ? await db.select({ actif: profiles.actif }).from(profiles).where(eq(profiles.id, data.user.id)).limit(1)
    : [];
  if (!p?.actif) {
    await supabase.auth.signOut();
    return { error: "Ce compte n'a pas accès au CRM. Contactez l'administrateur." };
  }

  revalidatePath("/", "layout");
  redirect("/");
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  revalidatePath("/", "layout");
  redirect("/login");
}
