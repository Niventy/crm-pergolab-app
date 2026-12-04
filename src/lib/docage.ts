// Client minimal de l'API Docage (signature électronique du schéma de production).
// SERVEUR UNIQUEMENT : n'importer que depuis du code serveur / scripts.
//
// Doc : https://docapiv2.docage.com (index llms.txt) — base des appels :
// https://api.docage.com. Auth HTTP Basic = email de l'utilisateur Docage + clé
// API (profil › Clé API). Pas de sandbox séparé : un compte « démo » utilise la
// même URL ; `IsTest: true` sur un parcours évite de consommer des crédits.
//
// Points NON garantis par la doc (à confirmer avec les tests) : corps de réponse
// de CreateFullTransaction (on fournit donc NOS identifiants), numérotation des
// statuts (V1 et V2 diffèrent → on compare les NOMS), réglage du SignMode sans
// modèle. Webhooks NON signés : toujours relire le statut avant d'agir.

import { randomUUID } from "node:crypto";

const BASE = process.env.DOCAGE_API_URL || "https://api.docage.com";

export function docageConfigure(): boolean {
  return Boolean(process.env.DOCAGE_API_EMAIL && process.env.DOCAGE_API_KEY);
}

function authHeader(): string {
  const email = process.env.DOCAGE_API_EMAIL;
  const cle = process.env.DOCAGE_API_KEY;
  if (!email || !cle) throw new Error("Docage non configuré (DOCAGE_API_EMAIL / DOCAGE_API_KEY).");
  return "Basic " + Buffer.from(`${email}:${cle}`).toString("base64");
}

export class DocageError extends Error {
  constructor(
    message: string,
    public status: number,
    public corps: string,
  ) {
    super(message);
  }
}

async function appel(chemin: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(BASE + chemin, {
    ...init,
    headers: { Authorization: authHeader(), Accept: "application/json", ...(init.headers ?? {}) },
    cache: "no-store",
  });
  if (!res.ok) {
    const corps = await res.text().catch(() => "");
    throw new DocageError(`Docage ${init.method ?? "GET"} ${chemin} → ${res.status}`, res.status, corps.slice(0, 1000));
  }
  return res;
}

async function json<T>(chemin: string, init?: RequestInit): Promise<T> {
  const res = await appel(chemin, init);
  const txt = await res.text();
  return (txt ? JSON.parse(txt) : null) as T;
}

/** Vérifie les identifiants : renvoie l'utilisateur Docage lié à l'email. */
export async function docagePing(): Promise<unknown> {
  const email = process.env.DOCAGE_API_EMAIL!;
  return json(`/DocageUsers/ByEmail/${encodeURIComponent(email)}`);
}

export type SignataireDocage = {
  email: string;
  prenom?: string | null;
  nom: string;
  mobile?: string | null; // format +33…, requis pour un code par SMS
};

export type ParcoursCree = {
  transactionId: string;
  fileId: string;
  memberId: string;
  reponse?: unknown;
};

/**
 * Crée ET lance un parcours : un PDF, un signataire, une signature visible.
 * Les GUID sont générés ici (la doc ne décrit pas la réponse).
 * `coordonnees` = "x,y,largeur,hauteur" depuis le coin BAS-gauche (points PDF).
 */
export async function creerParcoursSignature(o: {
  nom: string;
  pdf: Uint8Array;
  nomFichier: string;
  signataire: SignataireDocage;
  modeCode?: "sms" | "email";
  page?: string; // "1", "-1" = dernière page, "TXT" = à la place de la balise du PDF
  coordonnees?: string;
  test?: boolean;
  externalId?: string;
  joursAvantExpiration?: number;
  lancer?: boolean;
  /** Objet + message de l'email d'invitation (sinon modèle Docage du compte). */
  email?: { objet: string; message: string };
  /**
   * Signature INTÉGRÉE (marque blanche) : Docage n'envoie AUCUN email au client
   * (invitation, rappels, fin) — c'est le CRM qui l'invite vers son espace, où la
   * page Docage est affichée dans un iframe (`urlSignatureIntegree`). `retourUrl`
   * = page vers laquelle Docage redirige après signature ou refus.
   */
  integre?: { retourUrl: string };
}): Promise<ParcoursCree> {
  const ids: ParcoursCree = { transactionId: randomUUID(), fileId: randomUUID(), memberId: randomUUID() };
  const membre = "Client";
  const fichier = "Schema";
  const signMode = o.modeCode === "email" ? "1" : "0";

  // Forme de l'exemple officiel « Avec fourniture des Ids par le développeur » :
  // chaque objet enfant porte TransactionId, la signature visible est DANS le membre.
  const transaction = {
    Id: ids.transactionId,
    Name: o.nom,
    IsTest: o.test ? "true" : "false",
    ...(o.externalId ? { ExternalId: o.externalId } : {}),
    ...(o.joursAvantExpiration ? { DaysBeforeEnding: String(o.joursAvantExpiration) } : {}),
    // Email d'invitation personnalisé (objet + message), le reste suit le modèle du compte.
    ...(o.email
      ? {
          InvitationEmailSubject: o.email.objet,
          InvitationEmailBody: o.email.message,
          MailSettings: {
            TransactionMemberMailSettings: { Start: { MailSubject: o.email.objet, MailNote: o.email.message } },
          },
        }
      : {}),
    TransactionFiles: [
      { Id: ids.fileId, FileName: o.nomFichier, FriendlyName: fichier, TransactionId: ids.transactionId },
    ],
    TransactionMembers: [
      {
        Id: ids.memberId,
        FriendlyName: membre,
        SignMode: signMode,
        TransactionId: ids.transactionId,
        ...(o.integre
          ? {
              NotifyInvitation: "false",
              NotifySignatureInvitationByMail: "false",
              NotifySignatureStartByMail: "false",
              NotifySignatureReminderByMail: "false",
              NotifySignatureCompletionByMail: "false",
              NotifyTransactionStartByMail: "false",
              NotifyTransactionCompletionByMail: "false",
              NotifyTransactionCancellationByMail: "false",
              NotifyTransactionExpirationByMail: "false",
              NotifyTransactionRefusalByMail: "false",
              NotifyTransactionErrorByMail: "false",
              SignResultRedirectUrl: o.integre.retourUrl,
            }
          : {}),
        TransactionMemberSignatureLocations: [
          {
            Pages: o.page ?? "-1",
            Coordinates: o.coordonnees ?? "380, 60, 170, 70",
            TransactionMemberId: ids.memberId,
            TransactionFileId: ids.fileId,
          },
        ],
      },
    ],
  };

  const form = new FormData();
  form.append("Transaction", JSON.stringify(transaction));
  form.append(
    membre,
    JSON.stringify({
      Email: o.signataire.email,
      FirstName: o.signataire.prenom ?? "",
      LastName: o.signataire.nom,
      ...(o.signataire.mobile ? { Mobile: o.signataire.mobile } : {}),
    }),
  );
  form.append(fichier, new Blob([o.pdf as BlobPart], { type: "application/pdf" }), o.nomFichier);

  const lancer = o.lancer ?? true;
  const res = await appel(`/Transactions/CreateFullTransaction?launchTransaction=${lancer}`, {
    method: "POST",
    body: form,
  });
  // Réponse non documentée : on lit un éventuel identifiant renvoyé par Docage.
  const txt = (await res.text()).trim();
  let rep: unknown = txt;
  try {
    rep = JSON.parse(txt);
  } catch {
    /* texte brut */
  }
  const idRenvoye =
    typeof rep === "string" && /^[0-9a-f-]{36}$/i.test(rep)
      ? rep
      : rep && typeof rep === "object"
        ? ((rep as Record<string, unknown>).id ?? (rep as Record<string, unknown>).Id)
        : undefined;
  // Identifiant du fichier relu dans la réponse si Docage en a attribué un autre.
  const fichiers =
    rep && typeof rep === "object"
      ? (((rep as Record<string, unknown>).TransactionFiles ?? (rep as Record<string, unknown>).transactionFiles) as
          | Record<string, unknown>[]
          | undefined)
      : undefined;
  const idFichier = fichiers?.[0] ? (fichiers[0].Id ?? fichiers[0].id) : undefined;
  return {
    ...ids,
    transactionId: typeof idRenvoye === "string" ? idRenvoye : ids.transactionId,
    fileId: typeof idFichier === "string" ? idFichier : ids.fileId,
    reponse: rep,
  };
}

/** Page de signature Docage d'un membre, à afficher dans un iframe (marque blanche). */
export function urlSignatureIntegree(memberId: string): string {
  return `https://app.docage.com/transactions/Sign?transactionMemberId=${encodeURIComponent(memberId)}`;
}

/** Identifiant RÉEL du signataire, relu chez Docage (nos GUID peuvent être remplacés). */
export async function membreSignataire(transactionId: string): Promise<string | null> {
  const t = (await parcoursComplet(transactionId)) as Record<string, unknown>;
  const membres = (t?.TransactionMembers ?? t?.transactionMembers) as Record<string, unknown>[] | undefined;
  const m = membres?.find((x) => (x.FriendlyName ?? x.friendlyName) === "Client") ?? membres?.[0];
  const id = m ? (m.Id ?? m.id) : null;
  return typeof id === "string" ? id : null;
}

export type StatutDocage = "brouillon" | "en_cours" | "signe" | "refuse" | "expire" | "annule" | "erreur" | "inconnu";

/** Normalise un statut Docage par son NOM (les numérotations V1 / V2 diffèrent). */
export function normaliserStatut(brut: unknown): StatutDocage {
  const s = String(brut ?? "").replace(/"/g, "").trim().toLowerCase();
  if (["done", "signed"].includes(s)) return "signe";
  if (["active", "validated", "scheduled", "waitinginformations", "formtofill", "queued"].includes(s)) return "en_cours";
  if (s === "draft") return "brouillon";
  if (s === "refused") return "refuse";
  if (s === "expired") return "expire";
  if (["canceled", "cancelled", "aborted"].includes(s)) return "annule";
  if (s === "error") return "erreur";
  return "inconnu";
}

export async function statutParcours(transactionId: string): Promise<{ brut: unknown; statut: StatutDocage }> {
  const res = await appel(`/Transactions/Status/${transactionId}`);
  const txt = (await res.text()).trim();
  let brut: unknown = txt;
  try {
    brut = JSON.parse(txt);
  } catch {
    /* texte brut */
  }
  return { brut, statut: normaliserStatut(brut) };
}

export async function parcoursComplet(transactionId: string): Promise<Record<string, unknown>> {
  return json(`/Transactions/${transactionId}`); // « /ById » = 404
}

// Fichiers : l'API renvoie en pratique le BINAIRE brut (application/pdf, zip),
// la doc annonce du base64 dans du JSON → on accepte les deux.
async function fichier(chemin: string): Promise<Uint8Array> {
  const res = await appel(chemin);
  if ((res.headers.get("content-type") ?? "").includes("json")) {
    const b64 = JSON.parse(await res.text());
    return new Uint8Array(Buffer.from(String(b64 ?? ""), "base64"));
  }
  return new Uint8Array(await res.arrayBuffer());
}

/** PDF (version courante ; légalement valable une fois le parcours terminé). */
export async function telechargerDocument(fileId: string): Promise<Uint8Array> {
  return fichier(`/TransactionFiles/Download/${fileId}`);
}

/** Fichier de preuve (PDF). Peut n'être prêt que quelques secondes après la fin. */
export async function telechargerPreuve(transactionId: string): Promise<Uint8Array> {
  return fichier(`/Transactions/DownloadProofFile/${transactionId}/PDF`);
}

/** Relance manuelle des signataires qui n'ont pas encore signé. */
export async function relancerParcours(transactionId: string): Promise<void> {
  await appel(`/Transactions/SendReminders/${transactionId}`, { method: "PUT" });
}

/**
 * Webhook « changement de statut d'un parcours » (tous statuts : -100). Docage ne
 * signe pas ses appels : l'URL porte notre jeton, et on relit toujours le statut.
 */
export async function creerWebhook(url: string, nom = "CRM Pergolab — statut des parcours"): Promise<unknown> {
  return json(`/Webhooks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      Url: url,
      Name: nom,
      Description: "Signature du schéma de production",
      EntityTypeName: "Transaction",
      Action: "20",
      TransactionGlobalStatusTarget: "-100",
    }),
  });
}

/** Annule un parcours actif (PUT : Docage refuse GET et POST, 405). */
export async function annulerParcours(transactionId: string): Promise<void> {
  await appel(`/Transactions/Abort/${transactionId}`, { method: "PUT" });
}
