import { NextResponse, type NextRequest } from "next/server";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { validationsChantier } from "@/db/schema";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { synchroniserSignature } from "@/lib/signature-docage";
import { escapeHtml } from "@/lib/gmail";

// Retour de la signature INTÉGRÉE (iframe Docage dans l'espace client) : Docage
// redirige ICI l'iframe après « Signer » ou « Refuser »
// (`SignResultRedirectUrl` = /espace/signature-retour?v=<validation>&statut=Signed|Refused).
// Public (sous /espace) : ne révèle rien, n'agit que sur une signature intégrée
// EN COURS, et ne fait que RELIRE le statut chez Docage (comme le webhook).
// Puis recharge la page parente (l'espace client) qui affiche le résultat.

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function page(titre: string, texte: string, retour: "ok" | "refus" | "attente") {
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><title>${escapeHtml(titre)}</title></head>
<body style="font-family:Arial,Helvetica,sans-serif;color:#1f2937;display:flex;align-items:center;justify-content:center;min-height:90vh;margin:0;background:#f8fafc">
<div style="max-width:440px;text-align:center;padding:24px">
<p style="font-size:20px;font-weight:bold;color:#1e3a2f;margin:0 0 8px">${escapeHtml(titre)}</p>
<p style="font-size:15px;line-height:1.5;margin:0">${escapeHtml(texte)}</p>
</div>
<script>
(function(){try{if("${retour}"!=="attente"&&window.top&&window.top!==window){var u=new URL(window.top.location.href);u.searchParams.set("signature","${retour}");u.hash="signature";window.top.location.replace(u.toString());}}catch(e){}})();
</script></body></html>`;
}

export async function GET(req: NextRequest) {
  const v = req.nextUrl.searchParams.get("v") ?? "";
  const refus = /refus/i.test(req.nextUrl.searchParams.get("statut") ?? "");
  const html = (titre: string, texte: string, retour: "ok" | "refus" | "attente") =>
    new NextResponse(page(titre, texte, retour), {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" },
    });

  let trouve = false;
  if (UUID.test(v)) {
    const [val] = await db
      .select({ id: validationsChantier.id, docageStatut: validationsChantier.docageStatut })
      .from(validationsChantier)
      .where(and(eq(validationsChantier.id, v), isNotNull(validationsChantier.docageMemberId)))
      .limit(1);
    trouve = !!val;
    const sb = supabaseAdmin();
    if (val && val.docageStatut === "en_cours" && sb) {
      // Docage passe « Done » quelques secondes après la signature : on relit un peu.
      for (let i = 0; i < 5; i++) {
        try {
          const r = await synchroniserSignature(val.id, sb, null);
          if (r.ok && r.statut && r.statut !== "en_cours" && r.statut !== "brouillon" && r.statut !== "inconnu") break;
        } catch (e) {
          console.error("[signature-retour] synchronisation", e);
          break;
        }
        await pause(1500);
      }
    }
  }

  if (!trouve)
    return html("Espace client Pergolab", "Revenez à votre espace client avec le lien reçu par email.", "attente");
  if (refus)
    return html(
      "Signature refusée",
      "Votre refus a bien été transmis à votre conseiller, qui va revenir vers vous. Vous pouvez fermer cette fenêtre.",
      "refus",
    );
  return html(
    "Merci, votre schéma est signé",
    "Votre signature est enregistrée. Le document signé apparaît dans votre espace client dans quelques instants.",
    "ok",
  );
}
