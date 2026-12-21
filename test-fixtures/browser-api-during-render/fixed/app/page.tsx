"use client";
import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { isMobile } from "../lib/device";

const subscribe = (cb: () => void) => { window.addEventListener("resize", cb); return () => window.removeEventListener("resize", cb); };

export default function Home() {
  const [open, setOpen] = useState(false);
  // getSnapshot runs only in the browser; the server uses the third argument
  const width = useSyncExternalStore(subscribe, () => window.innerWidth, () => 0);
  const [saved] = useState(() => {
    try { return localStorage.getItem("saved"); } catch { return null; }
  });
  return (
    <>
      <button onClick={() => setOpen(true)}>{isMobile() ? "mobile" : "desktop"} {width} {saved}</button>
      {open && createPortal(<div>Menu</div>, document.body)}
    </>
  );
}
