# CRM Pergolab — Mémoire du projet

> Mis à jour le 05/09/2026 après l'audit `docs/AUDIT-2026-09.md` (7 lots de
> corrections). Ce fichier décrit le CRM TEL QU'IL EST ; le détail des bugs
> corrigés et des décisions est dans l'audit.

## Mission
CRM web pour une petite équipe (2 à 5 personnes : ADV + admin) qui suit des
prospects venant de publicités Meta (Lead Ads) sur un pipeline Kanban, compose
les devis (Pennylane), suit les chantiers signés (métré → pose → SAV), la
facturation (acompte / solde) et les encaissements. Déploiement Vercel.

## Stack imposée (ne pas changer sans demander)
Next.js 16 (App Router, Turbopack) + TypeScript · Tailwind 4 + shadcn/ui (base-ui) ·
Supabase (Postgres + Auth + Storage) · Drizzle ORM (schéma + migrations) ·
dnd-kit (Kanbans) · Recharts · Pennylane API v2 (devis / factures) · Gmail &
Google Calendar en OAuth (refresh token par ADV) · Vercel.

## Règles de travail
1. Travailler par lots ; fin de CHAQUE lot : résumer, `npm run lint` + `npx tsc --noEmit`
   + `npm run build`, puis ARRÊTER et attendre validation.
2. Ne créer AUCUN compte à la place du propriétaire (Supabase, Vercel, Make, Meta, Pennylane).
3. Ne JAMAIS committer de secret (`.env.example` documenté). **Pas de commit / push sans accord.**
4. Toute action destructive (DROP, suppression de données) : confirmation explicite avant.
5. Migrations : `npm run db:generate` (ou `npx drizzle-kit generate --custom --name x` pour du
   SQL de données / RLS), puis `npm run db:migrate`. Ne jamais éditer une migration déjà appliquée.

## Invariants métier (ne pas casser)
- **Argent** : la TVA se calcule LIGNE PAR LIGNE au taux de chaque ligne, HT et
  TVA **arrondis au centime SUR CHAQUE LIGNE** (demi-centime éloigné de zéro,
  `r2`), comme Pennylane (`src/lib/devis-calc.ts`) — avant, l'arrondi n'était
  fait qu'en fin de calcul : 9 950,00 € dans le CRM, 9 949,99 € sur le PDF.
  Tout TTC (devis, acompte, solde, reste à encaisser) en découle. Les montants
  enregistrés (`devis.montant*`) sont ceux RELUS de Pennylane après création /
  modification (`totauxDevis`), avertissement à l'ADV s'ils diffèrent du calcul.
  Taux valides : `TVA_OPTIONS` = 20 / 10 / 5,5 / 0 (0 → `exempt` Pennylane).
- **Devis accepté** (`devis.accepte_at`) = source du montant du lead (`leads.montant` HT,
  `leads.montant_ttc`), de la facturation et du CA. Un par fiche par défaut (« Marquer signé » /
  « Remplacer le signé » : les autres = Non retenu) ; un client qui signe PLUSIEURS commandes
  (pergola + carport…) les cumule sur SA fiche (« Commande en plus », `accepterDevis(…, {cumuler})`) :
  montant = SOMME des devis acceptés (`recalculerMontantsSignes`), facturation sur leurs lignes cumulées.
  Auto-accepté à la signature s'il est unique ; sinon bouton « Marquer signé ».
  Un devis accepté (ou accepté/signé côté Pennylane) est en lecture seule → « Dupliquer ».
- **Facturation** : acompte saisi en TTC, réparti par taux au prorata du devis ;
  solde = reste par taux avec rappel des acomptes. Base « déjà facturé » =
  factures non `supprimee` (synchronisées avec Pennylane à l'ouverture de la fiche).
- **Encaissement** : base = `montant_ttc` uniquement, jamais le HT. TTC inconnu ⇒
  affiché « TTC ? », jamais « soldé ».
- **Statut dérivé de l'étape** — UNE fonction : `statutPourStage()` (`src/lib/pipeline.ts`) :
  `is_perdue` → perdue ; `is_gagnee` ou cycle 3 → gagnée (collant) ; sinon en cours.
- **Étapes référencées par CLÉ** (`stages.code`, constantes `STAGE`), jamais par nom.
- **« Signée » est une étape de passage** : la fiche démarre le chantier sur la
  1ʳᵉ étape du cycle 3 (`etapeEffective`, `src/lib/pipeline-server.ts`).
- **« Devis envoyé »** est déclenché par l'ENVOI réel (Gmail / Pennylane :
  `marquerDevisEnvoye`), pas par la création du devis.
- **Dates** : mois / jour en heure de Paris (`ymParis`, `ymdParis`, `todayParis`).
- **Pilotage** : volumes (leads reçus, closing, entonnoir) en cohorte par date de
  RÉCEPTION ; argent (CA, marge, panier, objectifs) par date de SIGNATURE.
- **Suppression de fiche** = corbeille (`leads.deleted_at`), admin uniquement ;
  toute requête de listing filtre `isNull(deletedAt)`.
- **RLS** activée sur toutes les tables (`setup-rls.ts` + migrations 0022, 0035
  options, 0037 poseurs — toute NOUVELLE table doit l'activer) ; l'app
  passe par Drizzle (connexion directe). **API REST Supabase FERMÉE** (migration 0059,
  09/12/2026) : aucune politique ni aucun droit pour anon / authenticated sur `public`
  (avant : tout compte connecté lisait/modifiait tout, un membre pouvait se passer admin,
  le jeton Google de offre@ était lisible). Ne JAMAIS recréer de politique `using (true)`.
  Seul le stockage (bucket `documents`, schéma storage) reste ouvert aux connectés.

## Pipeline (table `stages`, cycle + code)
CYCLE 1 Prospection : À traiter (`a_traiter`) · Pas de réponse · Rappeler · RDV
Téléphonique (`rdv_telephonique` : « RDV fixé » type **Téléphone** sur la fiche = `rdv_type` `telephone` + date / heure → grande pilule en tête de carte Kanban, bleue / verte aujourd'hui / rouge en retard, sinon « Appel à planifier » + créneau Meta ; colonnes RDV Téléphonique et Rendez-vous triées par date de RDV) · RDV téléphonique à reprogrammer (`rdv_tel_a_reprogrammer`, appel prévu manqué : bouton
« RDV à reprogrammer » depuis RDV Téléphonique y déplace la fiche ; file RDV du Planning ; sans commentaire
obligatoire) · Devis à envoyer · Projet à venir (`projet_a_venir`, projet plus tard : hors
file « sommeil » du Planning, remonte via sa relance) · Hors Zone KO (perdue) · Non qualifié KO (perdue).
CYCLE 2 Devis & closing : Rendez-vous · En attente de signature (`devis_envoye`) · Signée
(`signee`, gagnée, passage) · KO (perdue).
CYCLE 3 Client (fiche = CLIENT, statut gagnée, migration 0056 du 04/12/2026) : Acompte en attente
(`acompte_attente`) · À métrer (`a_metrer`) · Schéma à valider (`metre_realise`) · Commande fournisseur ·
En livraison · Pose à planifier (`pose_a_planifier`) · Pose planifiée · Posée · Terminé (`termine`) · SAV ·
Annulée (`annulee`, perdue — commande annulée après signature).
Signature → « Acompte en attente » (ou « À métrer » si un paiement existe déjà, `etapeEffective(stage, leadId)`).
Passages AUTOMATIQUES (`avancerSelonDonnees`, pipeline-server.ts, journalisés, jamais en arrière) :
1er paiement → À métrer · date de pose saisie en « Pose à planifier » → Pose planifiée · Posée + tout
encaissé (TTC) → Terminé. Commande fournisseur = MANUELLE (pilule « Commande passée ») ; pilule
« Livré » → Pose à planifier.
Passage en « Signée » (Kanban, rail de la fiche) ⇒ la DATE RÉELLE de signature est demandée (défaut aujourd'hui,
pas dans le futur, `dateSignatureValide`) : elle range le CA dans le bon mois (avant : date du jour d'office).
Étape perdue ⇒ raison de perte obligatoire (`leads.raison_perte`), SAUF : Hors Zone KO = aucune
saisie (dépôt direct, raison `non_qualifie` d'office) ; Non qualifié KO = raison pré-remplie,
commentaire facultatif (`KO_SANS_SAISIE`, `raisonAutoPour`, `commentaireRequisPour`, pipeline.ts).
`leads.perdu_at` tenu par TRIGGER (0046) ; K.O de plus de `DELAI_KO_JOURS` (90) masqués de la
recherche ⌘K et de la Liste (bouton « afficher »).

## Écrans
- **Kanban** (`/kanban`, accueil) : cycles 1 & 2, drag-drop, focus une étape, filtre
  mois, dépôt sur un onglet de cycle. Dépôt sur étape perdue → dialogue raison +
  commentaire ; après un dépôt normal → toast « Commenter ». Auto-refresh 60 s.
- **Liste** (`/liste`) : filtres dans l'URL (cycle, étape, responsable, mois, dépt),
  sélection multiple ; admin : corbeille (restaurer / supprimer définitivement).
- **Clients** (`/clients` Kanban des chantiers, `/clients/tableau`) : un seul statut =
  étape cycle 3 ; l'encaissement (À encaisser / Acompte reçu / Soldé) est un badge +
  filtre (`phases-meta.ts`). Anciens `/clients/facturation|sav` → redirections.
- **Fiche** (`/leads/[id]`) — structure en 3 zones, prospect ET client :
  1. **En-tête** (`fiche-header.tsx`) : nom, badges (Client / Perdu / étape), « Géré
     par », tél (bouton), email, localisation, origine Meta ; puis bandeau de
     situation — prospect : « reçu il y a X · jamais appelé / N appels », RDV,
     relance (rouge si en retard) ; client : signature, argent (barre TTC→encaissé→
     reste + badge), prochaine échéance, **poseur choisi à un clic**
     (`poseur-select.tsx`, liste `poseurs` + « Nouveau poseur… », journalisé).
     Perdu → bandeau + « Réactiver ».
  2. **Travailler** (colonne gauche 3/5) : actions à un clic (`actions-rapides.tsx` :
     Pas de réponse → étape + relance, Appel passé, RDV fixé → étape Rendez-vous +
     Google Agenda, RDV à reprogrammer, Relance, Devis à envoyer ; client :
     pilules chantier qui datent ET avancent l'étape) · rail d'étapes replié ·
     email · **fil unique** (`fil-activite.tsx` : notes + appels + RDV + étapes +
     devis + paiements, groupé par jour) avec `note-composer.tsx` (@mentions).
  3. **Contexte** (colonne droite 2/5) : autres fiches du même contact (doublons),
     coordonnées & projet éditables en place, **réponses du formulaire Meta**
     (`meta-reponses.tsx`, depuis `raw_payload`), devis, [client : chantier
     `chantier.tsx`, factures, paiements `paiements.tsx`, dossier admin
     `dossier-admin.tsx`], documents, produit (dérivé du devis signé), garanties,
     emails Gmail, origine.
  Retirés de l'interface (colonnes conservées) : probabilité, objectif, montant
  manuel, mode de paiement. `/modifier` = « Tout modifier », sans l'étape pour un client.
- **Devis** (`/devis`, `/leads/[id]/devis/[devisId]`) — éditeur en 3 temps + fil
  d'étapes (Composer → Vérifier → Envoyer → Signé) : **1 · La pergola**
  (FACULTATIVE : « Devis sans pergola » / « Retirer la pergola » (`retirerPergola`,
  annulable) → devis de produits / lignes libres seuls, `config.pergola = null` ; une
  pergola supplémentaire configurée est alors promue principale ;
  configurateur `sur-mesure-calc.tsx`, prix HT vendeur (toit + poteaux des 4 gammes +20 % le 11/12/2026 : Essentia 626/315, Horizon 706/391, Signature 848/470, Carport 623 ; grilles versionnées `ConfigSM.tarif` : un devis créé avant `HAUSSE_TARIF_2` (ou une config enregistrée sans `tarif`) garde la grille 1, même configurateur rouvert — `tarifDuDevis`, `modelePrix`) ; gammes `MODELES` = ESSENTIA /
  HORIZON / SIGNATURE (`lames: true`) + **CARPORT** (`lames: false` : toit 623 € HT/m²,
  poteaux inclus, ligne « Carport LxW », pas de LED / spots / lames) ; **pose** choisie
  explicitement (`ConfigSM.pose` adossée = 2 poteaux / autoportée = 4, `POSES`), mention
  TOUJOURS sur la ligne « … — Adossée / Autoportée » (avant : déduite des poteaux et
  inversée ; `deduireKit` corrige les anciens libellés par le prix) ;
  **couleur RAL** : teinte
  standard RAL 7016 ou option → ligne « Option couleur — RAL … », supplément HT libre,
  0 = offerte, `ConfigSM.couleur` ; **couleur des lames** `couleurLames` si différente
  de la structure → bicolore = option « structure … · lames … » (même supplément) ;
  **éclairage LED intégré aux lames** `ledLames` + `ledLamesPrix` : rappelé dans la
  description, ligne « Éclairage LED intégré aux lames » seulement si supplément > 0 ;
  validée → résumé repliable), **2 · Options & produits** (catalogue interne par catégorie),
  **3 · Lignes** (Désignation · Qté · PU HT · TVA · Total ; sous chaque désignation,
  bouton « Texte du devis / Ajouter un texte » → textarea TOUJOURS éditable, même
  pour une ligne relue de Pennylane avec `product_id` ; remise ligne au même
  endroit ; ligne libre), remise commerciale globale répartie par
  taux — en % OU par **TTC visé** (`config.remiseTtcCible`, ex. 9 950 € négociés :
  remise calculée au centime avec les arrondis Pennylane ; si inatteignable, ex.
  1 centime sur 10 à 10 % de TVA, l'éditeur affiche le TTC réel obtenu), clause suspensive plus ajoutée d'office (08/12/2026 ; `PENNYLANE_CLAUSE_AUTO=1` la remet), TVA du devis (10 % rénovation / 20 % neuf).
  Bandeau totaux collant (HT / TVA / **TTC**) + actions : Créer / Enregistrer,
  **Envoyer au client** (Gmail + PDF → « Devis envoyé »), **Faire signer** (Yousign,
  contact signataire créé automatiquement), menu Plus (PDF, Dupliquer, Pennylane).
  Colonne droite : client du devis **éditable** (nom, adresse, CP, ville → poussés
  dans Pennylane) + aperçu : récapitulatif vivant avant création, PDF Pennylane après.
  Config persistée (`devis.config`) ; statuts Brouillon → Envoyé → Signé / Non retenu.
- **Espace client** (`/espace/<jeton>`, PUBLIC, hors du groupe `(app)`) : lien magique
  par fiche client (`acces_client` : jeton 256 bits, un actif par fiche, 18 mois,
  révocable ; `lib/espace-client.ts › resoudreJeton` vérifie TOUT accès). Montre :
  validation demandée (formulaire schéma), **feuille de route** en 8 étapes déduites des
  données, dans l'ordre RÉEL (`lib/feuille-de-route.ts` : Devis accepté → Acompte reçu →
  Visite de métré → Validation du schéma technique → Délai de livraison → Date de livraison →
  Installation réalisée → Dossier finalisé = posée + soldé), dates,
  poseur, devis signé/envoyés (`devisVisibleClient`), règlement (base `montant_ttc`,
  paiements, factures non brouillon `factureVisibleClient`), documents `partage` =
  client | a_valider (jamais `interne`), galerie « Photos de la visite technique »
  (`documents.categorie = visite_technique`, bouton dédié du bloc Documents, partagées d'office),
  livraison en fourchette (`date_livraison_prevue` → `date_livraison_prevue_fin`), conseiller. Fichiers servis par routes GET
  (`/espace/[jeton]/devis|facture|document/[id]` → redirection URL fraîche ; documents
  via `lib/supabase/admin.ts`, clé `SUPABASE_SERVICE_ROLE_KEY` serveur uniquement).
  **Pas de server action côté espace** : le middleware refuse (401) toute server action
  sans session hors `/login`. Fiche : bouton « Espace client » + bloc (lien, validation,
  « Envoyer l'accès par email »).
  **Connexion** (`/espace`) : le client saisit son email → si fiche CLIENT (gagnée / cycle 3)
  avec cet email, email Gmail « Accéder à mon projet » (`lib/espace-client-email.ts`,
  boîte du responsable) ; recherche + envoi dans `after()` → réponse identique et même
  durée que l'adresse soit connue ou non ; 1 envoi / 2 min / fiche (`dernier_envoi_at`).
  Ouvrir le lien pose le cookie httpOnly `pl_espace` (middleware) → `/espace` redirige
  vers le projet ; `/espace/deconnexion` l'efface. Pas de mot de passe.
  **Confiance** : Réglages → Espace client (`parametres` clé `espace_client`,
  `lib/infos-entreprise.ts`) = contacts (affichés s'ils ont tél. ou email, sinon le
  responsable), raison sociale, SIRET, TVA, assurance, garanties, conditions.
  **Message client** : POST `/espace/[jeton]/commentaire` → `echanges` type
  `commentaire_client` (fil, auteur = client) + notification ; 10 / 24 h / fiche.
  **Clés optionnelles** (`lib/espace-client-config.ts`) : sans vraie `SUPABASE_SERVICE_ROLE_KEY`,
  documents ni partageables ni affichés ni à valider ; sans Gmail (`GOOGLE_*`), pas d'email
  (page `/espace` = « utilisez le lien de votre conseiller », bouton fiche désactivé) —
  tout s'active seul quand la variable est ajoutée sur Vercel (puis redéploiement).
- **Métré & schéma de production** : `leads.metre` (jsonb structuré, mm, pré-rempli du
  devis signé, écarts signalés à l'ADV — `lib/chantier-validation.ts`). Le CLIENT
  RECONFIGURE sa pergola dans son espace (`configurateur.tsx`, look du configurateur de
  pergolab.fr : vue 3D, modèle, pose + côté maison, dimensions mm, coloris RAL / lames / LED,
  UNE fermeture par côté, équipements à l'unité, catalogue `options_configurateur`, AUCUN
  prix) — ouvert APRÈS la visite de métré (`configurationOuverte` / `metreRealise`,
  `lib/chantier-validation.ts` : métré saisi, pilule « Métré » ou étape ≥ Métré réalisé) ou
  plus tôt via « Ouvrir la validation maintenant » (validation `demandee`) ; routes
  validation / photo refusées sinon ; avant : bandeau « Prochaine étape : visite de métré » ; pré-rempli depuis devis signé
  + métré (`lib/schema-production.ts › configDepuisDevis`, `donneesConfigurateur`) ;
  précisions (ouverture des lames, sol, hauteur dispo, photos via POST `/espace/[jeton]/photo`
  → document interne « Photo client — », clé service_role requise) + case d'accord →
  POST `/espace/[jeton]/validation` → `validations_chantier` statut `validee`, `schema` =
  { config, reference, ecarts, resume }, `details`, IP + user-agent, journal + notification
  `validation_client` (nb d'écarts). Fiche : résumé, écarts en orange, « Rouvrir la
  configuration » (archive en `annulee`, le client repart de SA dernière config).
  **Plan préparé par l'équipe** : « Préparer le plan technique » (fiche, `preparerSchema`,
  configurateur en mode `adv.mode = "preparer"`) enregistre config + précisions sur la demande
  `demandee` (créée au besoin → ouvre au client ; colonnes `prepare_at` / `prepare_par`, 0048) ;
  le client repart de ce plan. Au-dessus de son configurateur, encadré « Vos références »
  (`ReferencesClient`, `donneesConfigurateur().references`) : devis signé (config du devis seul),
  relevé du métré (cotes + remarques, rappelé aussi à l'étape Dimensions), plan préparé, photos
  `visite_technique`. Dessin : `SchemaSVG` sur la fiche, plan coté vue de dessus dans le PDF.
  **Validation client** : si l'équipe a préparé le plan, le client voit d'abord un RÉCAPITULATIF
  pré-validé (tout coché, `revue`) → « Je valide ce chantier » ou « Je souhaite modifier un
  élément » (ouvre le configurateur). **Après validation** (`lib/schema-a-signer.ts › apresValidationClient`, dans `after()`) : schéma CONFORME
  au devis → PDF à signer généré d'office (statut `approuvee`, `approuvee_par` null ; clé service_role requise)
  + email au responsable de la fiche avec le PDF joint et la marche à suivre (Drive partagé « Schémas signés »,
  `DRIVE_SCHEMAS_SIGNES_URL`, PDF déposé puis PARTAGÉ EN LECTURE avec l'email du client SANS email Google (repli : avec, si l'adresse n'a pas de compte Google), puis `envoyerSchemaAuClient` : email « Votre projet est presque validé — signature du schéma » (PDF joint + lien Drive) depuis la boîte du RESPONSABLE (validation client) ou de l'ADV (« Vérifié : générer le PDF »), journal type email ; l'email ADV le signale ; « Demandez une signature électronique ») ; email au login du responsable = sa boîte Google CONNECTÉE (adv@ n'existe plus) ; ÉCARTS → email « À vérifier », pas de PDF
  (l'ADV vérifie / corrige puis « Vérifié : générer le PDF »). `construirePdfSchema` = PDF commun aux deux chemins.
  Toute validation passe par une **double confirmation**
  (fenêtre : dessin + récap + différences avec le devis en orange + case « Oui, j'ai vérifié… »
  → « Oui, je valide mon chantier »). La signature électronique est la dernière étape.
  Mise en page large (`max-w-6xl`) ; configurateur 2 colonnes par container query (`@4xl`),
  donc 1 colonne dans la fiche CRM.
  Aucune avance d'étape automatique. **2ᵉ signature (schéma)** — statuts `validations_chantier` :
  `demandee` → `validee` (= envoyé par le client, **À VÉRIFIER**) → l'ADV peut **corriger**
  (`corrigerSchema`, configurateur réutilisé en mode `adv`) → « Vérifié : générer le PDF à signer »
  (`approuverSchema` → `lib/schema-pdf.ts`, pdf-lib, document interne `categorie=schema_a_signer`,
  statut `approuvee`) → l'ADV l'envoie À LA MAIN en **signature électronique Google Workspace**
  (Drive › Demander une signature ; nécessite une licence Business Standard, pas d'API) →
  « Joindre le schéma signé » (`joindreSchemaSigne` → document `schema_signe` partagé client,
  statut `signee`, notification). `revenirVerification` annule une signature en cours. Colonnes
  `corrige_*`, `approuvee_*`, `pdf_document_id`, `signee_*` (migration 0047). Entre « Commande
  fournisseur » et la pose sans schéma SIGNÉ : avertissement (toast + bandeau rouge,
  `commandeSansSchema`), jamais bloquant. Alternative automatisable étudiée : Docage (API). **Décision du 03/12/2026 : passage à Docage** (signature avancée eIDAS, code email/SMS, webhook + vérification du statut, PDF signé + preuve joints auto ; ~0,20–0,30 € HT/schéma + licence 5 €/mois) ; Google Workspace à résilier une fois Docage en production.
  **Docage (04/12/2026, `lib/docage.ts` client API Basic email+clé, `lib/signature-docage.ts`, `leads/[id]/signature-actions.ts`,
  `signature-docage.tsx`)** — actif dès que `DOCAGE_API_EMAIL` + `DOCAGE_API_KEY` sont définies (sinon ancien circuit Drive/manuel) :
  l'ADV dépose le **schéma du fabricant** (image PNG/JPG, document `categorie=schema_fabricant`, interne) puis « Envoyer en
  signature » → PDF RÉGÉNÉRÉ (image du fabricant en pleine page 1, PAS de croquis CRM « vue de dessus » — 10/12/2026, seul le
  schéma du fabricant fait foi ; **sens des lames** perpendiculaire / parallèle à la façade = `details.sensLames`
  (`SENS_LAMES`), demandé au client dans le configurateur et EXIGÉ dans la fenêtre d'envoi pour un modèle à lames,
  imprimé dans « Précisions pour la pose » ; balise blanche `{{TransactionMember[Client]_Signature}}`
  dans le cadre = emplacement de signature, `Pages: "TXT"`) → parcours Docage (`CreateFullTransaction`, nos GUID, code
  SMS si mobile 06/07 `mobileFr`, sinon email ; 15 j). Colonnes `validations_chantier.docage_*` + `preuve_document_id`
  (migration 0054). **Envoi DIRECT (07/12/2026)** : le dépôt du schéma du fabricant + « Envoyer au client pour
  signature » sont proposés dès la validation `demandee` (ou sans validation, créée à l'envoi) — la cliente vérifie
  tout et signe, sans valider son plan avant ; la validation passe alors en `approuvee` (récap = plan préparé, sinon
  devis signé + métré) ; « Revenir à la vérification » la remet en `demandee` si le client n'avait rien envoyé.
  Suivi : webhook PUBLIC `/api/docage/webhook?token=DOCAGE_WEBHOOK_SECRET` (Docage ne signe pas → on
  RELIT toujours le statut, `synchroniserSignature`, client service_role) + bouton « Vérifier le statut » ; signé → PDF
  signé (`schema_signe`, partagé client) + preuve (`preuve_signature`, interne) joints, statut `signee`, notification.
  Refus / expiration → bandeau + notification, « Renvoyer ». Statuts Docage comparés par NOM (`normaliserStatut`).
  **Signature INTÉGRÉE à l'espace client (04/12/2026, marque blanche)** — mode par défaut quand l'ADV qui envoie a SA
  boîte Gmail connectée : parcours créé avec TOUS les emails Docage coupés (`integre`, `Notify…ByMail=false`) et
  `SignResultRedirectUrl` = `/espace/signature-retour?v=<validation>&statut={{TransactionMember_Status}}` ; le
  signataire est RELU chez Docage (`membreSignataire` : Docage remplace nos GUID) → `validations_chantier.docage_member_id`
  (0057). Le CRM envoie l'email Pergolab « Votre schéma de production est prêt à signer » (boîte de l'ADV, documents
  joints cochés à l'envoi → `partage=client`) vers `/espace/<jeton>#signature` : bloc « Action requise : signez » +
  iframe `app.docage.com/transactions/Sign?transactionMemberId=…` (`urlSignatureIntegree`) + lien plein écran. Retour :
  la route relit le statut (5 × 1,5 s) puis recharge la page parente (`?signature=ok|refus`) ; l'espace relit aussi
  Docage à chaque visite tant que c'est en cours (`RafraichirAuto`). Seul le code SMS / email vient encore de Docage.
  Fiche : « Envoyer au client pour signature » (fenêtre + documents), « Renvoyer l'email », « Voir comme le client ».
  Sans boîte Gmail de l'ADV : ancien mode (invitation Docage personnalisée). `parcoursComplet` = GET `/Transactions/{id}`.
  Code SMS REFUSÉ par Docage tant que l'organisation est « hors production » (compte démo) → repli automatique sur le
  code par email, brouillon refusé annulé ; canal retenu dans `docage_code_par` (0058) ; erreur Docage lisible au toast.
  Schéma SIGNÉ → email « ✅ Schéma signé — <client> » à toute l'équipe ACTIVE (boîte Google connectée de chacun, sinon
  login), PDF signé joint, depuis la boîte de l'ADV qui a envoyé (`emailEquipeSchemaSigne`, dans `after()`, une seule
  fois grâce à la garde `statut = approuvee`). Lien fiche = `NEXT_PUBLIC_APP_URL` sinon `VERCEL_PROJECT_PRODUCTION_URL`.
  **Liens envoyés aux clients** (accès espace, signature, retour Docage) : `lib/url-publique.ts` → `NEXT_PUBLIC_APP_URL`
  (= `https://espace.pergolab.fr`, CNAME OVH → Vercel, 09/12/2026) sinon hôte de la requête. Raison : SFR a rejeté
  (« 550 5.7.1 rejected per SPAM policy ») un email contenant un lien `*.vercel.app`.
  Avec Docage : plus de Drive ni d'email « presque validé » ; l'email ADV après validation client dit « déposer le schéma
  du fabricant puis Envoyer en signature ». Les emails au client partent de DOCAGE (compte email de la conseillère
  connecté dans Docage, modèle d'invitation Pergolab), pas du CRM. `DOCAGE_TEST=1` = parcours sans crédit ni valeur
  juridique. Banc d'essai : `npm run docage:test` (ping, envoyer, statut, telecharger, annuler, webhook <domaine>).
- Téléphones : affichés via `formatTelephone` (« 06 58 24 33 61 »), liens via `telHref` (+33…).
- **Suivi commercial** (`/suivi`, `lib/suivi-commercial.ts`) : Kanban de tout ce qui attend le client —
  Devis à envoyer · Envoyés < 14 j · 14–30 j (à relancer) · > 30 j (dernière relance / clôturer) · Acompte non
  reçu (signé, 0 encaissé, base TTC) · Solde à encaisser (posé, reste > 0). Date d'envoi = dernier `echanges`
  `devis_envoye`. Bouton « Relancé » = `logActivite(relance)` + relance à J+7 ; carte « à jour » (grisée) si contact
  < 7 j ou relance programmée. Défaut : MES dossiers ; admin : équipe / ADV. Pastille rouge dans la nav
  (`compteSuiviUrgent`, layout).
- **Aujourd'hui** (`/aujourdhui`, ex-Planning personnel) : files personnelles (RDV, relances, rappels,
  devis, sommeil ; schémas, acomptes, métrés, livraisons, poses, soldes, dossiers) + tâches + agenda Google.
- **Dashboard / Commercial / Comptabilité (admin)** : `dashboard/data.ts › getStats`,
  périodes = toutes années/mois présents (`?mois=YYYY`, `YYYY-MM`, défaut année en cours).
- **Options du configurateur** (`/reglages/options`, OUVERT À TOUS) : table
  `options_configurateur` (id = slug stable référencé par `devis.config.elements[].optionId`,
  label, type surface / surface_forfait / unite, prix, forfait, dimensions par défaut,
  position, actif). `OPTIONS` dans `sur-mesure.ts` = liste par défaut (amorçage 0035 +
  secours si table vide) ; les fonctions du moteur prennent `options` en paramètre,
  chargées par `getOptionsConfigurateur()` (éditeur : retirées incluses pour rouvrir
  une config). « Retirer » = `actif=false` (jamais de DELETE : les devis y font référence).
- **Poseurs** (`/reglages/poseurs`, OUVERT À TOUS) : table `poseurs` (nom, téléphone,
  actif) → `leads.poseur_id`. Sélecteur direct `PoseurSelect` dans l'en-tête de fiche,
  le bloc Chantier (hors mode édition) et la colonne « Poseur » de `/clients/tableau`.
  Nom affiché partout = poseur choisi, sinon ancienne saisie libre `equipe_pose`
  (conservée, libellée « Précision de pose »), sinon membre `pose_assigned_to`
  (« Métreur / suivi », sert à « Mes chantiers » du Planning). « Retirer » = `actif=false`
  (jamais de DELETE). Actions : `leads/[id]/poseur-actions.ts`.
- **Commentaires**, **Descriptions du devis** (`/reglages/sur-mesure`, OUVERT À TOUS :
  texte type par gamme / extra / option, injecté sur les lignes des nouveaux devis, lien
  « Descriptions types ↗ » depuis l'éditeur), **Catalogue produits** (`/reglages/produits`,
  OUVERT À TOUS depuis le 14/09/2026 : produits de « 2 · Options & produits »).
- **Nav** (04/12/2026) en 3 parties : logo → **Aujourd'hui** (`/aujourdhui`, accueil après connexion :
  files du jour prospects + clients — schémas, acomptes, métrés, livraisons, poses —, agenda Google, tâches ;
  ancien `/emploi-du-temps` redirigé) · **PROSPECTS** Kanban · Devis · Relances (`/relances`) ·
  **CLIENTS** Chantiers (`/clients`) · Suivi commercial (`/suivi`, pastille = relances + encaissements) ·
  Planning (`/planning` : métrés, livraisons, poses prévus non réalisés, en retard en tête) · **GESTION**
  (menu) Dashboard · Commercial · Comptabilité (admin) · Liste des fiches (`/liste`) · Encaissements ·
  Commentaires · Réglages. La partie active est encadrée (bordure verte autour du groupe). Relances / Encaissements /
  Suivi = même vue `suivi/suivi-vue.tsx` filtrée ; pastilles séparées (`compteSuiviUrgent`).
  Menu mobile en sections ; recherche globale flottante en bas (⌘K) → pages avec `pb-24/28`.

## Modèle de données (Drizzle, `src/db/schema.ts`)
profiles (id=auth.users, email, nom, role admin|membre, objectif_mensuel, **actif** — false = parti :
compte Supabase banni, absent des listes de choix, nom gardé dans l'historique) ·
stages (nom, **code**, position, couleur, cycle, is_gagnee, is_perdue) ·
leads (identité, source/campagne, stage_id, assigned_to, statut, montant HT,
**montant_ttc**, RDV, relance, métriques commerciales, acompte_encaisse,
paiement_espece, produit, pose (**poseur_id** → `poseurs`, pose_assigned_to = membre
métreur / suivi, equipe_pose = précision en texte libre),
adresse (client) / adresse_pose (si différente), **deleted_at**, raw_payload) ·
notes (conversation, mentions) · echanges (journal : appel, relance, email, etape,
devis_cree, devis_envoye, devis_accepte, attribution, suppression…) ·
devis (numero, montant HT, **montant_ttc**, **lignes** jsonb, **accepte_at**,
**config** jsonb, statut, external_id Pennylane) · factures (type acompte|solde,
montant_ht, **montant_ttc**, **lignes** par taux, statut draft|finalized|supprimee) ·
**paiements** (lead_id, date, montant, mode virement|cheque|cb|especes|financement|autre,
reference ; `leads.acompte_encaisse` / `paiement_espece` = SOMMES recalculées à
chaque écriture, `paiements-actions.ts`) · taches · documents · notifications ·
produits_catalogue · sur_mesure_mapping · options_configurateur · **poseurs** ·
**acces_client** · **validations_chantier** (RLS sans politique) · **parametres** (clé → jsonb) ;
`leads.metre`, `documents.partage`.
**Client pro** : `leads.entreprise` (raison
sociale) + `siret` + `tva_intracom` → Pennylane `company_customer` (type mémorisé dans
`pennylane_customer_type`) ; sinon `individual_customer`.

## Intégrations
- **Meta → CRM** : `POST /api/leads/inbound` (Bearer `INBOUND_WEBHOOK_SECRET`,
  comparaison à temps constant), dédoublonnage email / téléphone (chiffres),
  entrée en `a_traiter`. Seule route API publique dans `PUBLIC_PATHS`.
  **Code postal** : `normaliserCodePostal` (`lib/departements.ts`) à CHAQUE écriture
  (inbound, création, modification, champs en place) — Meta/Make envoient le CP en
  nombre, « 06000 » arrivait « 6000 » ⇒ département 60 ; 4 chiffres = zéro remis.
  Migration 0031 rattrape les données existantes.
  **Email de bienvenue** (`lib/email-bienvenue.ts`) : à chaque NOUVEAU lead inbound avec email (pas une
  re-soumission), dans `after()`, depuis la boîte partagée offre@pergolab.fr (connectée par l'admin dans
  Réglages → Boîtes Google, `parametres.boite_offre` ; activation `parametres.email_bienvenue.actif`) ;
  journal `echanges` type `email`. Contenu = arguments du site pergolab.fr (ne pas inventer de chiffres).
- **Pennylane** (`src/lib/pennylane.ts`) : client, devis (lignes recréées à chaque
  enregistrement), factures (une ligne HT par taux, `special_mention`), PDF, statut.
  Lignes relues : la description est TOUJOURS reprise (`descriptionTexteBrut` convertit
  JSON enrichi / HTML en texte) ; à l'envoi, une ligne avec texte CRM part en ligne
  libre (label + description) même si Pennylane l'avait liée à un `product_id`.
  **Source des lignes à l'ouverture d'un devis = l'instantané CRM** (`devis.lignes`,
  exactement ce qui a été envoyé au dernier enregistrement) ; Pennylane est relu en
  arrière-plan et, s'il diffère (`lib/devis-lignes.ts › memeLignes`), un bandeau
  propose « Reprendre les lignes Pennylane » — on n'écrase plus la composition (des
  options disparaissaient quand la relecture immédiate ramenait l'ancienne version).
  Après enregistrement : vérification différée (4 s) + `avertissement` serveur si
  Pennylane ne relit pas les mêmes lignes (loggé côté Vercel).
  **Dupliquer** repart de l'instantané CRM (`devis.lignes`), Pennylane seulement sans
  instantané. Pennylane place le kit (Pergola OU Carport) en tête (`isPergolaKit`).
  Les lignes des pergolas supplémentaires sont rattachées à leur configurateur au
  chargement (`rattacherSupplements`, sinon doublon au « Valider » / « Retirer »).
  **Suppression d'un devis** (`supprimerDevis`) : fiche, éditeur (menu Plus) et liste
  `/devis`, avec confirmation ; refusée si signé (CRM ou Pennylane) ; montant du lead
  recalculé (devis signé sinon plus récent restant) ; journal `devis_supprime`. Pennylane
  n'a PAS d'API de suppression de devis : le brouillon y reste (signalé à l'ADV).
- **Niventy OS → Meta** (`lib/niventy-os.ts › signalerSignatureOs`) : à chaque passage en
  « gagnée » (Kanban, `changerEtape`, « Tout modifier »), POST `NIVENTY_OS_STATUT_URL`
  (`…/api/leads/statut/<clientId>` de l'OS, Bearer `NIVENTY_OS_STATUT_TOKEN`) avec email + téléphone,
  dans `after()` ; l'OS passe le lead en « gagné » et son scénario « Remonter le lead à Meta »
  l'envoie à la Conversions API. Variables absentes → rien n'est envoyé. 404 (lead inconnu de l'OS,
  ex. saisi à la main) = normal.
- **Gmail / Agenda / Drive** (`email-actions.ts`, `google-calendar.ts`) : chaque membre connecte SA
  boîte Google dans **Réglages → Boîtes Google** (`/api/google/connect` → `/api/google/callback`,
  table `comptes_google` = refresh token par membre, RLS sans politique, migrations 0049-0050).
  Client OAuth « CRM Pergolab » du projet Google Cloud « crm pergolab » (`concise-hue-498713-s8`,
  type INTERNE, Gmail + Calendar + Drive activées). Scopes : gmail.send, gmail.readonly,
  calendar.events, drive (dépôt des schémas dans le Drive partagé « Schémas signés »).
  `resolveSender` / `allSenders` (`lib/email-sender.ts`, ASYNC) lisent la table, puis
  `GOOGLE_SENDERS` en secours. Le token agit sur SA boîte, `Reply-To` = ADV connecté.
  **Agenda (`lib/rdv-agenda.ts`, sens unique CRM → Google)** : « RDV fixé » / « Modifier le RDV » crée ou
  déplace l'évènement (client invité) dans l'agenda de l'ADV connecté ; l'évènement d'un collègue est
  retrouvé en essayant chaque boîte ; supprimé dans Google → recréé. Nouvel évènement (l'ancien reste en
  historique) si le RDV précédent est passé ou change de nature (téléphone ↔ physique / visio).
  « RDV à reprogrammer » et passage en perdu : évènement À VENIR supprimé, annulation envoyée au client
  (`annulerRdvAgenda`). « Tout modifier » ne resynchronise que si le RDV ou le statut change.

## Bibliothèques internes
`lib/devis-calc.ts` (TVA), `lib/devis-accepte.ts`, `lib/facturation.ts`,
`lib/pipeline.ts` + `pipeline-server.ts`, `lib/format.ts` (euros, cents, dates Paris,
`moisLabelFr`), `lib/ouvrir-dans.ts` (ouvrir un lien asynchrone), `lib/use-auto-refresh.ts`,
`components/confirm-dialog.tsx` (jamais `confirm()` natif), `components/data-table.tsx`
(`FilterSelect`, `Td`).

## Commandes
`npm run dev` · `npm run build` · `npm run lint` · `npx tsc --noEmit` ·
`npm run db:generate` · `npm run db:migrate` · `npm run db:seed` (étapes + codes) ·
`npm run db:setup-rls` · `npm run db:seed-leads` (démo) · `npm run db:studio`.
Dev depuis une autre machine : `allowedDevOrigins` dans `next.config.ts`.

## Sécurité (audit du 09/12/2026, lot 1)
- **Toute server action exportée commence par `await exigerUtilisateur()`** (ou `exigerAdmin()`),
  `lib/current-user.ts` : une server action est un point d'entrée HTTP public, le proxy ne suffit
  pas. `currentProfile()` = null sans ligne `profiles` ou si `actif = false` (plus de repli
  « membre ») ; `(app)/layout.tsx` renvoie alors sur `/login?refus=1` (le proxy ferme la session),
  le login refuse ces comptes. Code appelé hors session (espace client, webhooks, `after()`) :
  JAMAIS une action gardée → fonction de `lib/` (ex. `lib/options-configurateur.ts`).
- Proxy : images de `/public` exclues À LA RACINE seulement (avant : `/leads/x.png` échappait au
  contrôle) ; sans session, tout POST hors routes publiques = 401 (pas seulement `next-action`).
- Next ≥ 16.5.1 (GHSA-6gpp-xcg3-4w24, contournement du proxy). `shadcn` = devDependency (CLI).
- Lot 3 : en-têtes (`next.config.ts` : anti-clickjacking `frame-ancestors 'none'` SAUF
  `/espace/signature-retour` chargée dans l'iframe Docage, nosniff, HSTS, `poweredByHeader: false`) ;
  en-têtes d'email passés par `enteteSur` (`lib/gmail.ts`, refuse CR/LF : sinon Bcc injecté) ;
  webhook Meta : champs nettoyés (caractères de contrôle, 500 car.), email invalide ignoré ;
  `/espace/connexion` : créneau réservé ATOMIQUEMENT (2 min), 5 envois / 24 h / fiche, 30 / h au total ;
  contrôle d'Origin commun `lib/origine.ts` (« null » = refusé, plus de 500).

## Notes techniques
- Client DB : singleton `max: 1` (pooler session, port 5432 en local) ; prod Vercel :
  pooler transaction (6543).
- Composants client n'importent JAMAIS un module serveur (db) : séparer les
  définitions pures (ex. `clients/phases-meta.ts` vs `phases.ts`).
- Thème sombre non activé (tokens `.dark` = défauts shadcn, non brandés).
