/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [{ protocol: "https", hostname: new URL(process.env.NEXT_PUBLIC_SITE_URL).hostname }],
  },
};
export default nextConfig;
