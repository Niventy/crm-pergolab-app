import type { NextConfig } from "next";

// En-têtes de sécurité (audit du 09/12/2026). Le CRM et l'espace client ne
// doivent JAMAIS s'afficher dans le cadre d'un autre site (clickjacking : faire
// cliquer « Envoyer », « Supprimer »… à l'insu de l'utilisateur), SAUF la page
// de retour de signature, chargée dans l'iframe Docage de l'espace client.
const communs = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Accès au serveur de dev depuis une autre machine du réseau local (sinon
  // Next bloque les ressources /_next/* en cross-origin → page non interactive).
  allowedDevOrigins: ["192.168.1.210", "localhost"],
  experimental: {
    // Upload de documents (factures, plans…) via Server Actions.
    serverActions: { bodySizeLimit: "25mb" },
  },
  async headers() {
    return [
      {
        source: "/((?!espace/signature-retour).*)",
        headers: [
          ...communs,
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
      {
        source: "/espace/signature-retour",
        headers: [
          ...communs,
          { key: "Content-Security-Policy", value: "frame-ancestors 'self' https://app.docage.com" },
        ],
      },
    ];
  },
};

export default nextConfig;
