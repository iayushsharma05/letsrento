import { useState } from "react";
import toast from "react-hot-toast";
import { Link, useNavigate } from "react-router-dom";
import AccountStatus from "../components/AccountStatus";
import { switchAccount, updateProfilePicture } from "../services/authApi";
import { useAuth } from "../context/AuthContext";
import { BusyLabel } from "../components/LoadingStates";
import PhoneSecuritySettings from "../auth/components/PhoneSecuritySettings";
import VerifiedBadge from "../components/VerifiedBadge";
import ProfilePhotoPreview from "../components/ProfilePhotoPreview";

const Profile = () => {
  const { user, updateUser } = useAuth();
  const [savingRole, setSavingRole] = useState("");
  const [uploadingPicture, setUploadingPicture] = useState(false);
  const navigate = useNavigate();
  const initials = `${user?.firstName?.[0] || ""}${user?.lastName?.[0] || ""}`;
  const activeRole = user?.activeRole || user?.role;

  const changeMode = async (role) => {
    if (role === activeRole) return;
    try {
      setSavingRole(role);
      const response = await switchAccount(role);
      updateUser(response.user);
      toast.success(`Switched to ${role === "tenant" ? "tenant" : "owner"} mode.`);
      navigate(role === "tenant" ? "/buyer" : "/seller");
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not change mode");
    } finally {
      setSavingRole("");
    }
  };

  const uploadPicture = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      toast.error("Choose a JPG, PNG, or WebP image.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Profile pictures must be 5 MB or smaller.");
      return;
    }
    try {
      setUploadingPicture(true);
      const response = await updateProfilePicture(file);
      updateUser(response.user);
      toast.success("Profile picture updated.");
    } catch (error) {
      toast.error(error.response?.data?.message || "Could not update your profile picture.");
    } finally {
      setUploadingPicture(false);
    }
  };

  return (
    <main className="dashboard-page">
      <div className="container py-5 profile-page">
        <p className="eyebrow">Your account</p>
        <h1>Profile</h1>
        <section className="profile-card profile-card-expanded">
          <header className="profile-identity">
            <div className="profile-avatar-upload">
              {user?.profilePicture
                ? <ProfilePhotoPreview className="profile-avatar-photo" src={user.profilePicture} alt={`${user.firstName} ${user.lastName || ""}`.trim()} fallbackInitials={initials} />
                : initials ? <span className="profile-initials-avatar profile-avatar-photo">{initials.toUpperCase()}</span> : <img src="/icon-192.png?v=3" alt="LetsRento" />}
              <label htmlFor="profile-picture" aria-label="Change profile picture">
                <i className={`bi ${uploadingPicture ? "bi-hourglass-split" : "bi-camera-fill"}`} aria-hidden="true" />
              </label>
              <input id="profile-picture" type="file" accept="image/jpeg,image/png,image/webp" onChange={uploadPicture} disabled={uploadingPicture} />
            </div>
            <div className="profile-identity-copy">
              <h2>{user?.firstName} {user?.lastName} {user?.isPhoneVerified && <VerifiedBadge />}</h2>
              <p><i className="bi bi-envelope" /> {user?.email || "No email added"}</p>
              <div className="profile-badges">
                <AccountStatus user={user} />
                <span className="profile-mode-badge"><i className="bi bi-person-badge" /> {activeRole === "owner" || activeRole === "seller" ? "Owner mode" : "Tenant mode"}</span>
              </div>
            </div>
            <label className="btn btn-outline-primary profile-photo-button" htmlFor="profile-picture">
              <BusyLabel busy={uploadingPicture} label="Uploading picture…">Change picture</BusyLabel>
            </label>
          </header>

          {!user.profileComplete ? (
            <Link to="/complete-profile" state={{ fromProfile: true }} className="profile-complete-link">
              Complete profile <i className="bi bi-arrow-right" aria-hidden="true" />
            </Link>
          ) : null}

          <div className="profile-info-grid" aria-label="Account details">
            <div><span>Username</span><strong>{user?.username ? `@${user.username}` : "Not set"} {user?.isPhoneVerified && <VerifiedBadge />}</strong></div>
            <div><span>City</span><strong>{user?.city || "Not set"}</strong></div>
            <div><span>Gender</span><strong>{user?.gender || "Not specified"}</strong></div>
            {user?.createdAt && <div><span>Member since</span><strong>{new Date(user.createdAt).toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</strong></div>}
          </div>

          {user?.role !== "admin" && <PhoneSecuritySettings />}

          <section className="profile-mode-section">
            <h3>Switch your mode</h3>
            <p>Use one account as a tenant or a property owner. You can switch modes whenever you need.</p>
            <div className="mode-switch">
              <button className={activeRole === "tenant" || user?.role === "buyer" ? "active" : ""} disabled={Boolean(savingRole)} onClick={() => changeMode("tenant")}><BusyLabel busy={savingRole === "tenant"} label="Switching…"><i className="bi bi-search-heart" /> Tenant</BusyLabel></button>
              <button className={activeRole === "owner" || user?.role === "seller" ? "active" : ""} disabled={Boolean(savingRole)} onClick={() => changeMode("owner")}><BusyLabel busy={savingRole === "owner"} label="Switching…"><i className="bi bi-house-add" /> Owner</BusyLabel></button>
            </div>
          </section>
        </section>
      </div>
    </main>
  );
};

export default Profile;
