import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    // Toutes les routes sauf les fichiers statiques, l'optimisation d'images et
    // les images de /public — À LA RACINE seulement (`[^/]+`) : avant, tout chemin
    // finissant par .png (ex. /leads/x.png, qui sert la fiche) échappait au proxy.
    "/((?!_next/static|_next/image|favicon.ico|[^/]+\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
