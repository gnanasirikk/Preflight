import { Suspense } from "react";
import Filters from "@/components/Filters";

export default function ShopPage() {
  return <main><Suspense fallback={null}><Filters /></Suspense></main>;
}
