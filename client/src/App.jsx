import { Navigate, Route, Routes, useLocation, useParams, useSearchParams } from "react-router-dom";
import { useLiveUpdates } from "./services/live";
import "./pages/Workspace.css";
import { useAuth } from "./context/AuthContext";
import MainLayout from "./components/Layouts/MainLayout";
import { AppBootloader, RouteProgress } from "./components/LoadingStates";
import Signup from "./auth/pages/signup";
import Login from "./auth/pages/login";
import RoleSelection from "./auth/pages/roleSelection";
import Dashboard from "./pages/Dashboard";
import Profile from "./pages/Profile";
import EditProperty from "./pages/EditProperty";
import PgRoomManagement from "./pages/PgRoomManagement";
import ForgotPassword from "./auth/pages/forgotPassword";
import { BrowseProperties, OwnerProperties, PostProperty } from "./pages/Properties";
import Chat from "./pages/Chat";
import Inbox from "./pages/Inbox";
import PropertyDetails from "./pages/PropertyDetails";
import NotFound from "./pages/NotFound";
import CompleteProfile from "./pages/CompleteProfile";
import VerifyPhone from "./auth/pages/VerifyPhone";
import Notifications from "./pages/Notifications";
import PaymentReturn from "./pages/PaymentReturn";
import AdminPayments from "./pages/AdminPayments";
import LocationIntelligence from "./pages/LocationIntelligence";
import OwnerAiInsights from "./pages/OwnerAiInsights";
import SavedProperties from "./pages/SavedProperties";

const ProtectedRoute = ({ children, needsRole = false }) => {
  const { user, isLoading } = useAuth();
  const { pathname } = useLocation();
  if (isLoading) return <AppBootloader />;
  if (!user) {
    const preserveDestination = ["/messages/chat", "/notifications", "/payments"].includes(pathname);
    return <Navigate to={preserveDestination ? `/login?redirect=${encodeURIComponent(pathname)}` : "/login"} replace />;
  }
  if (user.role !== "admin" && pathname !== "/complete-profile" && user.profileComplete !== true) {
    return <Navigate to="/complete-profile" replace />;
  }
  if (needsRole && !user.role) return <Navigate to="/choose-role" replace />;
  return children;
};

const RoleRoute = ({ role, children, allowAdmin = false }) => {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const activeRole = isAdmin ? "admin" : (user?.activeRole || (user?.role === "seller" ? "owner" : user?.role === "buyer" ? "tenant" : user?.role));
  return activeRole === role || (allowAdmin && isAdmin)
    ? children
    : <Navigate to={isAdmin ? "/admin/payments" : activeRole === "owner" ? "/seller" : "/buyer"} replace />;
};

const LegacyMessageRedirect = () => {
  const { propertyId } = useParams();
  const [searchParams] = useSearchParams();
  return <Navigate to="/messages/chat" replace state={{ propertyId, participant: searchParams.get("participant") || "" }} />;
};

function AppRoutes() {
  const { user, phoneVerification, googleRegistration } = useAuth();
  const location = useLocation();
  const role = user?.role === "admin" ? "admin" : (user?.activeRole || user?.role);
  const home = !user?.firstName || !user?.lastName || !user?.city ? "/complete-profile"
    : role === "admin" ? "/admin/payments" : !role ? "/choose-role"
      : ["owner", "seller"].includes(role) ? "/seller" : "/buyer";
  if ((phoneVerification || googleRegistration) && location.pathname !== "/verify-mobile") {
    return <Navigate to="/verify-mobile" replace />;
  }
  return <>
    <RouteProgress />
    <Routes>
    <Route path="/" element={user ? <Navigate to={home} replace /> : <Signup />} />
    <Route path="/signup" element={<Signup />} />
    <Route path="/login" element={<Login />} />
    <Route path="/forgot-password" element={<ForgotPassword />} />
    <Route path="/choose-role" element={<ProtectedRoute><RoleSelection /></ProtectedRoute>} />
    <Route path="/complete-profile" element={<ProtectedRoute><CompleteProfile /></ProtectedRoute>} />
    <Route path="/verify-mobile" element={<VerifyPhone />} />
    <Route path="/properties" element={<><MainLayout /><BrowseProperties /></>} />
    <Route path="/properties/:propertyId" element={<><MainLayout /><PropertyDetails /></>} />
    <Route element={<ProtectedRoute needsRole><MainLayout /></ProtectedRoute>}>
      <Route path="/buyer" element={<RoleRoute role="tenant"><Dashboard role="buyer" /></RoleRoute>} />
      <Route path="/buyer/location-intelligence" element={<RoleRoute role="tenant"><LocationIntelligence /></RoleRoute>} />
      <Route path="/buyer/liked" element={<RoleRoute role="tenant"><SavedProperties /></RoleRoute>} />
      <Route path="/seller" element={<RoleRoute role="owner"><Dashboard role="seller" /></RoleRoute>} />
      <Route path="/seller/ai-insights" element={<RoleRoute role="owner"><OwnerAiInsights /></RoleRoute>} />
      <Route path="/profile" element={<Profile />} />
      <Route path="/seller/properties" element={<OwnerProperties />} />
      <Route path="/seller/properties/:propertyId/rooms" element={<RoleRoute role="owner" allowAdmin><PgRoomManagement /></RoleRoute>} />
      <Route path="/seller/properties/:propertyId/edit" element={<RoleRoute role="owner"><EditProperty /></RoleRoute>} />
      <Route path="/seller/new-property" element={<PostProperty />} />
      <Route path="/messages/chat" element={<Chat />} />
      <Route path="/messages/:propertyId" element={<LegacyMessageRedirect />} />
      <Route path="/messages" element={<Inbox />} />
      <Route path="/payments" element={<PaymentReturn />} />
      <Route path="/admin" element={<RoleRoute role="admin"><Navigate to="/admin/payments" replace /></RoleRoute>} />
      <Route path="/admin/payments" element={<RoleRoute role="admin"><AdminPayments /></RoleRoute>} />
      <Route path="/notifications" element={<Notifications />} />
    </Route>
    <Route path="*" element={<NotFound />} />
    </Routes>
  </>;
}

function App() {
  const { isLoading, user } = useAuth();
  useLiveUpdates(user?.id);
  if (isLoading) return <AppBootloader />;
  return <AppRoutes />;
}

export default App;
