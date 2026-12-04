// Banc d'essai Docage (hors application). Lit .env.local.
//
//   npm run docage:test                       → vérifie les identifiants (aucun envoi)
//   npm run docage:test -- envoyer <email> [mobile] [--email-code] [--pdf fichier.pdf]
//                                             → parcours TEST (IsTest, sans crédit) :
//                                               PDF factice, signature sur la dernière page
//   npm run docage:test -- statut <transactionId>
//   npm run docage:test -- detail <transactionId>
//   npm run docage:test -- telecharger <transactionId> <fileId>
//                                             → PDF signé + preuve dans ./tmp-docage/
//   npm run docage:test -- annuler <transactionId>
//   npm run docage:test -- webhook https://<domaine>
//                                             → inscrit le webhook Docage vers
//                                               <domaine>/api/docage/webhook?token=DOCAGE_WEBHOOK_SECRET
import { config } from "dotenv";
config({ path: ".env.local" });

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import {
  annulerParcours,
  creerParcoursSignature,
  creerWebhook,
  docageConfigure,
  DocageError,
  docagePing,
  parcoursComplet,
  statutParcours,
  telechargerDocument,
  telechargerPreuve,
} from "../src/lib/docage";

async function pdfFactice(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const f = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText("TEST Docage - Schéma de production (document factice)".normalize("NFD").replace(/[̀-ͯ]/g, ""), {
    x: 50, y: 780, size: 16, font: f,
  });
  page.drawText(`Généré le ${new Date().toISOString()}`.normalize("NFD").replace(/[̀-ͯ]/g, ""), {
    x: 50, y: 750, size: 10, font: f,
  });
  page.drawRectangle({ x: 380, y: 60, width: 170, height: 70, borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 1 });
  page.drawText("Signature du client", { x: 385, y: 135, size: 9, font: f });
  return doc.save();
}

async function main() {
  if (!docageConfigure()) {
    console.error("Manque DOCAGE_API_EMAIL et/ou DOCAGE_API_KEY dans .env.local");
    process.exit(1);
  }
  const [cmd = "ping", ...args] = process.argv.slice(2);

  switch (cmd) {
    case "ping": {
      const u = (await docagePing()) as Record<string, unknown> | null;
      if (!u || Object.keys(u).length === 0) console.log("Authentifié, mais aucun utilisateur pour cet email (vérifie DOCAGE_API_EMAIL).");
      else console.log("OK — identifiants valides :", { id: u.id ?? u.Id, email: u.email ?? u.Email, nom: u.lastName ?? u.LastName });
      break;
    }
    case "envoyer": {
      const email = args[0];
      if (!email) throw new Error("Usage : envoyer <email> [mobile] [--email-code]");
      const mobile = args[1] && !args[1].startsWith("--") ? args[1] : null;
      const iPdf = args.indexOf("--pdf");
      const fichierPdf = iPdf >= 0 ? args[iPdf + 1] : null;
      const ids = await creerParcoursSignature({
        nom: "TEST CRM — schéma de production",
        pdf: fichierPdf ? new Uint8Array(await readFile(fichierPdf)) : await pdfFactice(),
        // PDF du CRM : signature posée sur la balise invisible du cadre.
        ...(fichierPdf ? { page: "TXT", coordonnees: "0, 0, 170, 70" } : {}),
        nomFichier: "schema-test.pdf",
        signataire: { email, prenom: "Test", nom: "Client", mobile },
        modeCode: args.includes("--email-code") || !mobile ? "email" : "sms",
        test: true,
        joursAvantExpiration: 3,
      });
      console.log("Parcours créé et lancé (IsTest) :", ids);
      console.log(`Suivi : npm run docage:test -- statut ${ids.transactionId}`);
      break;
    }
    case "statut":
      console.log(await statutParcours(args[0]));
      break;
    case "detail":
      console.dir(await parcoursComplet(args[0]), { depth: 4 });
      break;
    case "telecharger": {
      const [tId, fId] = args;
      await mkdir("tmp-docage", { recursive: true });
      await writeFile(`tmp-docage/${tId}-signe.pdf`, await telechargerDocument(fId));
      await writeFile(`tmp-docage/${tId}-preuve.pdf`, await telechargerPreuve(tId));
      console.log("Écrits dans tmp-docage/");
      break;
    }
    case "webhook": {
      const base = args[0]?.replace(/\/+$/, "");
      const secret = process.env.DOCAGE_WEBHOOK_SECRET;
      if (!base || !secret) throw new Error("Usage : webhook https://<domaine> (DOCAGE_WEBHOOK_SECRET requis dans .env.local)");
      const id = await creerWebhook(`${base}/api/docage/webhook?token=${encodeURIComponent(secret)}`);
      console.log("Webhook inscrit :", id);
      break;
    }
    case "annuler":
      await annulerParcours(args[0]);
      console.log("Parcours annulé.");
      break;
    default:
      throw new Error(`Commande inconnue : ${cmd}`);
  }
}

main().catch((e) => {
  if (e instanceof DocageError) console.error(e.message, "\n", e.corps);
  else console.error(e);
  process.exit(1);
});
