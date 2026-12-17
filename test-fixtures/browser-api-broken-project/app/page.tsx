// Broken: a Server Component (no "use client") reading browser-only globals.
export default function Page() {
  const theme = localStorage.getItem("theme");
  return <main data-theme={theme}>{window.location.href}</main>;
}
