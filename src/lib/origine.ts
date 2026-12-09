// Contrôle d'origine des POST publics (espace client) : une requête venant d'un
// AUTRE site est refusée. En-tête absent = accepté (le jeton dans l'URL reste la
// preuve d'accès) ; « null » ou illisible (iframe sandbox…) = refusé, sans 500.
export function origineEtrangere(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host !== req.headers.get("host");
  } catch {
    return true;
  }
}
