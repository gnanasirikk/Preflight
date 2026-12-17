// Broken: API_URL and CDN_URL have no default. If either is missing in Vercel,
// new URL(undefined) throws and the build fails.
module.exports = {
  env: { API_URL: process.env.API_URL },
  images: {
    remotePatterns: [{ hostname: new URL(process.env.CDN_URL).hostname }],
  },
  reactStrictMode: process.env.NODE_ENV !== "production",
};
