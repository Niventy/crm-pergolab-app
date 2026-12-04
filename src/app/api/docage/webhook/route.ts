import { timingSafeEqual } from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { validationsChantier } from "@/db/schema";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { synchroniserSignature } from "@/lib/signature-docage";

export const dynamic = "force-dynamic";

// Webhook Docage « changement de statut d'un parcours ». Docage ne signe pas ses
// appels : l'URL porte notre jeton (?token=DOCAGE_WEBHOOK_SECRET) et le contenu
// reçu n'est qu'un signal — le statut est TOUJOURS relu chez Docage
// (`synchroniserSignature`). Route publique (PUBLIC_PATHS).

function jetonValide(recu: string | null): boolean {
  const attendu = process.env.DOCAGE_WEBHOOK_SECRET;
  if (!attendu || !recu) return false;
  const a = Buffer.from(recu);
  const b = Buffer.from(attendu);
  return a.length === b.length && timingSafeEqual(a, b);
}

function idParcours(corps: unknown): string | null {
  if (!corps || typeof corps !== "object") return null;
  const o = corps as Record<string, unknown>;
  for (const k of ["TransactionId", "transactionId", "Id", "id"]) {
    const v = o[k];
    if (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v)) return v;
  }
  return null;
}

export async function POST(req: NextRequest) {
  if (!jetonValide(req.nextUrl.searchParams.get("token")))
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const corps = await req.json().catch(() => null);
  const id = idParcours(corps);
  if (!id) return NextResponse.json({ ok: true, ignore: "sans identifiant" });

  const [v] = await db
    .select({ id: validationsChantier.id })
    .from(validationsChantier)
    .where(eq(validationsChantier.docageTransactionId, id))
    .limit(1);
  if (!v) return NextResponse.json({ ok: true, ignore: "parcours inconnu" });

  const sb = supabaseAdmin();
  if (!sb) {
    console.error("[docage-webhook] SUPABASE_SERVICE_ROLE_KEY manquante : PDF signé non récupéré");
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  after(async () => {
    try {
      await synchroniserSignature(v.id, sb, null);
    } catch (e) {
      console.error("[docage-webhook] synchronisation", e);
    }
  });
  return NextResponse.json({ ok: true });
}
