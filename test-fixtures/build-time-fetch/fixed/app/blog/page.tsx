import { listPosts } from "@/lib/db";

export default async function BlogPage() {
  const posts = await listPosts();
  return <ul>{posts.map((p) => <li key={p.id}>{p.title}</li>)}</ul>;
}
