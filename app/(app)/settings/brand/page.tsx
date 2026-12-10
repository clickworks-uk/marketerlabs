import { redirect } from "next/navigation";

/**
 * Brand has moved from a settings page to its own department, and services
 * to their own page. The old URL redirects rather than 404ing, because it
 * will be in people's history and in links.
 */
export default function LegacyBrandSettingsPage() {
  redirect("/brand");
}
