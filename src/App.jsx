import { useEffect, useState } from "react";
import { refreshOrders } from "./data/orders.js";
import { Routes, Route } from "react-router-dom";
import PortalHub from "./views/PortalHub.jsx";
import ManagerDashboard from "./views/ManagerDashboard.jsx";
import CashierScreen from "./views/CashierScreen.jsx";
import CustomerKiosk from "./views/CustomerKiosk.jsx";
import KitchenDisplay from "./views/KitchenDisplay.jsx";
import AssistantChat from "./components/AssistantChat.jsx";
import ProtectedRoute from "./components/ProtectedRoute.jsx";

/**
 * Routes for the five views. Staff views are wrapped in ProtectedRoute with the
 * roles allowed to open them; the kiosk is public. The assistant chat shows on
 * every page.
 */
export default function App() {
  const [chatResetKey, setChatResetKey] = useState(0);
  const [language, setLanguage] = useState("EN");
  function resetAssistant() { setChatResetKey((previous) => previous + 1);}
  useEffect(() => {
    // Refresh cached database orders for Manager, Kitchen, and Cashier.
    const sync = () => refreshOrders().catch((error) => console.warn("Order sync:", error.message));
    sync();
    const interval = window.setInterval(sync, 5000);
    return () => window.clearInterval(interval);
  }, []);
  return (
    <>
    <Routes>
      <Route path="/" element={<PortalHub />} />

      <Route
        path="/manager"
        element={
          <ProtectedRoute allowedRoles={["manager"]}>
            <ManagerDashboard />
          </ProtectedRoute>
        }
      />

      <Route
        path="/cashier"
        element={
          <ProtectedRoute allowedRoles={["cashier", "manager"]}>
            <CashierScreen />
          </ProtectedRoute>
        }
      />

      <Route
        path="/kiosk"
        element={
          <>
            <CustomerKiosk onResetAssistant={resetAssistant} language={language} setLanguage={setLanguage}/>
            <AssistantChat key={chatResetKey} language={language}/>
          </>
        }
      />

      <Route
        path="/kitchen"
        element={
          <ProtectedRoute allowedRoles={["kitchen", "manager"]}>
            <KitchenDisplay />
          </ProtectedRoute>
        }
      />
    </Routes>
    </>
  );
}
