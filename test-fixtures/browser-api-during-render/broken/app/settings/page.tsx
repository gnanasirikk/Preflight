"use client";

export default function SettingsPage() {
  // Runs during prerendering on the server too: "localStorage is not defined"
  const theme = localStorage.getItem("theme") ?? "light";
  return <p>Theme: {theme}</p>;
}
