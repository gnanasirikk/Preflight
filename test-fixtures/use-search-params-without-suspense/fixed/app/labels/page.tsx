"use client";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

function Labels() {
  const ids = useSearchParams().get("ids") ?? "";
  return <p>{ids}</p>;
}

export default function LabelsPage() {
  return <Suspense><Labels /></Suspense>;
}
