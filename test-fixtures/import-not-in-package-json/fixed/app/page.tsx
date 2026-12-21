import "server-only";
import { readFileSync } from "fs";
import path from "node:path";
import { format } from "date-fns";
import { greeting } from "@/lib/greeting";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Home" };

export default function Page() {
  const notes = readFileSync(path.join(process.cwd(), "notes.txt"), "utf-8");
  return <p>{greeting} {format(new Date(), "PPP")} {notes}</p>;
}
