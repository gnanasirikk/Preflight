"use client";
import { useEffect, useState } from "react";

export default function SettingsPage() {
  const [theme, setTheme] = useState("light");
  useEffect(() => {
    setTheme(localStorage.getItem("theme") ?? "light");
  }, []);
  const save = () => localStorage.setItem("theme", theme);
  return <button onClick={save}>Theme: {theme}</button>;
}
