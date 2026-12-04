import { redirect } from "next/navigation";

// Ancien « Planning » personnel → page d'accueil « Aujourd'hui ».
export default function EmploiDuTemps() {
  redirect("/aujourdhui");
}
