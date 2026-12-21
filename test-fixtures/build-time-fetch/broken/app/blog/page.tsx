export default async function BlogPage() {
  // Runs during next build: nothing is listening on localhost there.
  const res = await fetch("http://localhost:3000/api/posts");
  const posts: { id: string; title: string }[] = await res.json();
  return <ul>{posts.map((p) => <li key={p.id}>{p.title}</li>)}</ul>;
}
