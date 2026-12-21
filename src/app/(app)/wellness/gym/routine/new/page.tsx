import { redirect } from "next/navigation";

// Send old Wellness links to the family medical records area.
export default function WellnessRedirect() {
  redirect("/family");
}
