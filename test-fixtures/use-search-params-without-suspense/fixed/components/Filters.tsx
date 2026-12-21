"use client";
import { useSearchParams } from "next/navigation";

export default function Filters() {
  const sort = useSearchParams().get("sort") ?? "new";
  return <p>Sorted by {sort}</p>;
}
