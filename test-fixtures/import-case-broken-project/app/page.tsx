// Broken: works on macOS, fails on Vercel's case-sensitive Linux build.
import Button from "@/components/Button"; // file is components/button.tsx
import { formatPrice } from "../lib/utils"; // file is lib/Utils.ts

export default function Page() {
  return <main>{formatPrice(5)} <Button /></main>;
}
