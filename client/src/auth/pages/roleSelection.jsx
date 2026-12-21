import AccountStatus from "../../components/AccountStatus";
import BrandLogo from "../../components/BrandLogo";
import { useState } from "react";
import toast from "react-hot-toast";
import { useNavigate } from "react-router-dom";
import { selectUserRole } from "../../services/authApi";
import { useAuth } from "../../context/AuthContext";
import { BusyLabel } from "../../components/LoadingStates";
import "../auth.css";

const RoleSelection = () => {
  const [saving, setSaving] = useState("");
  const { user, updateUser } = useAuth();
  const navigate = useNavigate();
  const chooseRole = async (role) => {
    try { setSaving(role); const response = await selectUserRole(role); updateUser(response.user); toast.success(response.message); const postAuthRedirect = sessionStorage.getItem("letsrento_post_auth_redirect"); sessionStorage.removeItem("letsrento_post_auth_redirect"); navigate(postAuthRedirect?.startsWith("/properties/") ? postAuthRedirect : role === "tenant" ? "/buyer" : "/seller", { replace: true }); }
    catch (error) { toast.error(error.response?.data?.message || "Could not save your choice"); }
    finally { setSaving(""); }
  };
  return <main className="role-page"><section className="role-card"><BrandLogo className="brand-centered" /><div className="mb-2"><AccountStatus user={user} /></div><h1>What brings you to LetsRento{user?.firstName ? `, ${user.firstName}` : ""}?</h1><p className="role-intro">Choose your primary goal. You can update it later from your profile.</p><div className="role-options">
    <button className="role-option" onClick={() => chooseRole("tenant")} disabled={Boolean(saving)}><span className="role-option__icon role-option__icon--buyer"><i className="bi bi-search-heart" /></span><span><strong>I'm looking for a home</strong><small>Browse verified rental properties and contact owners directly.</small></span><BusyLabel busy={saving === "tenant"} label="Saving…"><i className="bi bi-arrow-right" /></BusyLabel></button>
    <button className="role-option" onClick={() => chooseRole("owner")} disabled={Boolean(saving)}><span className="role-option__icon role-option__icon--seller"><i className="bi bi-house-add" /></span><span><strong>I want to list my property</strong><small>Reach genuine renters and manage your rental listing.</small></span><BusyLabel busy={saving === "owner"} label="Saving…"><i className="bi bi-arrow-right" /></BusyLabel></button>
  </div></section></main>;
};
export default RoleSelection;
