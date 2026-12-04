import { redirect } from "next/navigation";

// Écran d'accueil = « Aujourd'hui » (tâches du jour + agenda), cohérent avec le
// logo de la barre de navigation.
export default function Home() {
  redirect("/aujourdhui");
}
