import { Link } from "react-router-dom";
const NotFound = () => 

<main className="not-found">
    <div><i className="bi bi-map" />
        <p className="eyebrow">404</p><h1>This page doesn’t exist.</h1>
        <p>It may have moved, or the link may be incorrect.</p>
        <Link className="signup-btn" to="/">Back to LetsRento <i className="bi bi-arrow-right" /></Link>
    </div>
</main>;
export default NotFound;
