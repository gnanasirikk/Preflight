import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

export const env = createEnv({
  // Optional at build time; the code that uses them checks they are set.
  server: { DATABASE_URL: z.string().url().optional(), STRIPE_SECRET_KEY: z.string().optional() },
  client: { NEXT_PUBLIC_SITE_URL: z.string().url().default("http://localhost:3000") },
  runtimeEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  },
});
