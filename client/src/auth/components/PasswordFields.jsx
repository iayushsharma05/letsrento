import { useState } from "react";

const passwordStrength = (value) => {
  if (!value) return 0;
  return [
    value.length >= 8,
    /[a-z]/.test(value) && /[A-Z]/.test(value),
    /\d/.test(value),
    /[^A-Za-z0-9]/.test(value),
  ].filter(Boolean).length;
};

const PasswordFields = ({
  password,
  confirmPassword,
  setPassword,
  setConfirmPassword,
  passwordLabel = "Create password",
  confirmLabel = "Confirm password",
}) => {
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const strength = passwordStrength(password);
  const strengthLabel = ["Very weak", "Weak", "Fair", "Good", "Strong"][strength];
  const mismatch = Boolean(confirmPassword && password !== confirmPassword);

  return <>
    <div className="form-field">
      <label className="auth-label" htmlFor="account-password">{passwordLabel}</label>
      <div className="input-with-icon password-input">
        <i className="bi bi-lock" aria-hidden="true" />
        <input
          id="account-password"
          className="form-control auth-input"
          type={showPassword ? "text" : "password"}
          autoComplete="new-password"
          minLength={8}
          maxLength={128}
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          aria-describedby="password-strength"
        />
        <button type="button" className="visibility-toggle" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? "Hide password" : "Show password"}>
          <i className={`bi ${showPassword ? "bi-eye-slash" : "bi-eye"}`} />
        </button>
      </div>
      <div id="password-strength" className="password-strength" aria-live="polite">
        <div className="password-strength__meter" aria-hidden="true">
          {Array.from({ length: 4 }, (_, index) => <span key={index} className={index < strength ? `is-strength-${strength}` : ""} />)}
        </div>
        <span>{password ? strengthLabel : "Use 8–128 characters."}</span>
      </div>
    </div>

    <div className="form-field">
      <label className="auth-label" htmlFor="account-password-confirm">{confirmLabel}</label>
      <div className="input-with-icon password-input">
        <i className="bi bi-shield-lock" aria-hidden="true" />
        <input
          id="account-password-confirm"
          className={`form-control auth-input${mismatch ? " is-invalid" : ""}`}
          type={showConfirmation ? "text" : "password"}
          autoComplete="new-password"
          minLength={8}
          maxLength={128}
          required
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          aria-invalid={mismatch}
          aria-describedby={mismatch ? "password-confirm-error" : undefined}
        />
        <button type="button" className="visibility-toggle" onClick={() => setShowConfirmation((value) => !value)} aria-label={showConfirmation ? "Hide confirmation password" : "Show confirmation password"}>
          <i className={`bi ${showConfirmation ? "bi-eye-slash" : "bi-eye"}`} />
        </button>
      </div>
      {mismatch && <p id="password-confirm-error" className="field-error" role="alert">Passwords do not match.</p>}
    </div>
  </>;
};

export default PasswordFields;
