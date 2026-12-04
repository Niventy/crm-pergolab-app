import { timingSafeEqual } from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { inArray } from "drizzle-orm";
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

// Forme du corps non documentée (PayloadVersion 2) : on relève tous les GUID
// présents, à n'importe quelle profondeur, puis on garde celui d'un parcours connu.
function guids(corps: unknown, out = new Set<string>(), prof = 0): Set<string> {
  if (prof > 6 || corps == null) return out;
  if (typeof corps === "string") {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(corps)) out.add(corps.toLowerCase());
  } else if (Array.isArray(corps)) for (const v of corps) guids(v, out, prof + 1);
  else if (typeof corps === "object") for (const v of Object.values(corps)) guids(v, out, prof + 1);
  return out;
}

export async function POST(req: NextRequest) {
  if (!jetonValide(req.nextUrl.searchParams.get("token")))
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const corps = await req.json().catch(() => null);
  const ids = [...guids(corps)];
  if (!ids.length) return NextResponse.json({ ok: true, ignore: "sans identifiant" });

  const [v] = await db
    .select({ id: validationsChantier.id })
    .from(validationsChantier)
    .where(inArray(validationsChantier.docageTransactionId, ids))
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
