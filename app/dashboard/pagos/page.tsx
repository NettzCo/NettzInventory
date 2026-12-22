import { redirect } from "next/navigation";

// Pagos adelantados ahora vive dentro del módulo Prepago.
export default function PagosPage() {
  redirect("/dashboard/prepago");
}
