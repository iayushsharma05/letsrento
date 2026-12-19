import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { navLinks } from "./NavLinks";
import { getUnreadNotificationCount } from "../../services/propertyApi";
import "./Nav.css";

const Navbar = () => {

    const { user, signOut } = useAuth();
    const [darkMode, setDarkMode] = useState(() => localStorage.getItem("letsrento-theme") === "dark");
    const [unreadNotifications, setUnreadNotifications] = useState(0);
    const navigate = useNavigate();
    const location = useLocation();

    const activeRole = user?.activeRole || (user?.role === "tenant" ? "tenant" : user?.role === "owner" ? "owner" : user?.role);
    const role = user ? (activeRole === "owner" || activeRole === "seller" ? "seller" : activeRole === "tenant" || activeRole === "buyer" ? "buyer" : activeRole === "admin" ? "admin" : "guest") : "guest";

    const links = navLinks[role];
    const logout = () => {
        signOut();
        navigate("/login");
    };

    useEffect(() => {
        document.documentElement.classList.toggle("dark-mode", darkMode);
        localStorage.setItem("letsrento-theme", darkMode ? "dark" : "light");
    }, [darkMode]);

    useEffect(() => {
        if (!user) {
            setUnreadNotifications(0);
            return undefined;
        }
        let mounted = true;
        const refreshCount = async () => {
            try {
                const result = await getUnreadNotificationCount();
                if (mounted) setUnreadNotifications(result.unreadCount || 0);
            } catch {
                if (mounted) setUnreadNotifications(0);
            }
        };
        refreshCount();
        window.addEventListener("letsrento:notifications-updated", refreshCount);
        const timer = window.setInterval(refreshCount, 30000);
        return () => {
            mounted = false;
            window.removeEventListener("letsrento:notifications-updated", refreshCount);
            window.clearInterval(timer);
        };
    }, [user, location.pathname]);

    return (

        <nav className="navbar navbar-expand-lg shadow-sm sticky-top">

            <div className="container">

                <Link className="navbar-brand fw-bold" to={role === "buyer" ? "/buyer" : role === "seller" ? "/seller" : "/"}>
                    LetsRento
                </Link>

                <button
                    className="navbar-toggler"
                    data-bs-toggle="collapse"
                    data-bs-target="#navbar"
                >
                    <span className="navbar-toggler-icon"></span>
                </button>

                <div className="collapse navbar-collapse" id="navbar">

                    <ul className="navbar-nav ms-auto">

                        {
                            links.map((item) => (

                                <li
                                    key={item.title}
                                    className="nav-item"
                                >

                                    <Link
                                        to={item.path}
                                        className="nav-link"
                                    >
                                        {item.title}
                                    </Link>

                                </li>

                            ))
                        }

                    </ul>

                    <button type="button" className="theme-toggle ms-lg-3" onClick={() => setDarkMode((value) => !value)} aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"} title={darkMode ? "Light mode" : "Dark mode"}>
                        <i className={`bi ${darkMode ? "bi-sun-fill" : "bi-moon-stars-fill"}`}></i>
                    </button>

                    {role !== "guest" && (
                        <div className="d-flex gap-2 ms-lg-3 mt-3 mt-lg-0">
                            <Link className="btn btn-light btn-sm" to="/messages"><i className="bi bi-chat-dots me-1"></i> My chats</Link>
                            <Link className="btn btn-light btn-sm position-relative" to="/notifications" aria-label={`Notifications${unreadNotifications ? `, ${unreadNotifications} unread` : ""}`}>
                                <i className="bi bi-bell me-1"></i> Notifications
                                {unreadNotifications > 0 && <span className="badge rounded-pill text-bg-danger ms-1">{unreadNotifications > 99 ? "99+" : unreadNotifications}</span>}
                            </Link>
                        </div>
                    )}

                    {
                        role === "guest"
                        ?

                        <div className="ms-3">

                            <Link
                                className="btn btn-outline-primary me-2"
                                to="/login"
                            >
                                Login
                            </Link>

                            <Link
                                className="btn btn-primary"
                                to="/signup"
                            >
                                Sign Up
                            </Link>

                        </div>

                        :

                        <div className="d-flex align-items-center gap-2 ms-3">

                            {role === "seller" && <Link className="btn btn-primary btn-sm" to="/seller/new-property"><i className="bi bi-plus-lg me-1"></i> Post listing</Link>}

                        <div className="dropdown">

                            <button
                                className="btn btn-light dropdown-toggle"
                                data-bs-toggle="dropdown"
                            >

                                <i className="bi bi-person-circle"></i> {user?.firstName}

                            </button>

                            <ul className="dropdown-menu dropdown-menu-end">

                                <li>

                                    <Link
                                        className="dropdown-item"
                                        to="/profile"
                                    >
                                        Profile
                                    </Link>

                                </li>

                                <li>

                                    <button
                                        className="dropdown-item text-danger"
                                        onClick={logout}
                                    >
                                        Logout
                                    </button>

                                </li>

                            </ul>

                        </div></div>

                    }

                </div>

            </div>

        </nav>

    );

};

export default Navbar;
