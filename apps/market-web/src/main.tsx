import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PRODUCT_IDENTITY } from "@open-chatgpt-skin/product-identity";
import { BrowserRouter } from "react-router-dom";
import { MarketApp } from "./App.js";
import { AuthProvider } from "./auth.js";
import "./styles.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error(`${PRODUCT_IDENTITY.productName} market root element is missing`);
}

createRoot(rootElement).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <MarketApp />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
