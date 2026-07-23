import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { PRODUCT_IDENTITY } from
  "../../packages/product-identity/src/index.js";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function productIdentityHtml(): Plugin {
  const replacements = {
    "__PRODUCT_NAME__": PRODUCT_IDENTITY.productName,
    "__PRODUCT_DESCRIPTION__": PRODUCT_IDENTITY.descriptionEn,
    "__PRODUCT_DISCLAIMER__": PRODUCT_IDENTITY.disclaimer,
  } as const;
  return {
    name: "jinmoskin-market-product-identity-html",
    transformIndexHtml(html) {
      return Object.entries(replacements).reduce(
        (result, [token, value]) => result.replaceAll(token, escapeHtml(value)),
        html,
      );
    },
  };
}

export default defineConfig({
  plugins: [productIdentityHtml(), react()],
  resolve: {
    alias: {
      "@open-chatgpt-skin/market-core/contracts": fileURLToPath(
        new URL("../../packages/market-core/src/contracts.ts", import.meta.url),
      ),
      "@open-chatgpt-skin/product-identity": fileURLToPath(
        new URL("../../packages/product-identity/src/index.ts", import.meta.url),
      ),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3000",
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // Commercial media must remain a standalone file so verify-market can
    // compare its complete bytes with the approved asset-policy hash.
    assetsInlineLimit: 0,
  },
});
