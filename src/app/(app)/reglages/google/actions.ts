"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { comptesGoogle } from "@/db/schema";
import { currentProfile } from "@/lib/current-user";
import { jetonAcces } from "@/lib/google-oauth";
import { adresseDe, resolveSender } from "@/lib/email-sender";
import { envoyerGmail } from "@/lib/gmail";

// Déconnecter une boîte : la sienne, ou n'importe laquelle pour un admin.
export async function deconnecterGoogle(userId: string) {
  const moi = await currentProfile();
  if (!moi) return { ok: false as const, error: "Non connecté." };
  if (moi.id !== userId && moi.role !== "admin") return { ok: false as const, error: "Réservé à l'admin." };
  const [c] = await db.select().from(comptesGoogle).where(eq(comptesGoogle.userId, userId)).limit(1);
  if (c) {
    // Révoque aussi côté Google (best effort).
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(c.refreshToken)}`, {
      method: "POST",
    }).catch(() => null);
    await db.delete(comptesGoogle).where(eq(comptesGoogle.userId, userId));
  }
  revalidatePath("/reglages/google");
  return { ok: true as const, error: null };
}

// Test : s'envoie un email à soi-même depuis sa boîte connectée.
export async function testerGoogle() {
  const moi = await currentProfile();
  if (!moi) return { ok: false as const, error: "Non connecté." };
  const compte = await resolveSender(moi.email);
  if (!compte) return { ok: false as const, error: "Aucune boîte connectée pour ton compte." };
  if (!(await jetonAcces(compte.refreshToken)))
    return { ok: false as const, error: "Google refuse l'accès : reconnecte ta boîte." };
  const to = adresseDe(compte.from);
  const r = await envoyerGmail({
    account: compte,
    to,
    subject: "Test CRM Pergolab — ta boîte est bien connectée",
    html: `<p style="font-family:Arial,sans-serif">Ta boîte <b>${to}</b> envoie bien les emails du CRM (devis, espace client, schémas à signer).</p>`,
  });
  return r.ok ? { ok: true as const, error: null, to } : { ok: false as const, error: r.error };
}
