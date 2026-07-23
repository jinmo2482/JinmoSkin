import { Navigate, Route, Routes } from "react-router-dom";
import {
  AdminLayout,
  AdminLoginPage,
  AdminThemeDetailPage,
  AdminThemeListPage,
  AdminUploadPage,
  AdminValidationPage,
  ProtectedAdminRoute,
} from "./admin-pages.js";
import {
  DownloadPromptPage,
  HomePage,
  ThemeDetailPage,
  ThemeListPage,
} from "./public-pages.js";
import {
  NotFoundPage,
  ServiceUnavailablePage,
  SiteShell,
} from "./ui.js";

export function MarketApp() {
  return (
    <Routes>
      <Route element={<SiteShell />}>
        <Route index element={<HomePage />} />
        <Route path="themes" element={<ThemeListPage />} />
        <Route path="themes/:slug" element={<ThemeDetailPage />} />
        <Route path="themes/:slug/download" element={<DownloadPromptPage />} />
        <Route path="service-unavailable" element={<ServiceUnavailablePage />} />
        <Route path="admin/login" element={<AdminLoginPage />} />
        <Route path="admin" element={<ProtectedAdminRoute />}>
          <Route element={<AdminLayout />}>
            <Route index element={<Navigate to="themes" replace />} />
            <Route path="themes" element={<AdminThemeListPage />} />
            <Route path="themes/upload" element={<AdminUploadPage />} />
            <Route path="themes/:id" element={<AdminThemeDetailPage />} />
            <Route path="themes/:id/validation" element={<AdminValidationPage />} />
          </Route>
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
