import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin();

const maxUploadSizeMb = parseInt(process.env.MAX_UPLOAD_SIZE_MB || "500", 10);
const maxUploadSizeBytes = (Number.isNaN(maxUploadSizeMb) ? 500 : maxUploadSizeMb) * 1024 * 1024;

const nextConfig: NextConfig = {
  output: "standalone",
  experimental: {
    proxyClientMaxBodySize: maxUploadSizeBytes,
  },
  // Carbon component styles are pre-built into app/carbon.css via a separate
  // script (node build-carbon-css.mjs). We do NOT @use '@carbon/react' in
  // globals.scss because Next.js 16 Turbopack's sass-loader does not
  // properly support the relative @forward/@use chains inside @carbon/styles.
};

export default withNextIntl(nextConfig);
