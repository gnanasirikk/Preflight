// Fixed: import paths match the files' exact casing.
import Button from "@/components/button";
import { formatPrice } from "../lib/Utils";

export default function Page() {
  return <main>{formatPrice(5)} <Button /></main>;
}
