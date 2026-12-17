"use client";
// Fixed: marked as a client component and reads the browser API after mount.
import { useEffect, useState } from "react";

export default function SettingsPage() {
  const [theme, setTheme] = useState<string | null>(null);
  useEffect(() => {
    setTheme(localStorage.getItem("theme"));
    document.title = "Settings";
  }, []);
  return <main data-theme={theme ?? "light"}>{typeof window === "undefined" ? "" : window.location.pathname}</main>;
}
