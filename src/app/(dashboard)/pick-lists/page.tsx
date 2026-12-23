import { redirect } from "next/navigation";

export const metadata = { title: "Pick Lists" };

export default function PickListsPage() {
  redirect("/orders?tab=ready");
}
