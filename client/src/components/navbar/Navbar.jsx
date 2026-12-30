import BrandLogo from "../BrandLogo";
import { useEffect, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { navLinks } from "./NavLinks";
import { getUnreadNotificationCount } from "../../services/propertyApi";
import { BusyLabel } from "../LoadingStates";
import "./Nav.css";

const Navbar = () => {
    const { user, signOut } = useAuth();
    const [darkMode, setDarkMode] = useState(() => localStorage.getItem("letsrento-theme") === "dark");
    const [unreadNotifications, setUnreadNotifications] = useState(0);
    const [loadingNotificationCount, setLoadingNotificationCount] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const [loggingOut, setLoggingOut] = useState(false);
    const navigate = useNavigate();
    const location = useLocation();

    const activeRole = user?.role === "admin" ? "admin" : (user?.activeRole || (user?.role === "tenant" ? "tenant" : user?.role === "owner" ? "owner" : user?.role));
    const role = user ? (activeRole === "owner" || activeRole === "seller" ? "seller" : activeRole === "tenant" || activeRole === "buyer" ? "buyer" : activeRole === "admin" ? "admin" : "guest") : "guest";

    const links = navLinks[role];
    const logout = async () => {
        setLoggingOut(true);
        try {
            await signOut();
            navigate("/login");
        } finally {
            setLoggingOut(false);
        }
    };

    useEffect(() => setMenuOpen(false), [location.pathname]);

    useEffect(() => {
        document.documentElement.classList.toggle("dark-mode", darkMode);
        document.documentElement.dataset.bsTheme = darkMode ? "dark" : "light";
        document.querySelector('meta[name="theme-color"]').content = darkMode ? "#102941" : "#009688";
        localStorage.setItem("letsrento-theme", darkMode ? "dark" : "light");
    }, [darkMode]);

    useEffect(() => {
        if (!user) {
            setUnreadNotifications(0);
            setLoadingNotificationCount(false);
            return undefined;
        }
        let mounted = true;
        const refreshCount = async () => {
            try {
                const result = await getUnreadNotificationCount();
                if (mounted) setUnreadNotifications(result.unreadCount || 0);
            } catch {
                if (mounted) setUnreadNotifications(0);
            } finally {
                if (mounted) setLoadingNotificationCount(false);
            }
        };
        setLoadingNotificationCount(true);
        refreshCount();
        window.addEventListener("letsrento:notifications-updated", refreshCount);
        const timer = window.setInterval(() => { if (!document.hidden) refreshCount(); }, 20000);
        return () => {
            mounted = false;
            window.removeEventListener("letsrento:notifications-updated", refreshCount);
            window.clearInterval(timer);
        };
    }, [user, location.pathname]);

    return (

        <nav className="navbar navbar-expand-lg sticky-top">
            <div className="container">
                <Link className="navbar-brand fw-bold" to={role === "buyer" ? "/buyer" : role === "seller" ? "/seller" : "/"}>
                    <BrandLogo />
                </Link>
                {user && <div className="mobile-alerts d-flex d-lg-none ms-auto me-2">
                    <Link to="/messages" aria-label="Messages"><i className="bi bi-chat-dots" /></Link>
                    <Link to="/notifications" aria-label={`Notifications, ${unreadNotifications} unread`}>
                        <i className="bi bi-bell" />
                        {unreadNotifications > 0 && <span>{unreadNotifications > 99 ? "99+" : unreadNotifications}</span>}
                    </Link>
                </div>}
                <button
                    className="navbar-toggler"
                    type="button"
                    aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
                    aria-expanded={menuOpen}
                    aria-controls="navbar"
                    onClick={() => setMenuOpen((open) => !open)}
                >
                    <span className={`bi ${menuOpen ? "bi-x-lg" : "bi-list"}`} />
                </button>

                <div className={`navbar-collapse ${menuOpen ? "show" : ""}`} id="navbar">
                    <ul className="navbar-nav ms-auto">
                        {links.map((item) => (
                            <li key={item.title} className="nav-item">
                                <NavLink to={item.path} end className="nav-link">{item.title}</NavLink>
                            </li>
                        ))}
                    </ul>
                    <div className="navbar-actions">
                        <button type="button" className="theme-toggle" onClick={() => setDarkMode((value) => !value)} aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"} aria-pressed={darkMode} title={darkMode ? "Light mode" : "Dark mode"}>
                            <i className={`bi ${darkMode ? "bi-sun-fill" : "bi-moon-stars-fill"}`} />
                        </button>
                        {role !== "guest" && (
                            <>
                                <NavLink className="btn btn-light btn-sm" to="/messages"><i className="bi bi-chat-dots me-1" /> My chats</NavLink>
                                <NavLink className="btn btn-light btn-sm position-relative" to="/notifications" aria-label={`Notifications${unreadNotifications ? `, ${unreadNotifications} unread` : ""}`}>
                                    <i className="bi bi-bell me-1" /> Notifications
                                    {loadingNotificationCount && <span className="spinner-border spinner-border-sm ms-1" role="status" aria-label="Loading notifications" />}
                                    {unreadNotifications > 0 && <span className="badge rounded-pill text-bg-primary ms-1">{unreadNotifications > 99 ? "99+" : unreadNotifications}</span>}
                                </NavLink>
                            </>
                        )}
                        {role === "guest" ? (
                            <div className="navbar-auth-actions">
                                <Link className="btn btn-outline-primary" to="/login">Login</Link>
                                <Link className="btn btn-primary" to="/signup">Sign Up</Link>
                            </div>
                        ) : (
                            <div className="navbar-user-actions">
                                {role === "seller" && <Link className="btn btn-primary btn-sm" to="/seller/new-property"><i className="bi bi-plus-lg me-1" /> Post listing</Link>}
                                <div className="dropdown">
                                    <button className="btn btn-light dropdown-toggle" data-bs-toggle="dropdown" aria-expanded="false">
                                        <i className="bi bi-person-circle me-1" /> {user?.firstName || "Account"}
                                    </button>
                                    <ul className="dropdown-menu dropdown-menu-end">
                                        <li><Link className="dropdown-item" to="/profile">Profile</Link></li>
                                        <li><button className="dropdown-item text-danger" onClick={logout} disabled={loggingOut}><BusyLabel busy={loggingOut} label="Signing out…">Logout</BusyLabel></button></li>
                                    </ul>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </nav>

    );

};

export default Navbar;
