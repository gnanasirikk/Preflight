import { getPosts } from "@/lib/posts";

export default async function Home() {
  const posts = await getPosts();
  return <p>{posts.length} posts</p>;
}
