import SignupForm from "../components/signupform";
import "../auth.css";

const Signup = () => (
  <main className="signup-page">
    <div className="signup-orb signup-orb--one" />
    <div className="signup-orb signup-orb--two" />
    <div className="container signup-layout">
      <div className="row align-items-center g-5 min-vh-100 py-5">
        <section className="col-lg-6 d-none d-lg-block" aria-label="LetsRento benefits">
          <div className="left-content">
            <div className="brand-mark"><i className="bi bi-buildings-fill" /> LetsRento</div>
            <span className="value-pill"><i className="bi bi-patch-check-fill" /> Zero brokerage platform</span>
            <h1>Rent a place that feels <span>like home.</span></h1>
            <p>Discover verified homes and connect directly with owners. Renting should feel simple, secure, and human.</p>
            <div className="benefit-list">
              <div><span><i className="bi bi-lightning-charge-fill" /></span><p><strong>Connect directly</strong>Speak with property owners, without middlemen.</p></div>
              <div><span><i className="bi bi-shield-check" /></span><p><strong>Verified listings</strong>Browse homes with confidence and clarity.</p></div>
            </div>
            <div className="stats">
              <div><strong>1,200+</strong><span>Properties</span></div>
              <div><strong>800+</strong><span>Happy renters</span></div>
              <div><strong>100%</strong><span>Broker free</span></div>
            </div>
          </div>
        </section>
        <section className="col-lg-6 d-flex justify-content-center"><SignupForm /></section>
      </div>
    </div>
  </main>
);

export default Signup;
