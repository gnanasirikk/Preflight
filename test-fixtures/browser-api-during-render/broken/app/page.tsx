import { isMobile } from "../lib/device";

export default function Home() {
  return <p>{isMobile ? "mobile" : "desktop"}</p>;
}
