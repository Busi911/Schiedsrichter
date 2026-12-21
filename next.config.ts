import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfkit lädt seine Font-Metrik-Dateien (.afm) zur Laufzeit relativ zu
  // __dirname vom Dateisystem — beim Bundling durch Turbopack/Webpack wird
  // dieser Pfad ungültig. Deshalb hier vom Bundling ausschließen und normal
  // per node_modules require() laden.
  // ExcelJS lädt über unzipper optional S3-Module. Die App verarbeitet lokale Puffer.
  serverExternalPackages: ["pdfkit", "exceljs"],
  // Logo-Upload (siehe logoHochladen in admin/einstellungen/actions.ts):
  // Handyfotos sind größer als das Standardlimit von 1 MB für Server Actions.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
};

export default nextConfig;
