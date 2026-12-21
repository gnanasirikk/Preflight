export default async function Home() {
  // Rendered per request, so it never runs during the build.
  const res = await fetch("https://api.example.com/stats", { cache: "no-store" });
  const stats = await res.json();
  return <p>{stats.count}</p>;
}
