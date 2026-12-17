// Fixed: every value has a default or is only compared.
module.exports = {
  env: { API_URL: process.env.API_URL ?? "https://api.example.com" },
  images: {
    remotePatterns: [{ hostname: new URL(process.env.CDN_URL || "https://cdn.example.com").hostname }],
  },
  reactStrictMode: process.env.NODE_ENV !== "production",
  poweredByHeader: process.env.SHOW_POWERED_BY === "true",
};
