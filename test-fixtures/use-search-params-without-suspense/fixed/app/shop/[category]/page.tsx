import Filters from "@/components/Filters";

// A [category] route without generateStaticParams is rendered per request, not prerendered.
export default function CategoryPage() {
  return <Filters />;
}
