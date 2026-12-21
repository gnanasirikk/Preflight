/** @type {import('next').NextConfig} */
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const nextConfig = {
  images: {
    remotePatterns: [{ protocol: "https", hostname: new URL(siteUrl).hostname }],
  },
};
export default nextConfig;
