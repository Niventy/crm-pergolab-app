import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";

// PDF du schéma de production à faire signer au client (2ᵉ signature, après le
// devis) : configuration vérifiée par l'ADV, précisions de pose, modifications
// par rapport au devis signé, mention d'accord et cadre de signature. Page 1 :
// schéma du fabricant s'il est déposé (le croquis CRM est alors omis). Envoyé en signature électronique (Docage,
// ou à la main) puis rejoint signé à la fiche.

export type DonneesSchemaPdf = {
  reference: string; // réf. courte de la validation
  entreprise: { raisonSociale: string; siret: string; adresse: string; telephone: string; email: string };
  client: { nom: string; entreprise: string | null; adresseChantier: string | null; telephone: string | null; email: string | null };
  devis: { numero: string | null; accepteLe: string | null } | null;
  configuration: string[];
  precisions: string[];
  modifications: string[]; // écarts avec le devis signé / le métré
  verifiePar: string | null;
  genereLe: string; // « 27/11/2026 à 14:05 »
  plan: PlanPdf | null; // vue de dessus cotée
  // Schéma de production du FABRICANT (image envoyée par le fournisseur, déposée
  // par l'ADV) : mis en valeur en pleine page 1 — c'est ce que le client signe.
  visuel?: { bytes: Uint8Array; mime: string } | null;
  // Balise texte invisible dans le cadre de signature : Docage y pose la
  // signature du participant « Client » (Pages = "TXT").
  baliseSignature?: string | null;
};

type CotePlan = "front" | "back" | "left" | "right";
export type PlanPdf = {
  modele: string;
  largeurMm: number | null;
  avanceeMm: number | null;
  hauteurMm: number | null;
  adossee: boolean;
  coteMaison: CotePlan | null;
  lames: boolean;
  fermetures: Record<CotePlan, string | null>; // libellé de la fermeture par côté
};

// Les polices standard PDF (WinAnsi) ne couvrent pas tout l'Unicode : espaces
// fines (toLocaleString fr-FR), flèches, puces… → équivalents sûrs.
function propre(t: string): string {
  return t
    .replace(/[    ]/g, " ")
    .replace(/[→⇒]/g, "->")
    .replace(/[≥]/g, ">=")
    .replace(/[≤]/g, "<=")
    .replace(/[⚠✓✔]/g, "")
    .replace(/[‐-‒]/g, "-")
    .replace(/[^\x20-\x7E -ÿ€–—‘’“”•…Œœ×]/g, "");
}

const MARGE = 50;
const LARGEUR = 595.28; // A4
const HAUTEUR = 841.89;
const BLEU = rgb(0.06, 0.25, 0.45);
const GRIS = rgb(0.4, 0.43, 0.47);
const NOIR = rgb(0.1, 0.1, 0.12);
const ORANGE = rgb(0.7, 0.35, 0.02);

export async function genererSchemaPdf(d: DonneesSchemaPdf): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(propre(`Schéma de production - ${d.client.nom}`));
  pdf.setAuthor(propre(d.entreprise.raisonSociale || "Pergolab"));
  pdf.setSubject("Bon pour accord - schéma de production");
  const f = await pdf.embedFont(StandardFonts.Helvetica);
  const fb = await pdf.embedFont(StandardFonts.HelveticaBold);

  let page: PDFPage = pdf.addPage([LARGEUR, HAUTEUR]);
  let y = HAUTEUR - MARGE;
  const utile = LARGEUR - 2 * MARGE;

  const nouvellePage = () => {
    page = pdf.addPage([LARGEUR, HAUTEUR]);
    y = HAUTEUR - MARGE;
  };
  const place = (h: number) => {
    if (y - h < MARGE + 20) nouvellePage();
  };
  const coupe = (texte: string, font: PDFFont, taille: number, largeur: number): string[] => {
    const mots = propre(texte).split(/\s+/);
    const lignes: string[] = [];
    let cur = "";
    for (const m of mots) {
      const essai = cur ? `${cur} ${m}` : m;
      if (font.widthOfTextAtSize(essai, taille) > largeur && cur) {
        lignes.push(cur);
        cur = m;
      } else cur = essai;
    }
    if (cur) lignes.push(cur);
    return lignes;
  };
  const ecrire = (texte: string, o: { font?: PDFFont; taille?: number; couleur?: typeof NOIR; x?: number; largeur?: number } = {}) => {
    const font = o.font ?? f;
    const taille = o.taille ?? 10;
    const x = o.x ?? MARGE;
    for (const l of coupe(texte, font, taille, o.largeur ?? utile - (x - MARGE))) {
      place(taille + 4);
      page.drawText(l, { x, y: y - taille, size: taille, font, color: o.couleur ?? NOIR });
      y -= taille + 4;
    }
  };
  const titre = (t: string) => {
    place(40);
    y -= 10;
    page.drawText(propre(t.toUpperCase()), { x: MARGE, y: y - 10, size: 10, font: fb, color: BLEU });
    y -= 15;
    page.drawLine({ start: { x: MARGE, y }, end: { x: LARGEUR - MARGE, y }, thickness: 0.6, color: BLEU });
    y -= 8;
  };
  const puces = (lignes: string[], couleur = NOIR) => {
    for (const l of lignes) {
      place(14);
      page.drawText("•", { x: MARGE + 4, y: y - 10, size: 10, font: f, color: couleur });
      ecrire(l, { x: MARGE + 16, couleur });
    }
  };

  // Page 1 : le schéma du fabricant en grand (si fourni).
  if (d.visuel) {
    const img = /png/i.test(d.visuel.mime) ? await pdf.embedPng(d.visuel.bytes) : await pdf.embedJpg(d.visuel.bytes);
    page.drawText(propre(d.entreprise.raisonSociale || "Pergolab"), { x: MARGE, y: y - 14, size: 14, font: fb, color: BLEU });
    y -= 40;
    page.drawText(propre("Votre schéma de production à valider"), { x: MARGE, y: y - 20, size: 20, font: fb, color: NOIR });
    y -= 30;
    page.drawText(
      propre(`${d.client.nom}${d.client.adresseChantier ? ` — ${d.client.adresseChantier}` : ""}`).slice(0, 110),
      { x: MARGE, y: y - 10, size: 10, font: f, color: NOIR },
    );
    y -= 15;
    page.drawText(propre(`Réf. ${d.reference} · ${d.genereLe}${d.devis?.numero ? ` · Devis n° ${d.devis.numero}` : ""}`), {
      x: MARGE,
      y: y - 9,
      size: 9,
      font: f,
      color: GRIS,
    });
    y -= 24;
    // Cadre de l'image : tout l'espace restant, au-dessus de la légende.
    const bas = MARGE + 70;
    const hDispo = y - bas;
    const echelle = Math.min(utile / img.width, hDispo / img.height);
    const w = img.width * echelle;
    const h = img.height * echelle;
    const x = MARGE + (utile - w) / 2;
    const yImg = bas + (hDispo - h) / 2;
    page.drawRectangle({ x: MARGE - 6, y: bas - 6, width: utile + 12, height: hDispo + 12, borderColor: BLEU, borderWidth: 1.4 });
    page.drawImage(img, { x, y: yImg, width: w, height: h });
    const legende = coupe(
      "Schéma de fabrication établi par notre fabricant : c'est exactement ce modèle (dimensions, pose, équipements) qui sera produit. Le détail de la configuration et votre accord figurent dans les pages suivantes.",
      f,
      9,
      utile,
    );
    let yl = bas - 20;
    for (const l of legende) {
      page.drawText(l, { x: MARGE, y: yl, size: 9, font: f, color: NOIR });
      yl -= 12;
    }
    nouvellePage();
  }

  // En-tête entreprise
  ecrire(d.entreprise.raisonSociale || "Pergolab", { font: fb, taille: 14, couleur: BLEU });
  const coord = [d.entreprise.adresse, d.entreprise.telephone, d.entreprise.email, d.entreprise.siret ? `SIRET ${d.entreprise.siret}` : ""]
    .filter(Boolean)
    .join(" · ");
  if (coord) ecrire(coord, { taille: 8, couleur: GRIS });
  y -= 14;
  ecrire("Schéma de production — Bon pour accord", { font: fb, taille: 18 });
  ecrire(`Réf. ${d.reference} · Document établi le ${d.genereLe}`, { taille: 9, couleur: GRIS });

  titre("Client et chantier");
  ecrire(d.client.entreprise ? `${d.client.nom} — ${d.client.entreprise}` : d.client.nom, { font: fb });
  if (d.client.adresseChantier) ecrire(`Adresse du chantier : ${d.client.adresseChantier}`);
  const contact = [d.client.telephone, d.client.email].filter(Boolean).join(" · ");
  if (contact) ecrire(contact);
  if (d.devis?.numero)
    ecrire(`Devis signé n° ${d.devis.numero}${d.devis.accepteLe ? ` du ${d.devis.accepteLe}` : ""}`);

  titre("Configuration à fabriquer");
  puces(d.configuration);

  // Croquis du CRM (vue de dessus) : seulement SANS schéma du fabricant — sinon
  // deux dessins se contrediraient, seul celui du fabricant fait foi.
  if (!d.visuel && d.plan?.largeurMm && d.plan.avanceeMm) {
    titre("Plan — vue de dessus (cotes en mm)");
    place(250);
    y = dessinerPlan(page, d.plan, f, fb, y);
  }

  if (d.precisions.length) {
    titre("Précisions pour la pose");
    puces(d.precisions);
  }

  titre("Modifications par rapport au devis signé");
  if (d.modifications.length) {
    puces(d.modifications, ORANGE);
    ecrire(
      "Ces modifications ont été demandées ou validées par le client ; elles peuvent faire l'objet d'un avenant au devis.",
      { taille: 9, couleur: GRIS },
    );
  } else ecrire("Aucune : configuration conforme au devis signé.");

  titre("Accord du client");
  ecrire(
    `Je soussigné(e), le client, déclare avoir vérifié la présente configuration${d.visuel ? ", ainsi que le schéma de fabrication présenté en page 1," : ""} (modèle, dimensions, type de pose, coloris, fermetures, équipements et précisions de pose) et la valide sans réserve. La fabrication sera lancée sur la base de ce document. Toute modification demandée après signature pourra entraîner un avenant, des frais et un report des délais.`,
    { taille: 9.5 },
  );
  if (d.verifiePar) ecrire(`Configuration vérifiée par ${d.verifiePar} (${d.entreprise.raisonSociale || "Pergolab"}).`, { taille: 9, couleur: GRIS });

  // Cadre de signature (le champ de signature électronique se place dedans).
  place(160);
  y -= 16;
  const hCadre = 130; // le cachet Docage fait ~190 × 105 pt
  page.drawText(propre("Signature du client, précédée de la mention « Bon pour accord »"), {
    x: MARGE,
    y: y - 9,
    size: 9,
    font: fb,
    color: NOIR,
  });
  y -= 16;
  page.drawRectangle({
    x: MARGE,
    y: y - hCadre,
    width: utile / 2,
    height: hCadre,
    borderColor: GRIS,
    borderWidth: 0.8,
  });
  if (d.baliseSignature) {
    // Texte blanc minuscule : invisible à l'œil, lu par Docage pour poser la signature.
    page.drawText(d.baliseSignature, { x: MARGE + 8, y: y - hCadre + 8, size: 4, font: f, color: rgb(1, 1, 1) });
  }
  page.drawText(propre(`Nom : ${d.client.nom}`), { x: MARGE + utile / 2 + 16, y: y - 14, size: 9, font: f, color: NOIR });
  page.drawText("Date :", { x: MARGE + utile / 2 + 16, y: y - 32, size: 9, font: f, color: NOIR });
  y -= hCadre + 8;

  // Pied de page : pagination + référence.
  const pages = pdf.getPages();
  pages.forEach((p, i) =>
    p.drawText(propre(`Schéma de production · Réf. ${d.reference} · Page ${i + 1}/${pages.length}`), {
      x: MARGE,
      y: 24,
      size: 7.5,
      font: f,
      color: GRIS,
    }),
  );
  return pdf.save();
}

// Vue de dessus : la maison (côté adossé) hachurée, le toit cotée largeur ×
// avancée, les poteaux, les lames et la fermeture de chaque côté. Renvoie le y
// sous le dessin.
function dessinerPlan(page: PDFPage, p: PlanPdf, f: PDFFont, fb: PDFFont, yHaut: number): number {
  const L = p.largeurMm ?? 1;
  const A = p.avanceeMm ?? 1;
  // Zone disponible : 300 × 170 pt, centrée ; marges pour cotes et libellés.
  const boxW = 300;
  const boxH = 170;
  const k = Math.min(boxW / L, boxH / A);
  const w = L * k;
  const h = A * k;
  const x0 = (LARGEUR - w) / 2;
  const top = yHaut - 34; // place pour libellé + maison en haut
  const yBas = top - h;
  const fmt = (n: number) => n.toLocaleString("fr-FR").replace(/[  ]/g, " ");
  const centre = (t: string, cx: number, cy: number, taille = 8, font = f, couleur = NOIR) => {
    const s = propre(t);
    page.drawText(s, { x: cx - font.widthOfTextAtSize(s, taille) / 2, y: cy, size: taille, font, color: couleur });
  };

  // Côté → segment du rectangle (haut = arrière, bas = avant).
  const seg: Record<CotePlan, [number, number, number, number]> = {
    back: [x0, top, x0 + w, top],
    front: [x0, yBas, x0 + w, yBas],
    left: [x0, yBas, x0, top],
    right: [x0 + w, yBas, x0 + w, top],
  };

  // Maison (bande hachurée le long du côté adossé).
  if (p.coteMaison) {
    const [ax, ay, bx, by] = seg[p.coteMaison];
    const ep = 12;
    const vertical = ax === bx;
    const rx = vertical ? (p.coteMaison === "left" ? ax - ep : ax) : ax;
    const ry = vertical ? ay : p.coteMaison === "back" ? ay : ay - ep;
    const rw = vertical ? ep : bx - ax;
    const rh = vertical ? by - ay : ep;
    page.drawRectangle({ x: rx, y: ry, width: rw, height: rh, color: rgb(0.99, 0.91, 0.78), borderColor: rgb(0.7, 0.33, 0.04), borderWidth: 0.8 });
    for (let i = 0; i < (vertical ? rh : rw); i += 6) {
      if (vertical) page.drawLine({ start: { x: rx, y: ry + i }, end: { x: rx + rw, y: ry + Math.min(i + 6, rh) }, thickness: 0.4, color: rgb(0.85, 0.6, 0.35) });
      else page.drawLine({ start: { x: rx + i, y: ry }, end: { x: rx + Math.min(i + 6, rw), y: ry + rh }, thickness: 0.4, color: rgb(0.85, 0.6, 0.35) });
    }
    const lib = "MAISON";
    if (vertical) centre(lib, rx + rw / 2, ry + rh / 2 - 3, 6.5, fb, rgb(0.6, 0.3, 0.05));
    else centre(lib, rx + rw / 2, ry + rh / 2 - 2.5, 7, fb, rgb(0.6, 0.3, 0.05));
  }

  // Toit + lames.
  page.drawRectangle({ x: x0, y: yBas, width: w, height: h, color: rgb(0.94, 0.95, 0.97), borderColor: BLEU, borderWidth: 1.6 });
  if (p.lames) {
    const n = Math.max(4, Math.min(30, Math.round(A / 160)));
    for (let i = 1; i < n; i++) {
      const yy = yBas + (h * i) / n;
      page.drawLine({ start: { x: x0 + 2, y: yy }, end: { x: x0 + w - 2, y: yy }, thickness: 0.4, color: rgb(0.6, 0.65, 0.72) });
    }
  }

  // Poteaux : 4 en autoportée, sinon ceux qui ne touchent pas la maison.
  const coins: { x: number; y: number; cotes: CotePlan[] }[] = [
    { x: x0, y: top, cotes: ["back", "left"] },
    { x: x0 + w, y: top, cotes: ["back", "right"] },
    { x: x0, y: yBas, cotes: ["front", "left"] },
    { x: x0 + w, y: yBas, cotes: ["front", "right"] },
  ];
  for (const c of coins) {
    if (p.adossee && p.coteMaison && c.cotes.includes(p.coteMaison)) continue;
    page.drawRectangle({ x: c.x - 4, y: c.y - 4, width: 8, height: 8, color: BLEU });
  }

  // Fermetures : trait épais vert + libellé à l'extérieur.
  const VERT = rgb(0.12, 0.23, 0.18);
  (Object.keys(seg) as CotePlan[]).forEach((cote) => {
    if (cote === p.coteMaison) return;
    const lib = p.fermetures[cote];
    const [ax, ay, bx, by] = seg[cote];
    if (lib) page.drawLine({ start: { x: ax, y: ay }, end: { x: bx, y: by }, thickness: 3.2, color: VERT });
    const texte = lib ? lib : "Ouvert";
    const couleur = lib ? VERT : GRIS;
    const t = propre(texte).slice(0, 34);
    if (cote === "front") centre(t, (ax + bx) / 2, ay - 26, 7.5, lib ? fb : f, couleur);
    else if (cote === "back") centre(t, (ax + bx) / 2, ay + 18, 7.5, lib ? fb : f, couleur);
    else {
      const tw = (lib ? fb : f).widthOfTextAtSize(t, 7.5);
      const x = cote === "left" ? ax - 10 - Math.min(tw, 95) : ax + 10;
      const lignes = coupeSimple(t, lib ? fb : f, 7.5, 95);
      lignes.forEach((l, i) =>
        page.drawText(l, { x: cote === "left" ? ax - 10 - (lib ? fb : f).widthOfTextAtSize(l, 7.5) : x, y: (ay + by) / 2 + 4 - i * 9, size: 7.5, font: lib ? fb : f, color: couleur }),
      );
    }
  });

  // Cotes : largeur sous le dessin, avancée à gauche.
  const yCote = yBas - 14;
  page.drawLine({ start: { x: x0, y: yCote }, end: { x: x0 + w, y: yCote }, thickness: 0.6, color: NOIR });
  page.drawLine({ start: { x: x0, y: yCote - 3 }, end: { x: x0, y: yCote + 3 }, thickness: 0.6, color: NOIR });
  page.drawLine({ start: { x: x0 + w, y: yCote - 3 }, end: { x: x0 + w, y: yCote + 3 }, thickness: 0.6, color: NOIR });
  const tl = `Largeur ${fmt(L)}`;
  page.drawRectangle({ x: x0 + w / 2 - f.widthOfTextAtSize(tl, 8) / 2 - 3, y: yCote - 4, width: f.widthOfTextAtSize(tl, 8) + 6, height: 9, color: rgb(1, 1, 1) });
  centre(tl, x0 + w / 2, yCote - 2.5, 8, fb);

  // Cote d'avancée à gauche, au-delà de la maison ou du libellé de fermeture.
  const xA = x0 - (p.coteMaison === "left" ? 26 : p.fermetures.left ? 108 : 50);
  page.drawLine({ start: { x: xA, y: yBas }, end: { x: xA, y: top }, thickness: 0.6, color: NOIR });
  page.drawLine({ start: { x: xA - 3, y: yBas }, end: { x: xA + 3, y: yBas }, thickness: 0.6, color: NOIR });
  page.drawLine({ start: { x: xA - 3, y: top }, end: { x: xA + 3, y: top }, thickness: 0.6, color: NOIR });
  const ta = `Avancée ${fmt(A)}`;
  page.drawText(propre(ta), {
    x: xA - 3,
    y: (yBas + top) / 2 - fb.widthOfTextAtSize(ta, 8) / 2,
    size: 8,
    font: fb,
    color: NOIR,
    rotate: degrees(90),
  });

  // Légende.
  const yLeg = yBas - 44;
  const leg = [
    `${p.modele}${p.hauteurMm ? ` · hauteur ${fmt(p.hauteurMm)} mm` : ""} · ${p.adossee ? "adossée" : "autoportée"}`,
    "Carré bleu = poteau · trait vert épais = fermeture · cotes en millimètres",
  ];
  leg.forEach((l, i) => centre(l, LARGEUR / 2, yLeg - i * 11, 8, i === 0 ? fb : f, i === 0 ? NOIR : GRIS));
  return yLeg - 2 * 11 - 6;
}

function coupeSimple(t: string, font: PDFFont, taille: number, max: number): string[] {
  const mots = t.split(" ");
  const out: string[] = [];
  let cur = "";
  for (const m of mots) {
    const e = cur ? `${cur} ${m}` : m;
    if (font.widthOfTextAtSize(e, taille) > max && cur) {
      out.push(cur);
      cur = m;
    } else cur = e;
  }
  if (cur) out.push(cur);
  return out;
}
