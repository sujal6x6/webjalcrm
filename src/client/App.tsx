import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, ToastProvider, useAuth } from "./lib/app";
import { PageLoader } from "./components/ui";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Leads from "./pages/Leads";
import LeadDetail from "./pages/LeadDetail";
import Clients from "./pages/Clients";
import ClientDetail from "./pages/ClientDetail";
import Settings from "./pages/Settings";
import Projects from "./pages/Projects";
import ProjectDetail from "./pages/ProjectDetail";
import FollowupsPage from "./pages/FollowupsPage";
import Services from "./pages/Services";
import Invoices from "./pages/Invoices";
import InvoiceEditor from "./components/InvoiceEditor";
import { TaxInvoiceDetail, ProformaDetail } from "./pages/InvoiceDetail";
import Payments from "./pages/Payments";
import Expenses from "./pages/Expenses";
import Reports from "./pages/Reports";
import Notifications from "./pages/Notifications";

function Gate() {
  const { user, loading } = useAuth();
  if (loading) return <PageLoader />;
  if (!user) return <Login />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="leads" element={<Leads />} />
        <Route path="leads/:id" element={<LeadDetail />} />
        <Route path="clients" element={<Clients />} />
        <Route path="clients/:id" element={<ClientDetail />} />
        <Route path="projects" element={<Projects />} />
        <Route path="projects/:id" element={<ProjectDetail />} />
        <Route path="followups" element={<FollowupsPage />} />
        {user.role === "super_admin" && <>
          <Route path="invoices" element={<Invoices />} />
          <Route path="invoices/tax/new" element={<InvoiceEditor kind="tax" />} />
          <Route path="invoices/tax/:id/edit" element={<InvoiceEditor kind="tax" />} />
          <Route path="invoices/tax/:id" element={<TaxInvoiceDetail />} />
          <Route path="invoices/proforma/new" element={<InvoiceEditor kind="proforma" />} />
          <Route path="invoices/proforma/:id/edit" element={<InvoiceEditor kind="proforma" />} />
          <Route path="invoices/proforma/:id" element={<ProformaDetail />} />
          <Route path="payments" element={<Payments />} />
          <Route path="expenses" element={<Expenses />} />
          <Route path="reports" element={<Reports />} />
        </>}
        <Route path="services" element={user.role === "super_admin" ? <Services /> : <Navigate to="/" replace />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return <BrowserRouter><ToastProvider><AuthProvider><Gate /></AuthProvider></ToastProvider></BrowserRouter>;
}
