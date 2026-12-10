"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { documents, echanges, profiles } from "@/db/schema";
import { currentUserId, exigerUtilisateur } from "@/lib/current-user";
import { validationCourante } from "@/lib/chantier-validation-server";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  annulerSignature,
  CATEGORIE_SCHEMA_FABRICANT,
  envoyerEnSignature,
  relancerSignature,
  renvoyerEmailSignature,
  synchroniserSignature,
} from "@/lib/signature-docage";
import { DocageError } from "@/lib/docage";
import { urlPublique } from "@/lib/url-publique";

// Signature électronique du schéma de production (Docage) depuis la fiche.

async function moi() {
  const id = await currentUserId();
  if (!id) return null;
  const [p] = await db
    .select({ id: profiles.id, nom: profiles.nom, email: profiles.email })
    .from(profiles)
    .where(eq(profiles.id, id))
    .limit(1);
  return p ?? null;
}

// Adresse publique du CRM (liens de l'espace client et retour de signature Docage).
async function origine(): Promise<string | null> {
  const h = await headers();
  return urlPublique(h.get("x-forwarded-host") ?? h.get("host"), h.get("x-forwarded-proto"));
}

const TYPES_IMAGE = ["image/png", "image/jpeg"];

/** Dépose le schéma de production envoyé par le fabricant (image PNG / JPG). */
export async function deposerSchemaFabricant(leadId: string, formData: FormData) {
  await exigerUtilisateur();
  const u = await moi();
  if (!u) return { ok: false as const, error: "Non connecté." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false as const, error: "Fichier vide." };
  const mime = file.type || (/\.png$/i.test(file.name) ? "image/png" : "image/jpeg");
  if (!TYPES_IMAGE.includes(mime))
    return { ok: false as const, error: "Image PNG ou JPG attendue (exportez le schéma du fabricant en image)." };
  if (file.size > 15 * 1024 * 1024) return { ok: false as const, error: "Image trop lourde (max 15 Mo)." };
  const ext = mime === "image/png" ? "png" : "jpg";
  const chemin = `${leadId}/${crypto.randomUUID()}-schema-fabricant.${ext}`;
  const sb = await createClient();
  const { error } = await sb.storage.from("documents").upload(chemin, file, { contentType: mime, upsert: false });
  if (error) return { ok: false as const, error: error.message };
  await db.insert(documents).values({
    leadId,
    nom: `Schéma du fabricant — ${file.name}`,
    chemin,
    mime,
    taille: file.size,
    userId: u.id,
    categorie: CATEGORIE_SCHEMA_FABRICANT,
  });
  await db.insert(echanges).values({
    leadId,
    userId: u.id,
    type: "espace_client",
    contenu: `Schéma de production du fabricant déposé par ${u.nom} (${file.name})`,
  });
  revalidatePath(`/leads/${leadId}`);
  return { ok: true as const, error: null };
}

export async function envoyerSignatureDocage(leadId: string, documentsIds: string[] = [], sensLames: string | null = null) {
  await exigerUtilisateur();
  const u = await moi();
  if (!u) return { ok: false as const, error: "Non connecté." };
  const ids = documentsIds.filter((d) => /^[0-9a-f-]{36}$/i.test(d)).slice(0, 30);
  const r = await envoyerEnSignature(leadId, u, await createClient(), { origin: await origine(), documentsIds: ids, sensLames });
  revalidatePath(`/leads/${leadId}`);
  return r;
}

/** Renvoie au client l'email Pergolab de signature (signature dans l'espace client). */
export async function renvoyerEmailSignatureDocage(leadId: string) {
  await exigerUtilisateur();
  const u = await moi();
  if (!u) return { ok: false as const, error: "Non connecté." };
  const o = await origine();
  if (!o) return { ok: false as const, error: "Adresse du CRM inconnue." };
  const r = await renvoyerEmailSignature(leadId, u, o);
  revalidatePath(`/leads/${leadId}`);
  return r;
}

export async function verifierSignatureDocage(leadId: string) {
  await exigerUtilisateur();
  const u = await moi();
  if (!u) return { ok: false as const, error: "Non connecté." };
  const v = await validationCourante(leadId);
  if (!v) return { ok: false as const, error: "Aucun schéma." };
  try {
    // Le client service_role permet de déposer les PDF comme le ferait le webhook ;
    // à défaut, la session de l'utilisateur suffit.
    const r = await synchroniserSignature(v.id, supabaseAdmin() ?? (await createClient()), u.id);
    revalidatePath(`/leads/${leadId}`);
    revalidatePath("/clients", "layout");
    return r;
  } catch (e) {
    console.error("[signature-docage] vérification", e instanceof DocageError ? `${e.message} ${e.corps}` : e);
    return { ok: false as const, error: "Docage ne répond pas : réessayez dans un instant." };
  }
}

export async function relancerSignatureDocage(leadId: string) {
  await exigerUtilisateur();
  const u = await moi();
  if (!u) return { ok: false as const, error: "Non connecté." };
  try {
    const r = await relancerSignature(leadId);
    if (r.ok)
      await db.insert(echanges).values({
        leadId,
        userId: u.id,
        type: "relance",
        contenu: `Relance de signature du schéma envoyée par Docage (${u.nom})`,
      });
    revalidatePath(`/leads/${leadId}`);
    return r;
  } catch {
    return { ok: false as const, error: "Relance refusée par Docage." };
  }
}

/** Annule la signature Docage en cours ; le schéma reste « vérifié » (renvoi possible). */
export async function annulerSignatureDocage(leadId: string) {
  await exigerUtilisateur();
  const u = await moi();
  if (!u) return { ok: false as const, error: "Non connecté." };
  const r = await annulerSignature(leadId);
  if (r.ok)
    await db.insert(echanges).values({
      leadId,
      userId: u.id,
      type: "espace_client",
      contenu: `Signature électronique du schéma annulée par ${u.nom}`,
    });
  revalidatePath(`/leads/${leadId}`);
  return r;
}
