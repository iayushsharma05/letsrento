import { useEffect, useRef, useState } from "react";

const maskEmail = (email) => {
  const [local = "", domain = ""] = String(email || "").split("@");
  if (!local || !domain) return email;
  const visible = local.length > 2 ? `${local[0]}${"*".repeat(Math.min(local.length - 2, 6))}${local[local.length - 1]}` : `${local[0]}*`;
  return `${visible}@${domain}`;
};

const EmailOtpModal = ({
  email,
  resendAfterSeconds = 60,
  loading = false,
  resending = false,
  errorMessage = "",
  onVerify,
  onResend,
  onChangeEmail,
}) => {
  const [digits, setDigits] = useState(Array(6).fill(""));
  const [secondsRemaining, setSecondsRemaining] = useState(resendAfterSeconds);
  const inputs = useRef([]);

  useEffect(() => {
    inputs.current[0]?.focus();
    const timer = window.setInterval(() => {
      setSecondsRemaining((seconds) => Math.max(0, seconds - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const updateDigits = (index, value) => {
    const numbers = value.replace(/\D/g, "");
    if (!numbers) {
      setDigits((current) => current.map((digit, position) => position === index ? "" : digit));
      return;
    }
    if (numbers.length > 1) {
      const next = Array(6).fill("");
      numbers.slice(0, 6).split("").forEach((digit, position) => { next[position] = digit; });
      setDigits(next);
      inputs.current[Math.min(numbers.length, 6) - 1]?.focus();
      return;
    }
    setDigits((current) => current.map((digit, position) => position === index ? numbers : digit));
    if (index < 5) inputs.current[index + 1]?.focus();
  };

  const handlePaste = (event) => {
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (!pasted) return;
    event.preventDefault();
    const next = Array(6).fill("");
    pasted.split("").forEach((digit, index) => { next[index] = digit; });
    setDigits(next);
    inputs.current[Math.min(pasted.length, 6) - 1]?.focus();
  };

  const handleKeyDown = (event, index) => {
    if (event.key === "Backspace") {
      if (digits[index]) {
        setDigits((current) => current.map((digit, position) => position === index ? "" : digit));
      } else if (index > 0) {
        inputs.current[index - 1]?.focus();
      }
    } else if (event.key === "ArrowLeft" && index > 0) {
      inputs.current[index - 1]?.focus();
    } else if (event.key === "ArrowRight" && index < 5) {
      inputs.current[index + 1]?.focus();
    }
  };

  const submit = (event) => {
    event.preventDefault();
    if (digits.every(Boolean) && !loading && !resending) onVerify(digits.join(""));
  };

  const resend = async () => {
    const sent = await onResend();
    if (sent === false) return;
    setDigits(Array(6).fill(""));
    setSecondsRemaining(60);
    inputs.current[0]?.focus();
  };

  return (
    <div className="email-otp-backdrop" role="presentation">
      <section className="email-otp-modal" role="dialog" aria-modal="true" aria-labelledby="email-otp-title">
        <div className="email-otp-icon"><i className="bi bi-envelope-check-fill" aria-hidden="true" /></div>
        <p className="eyebrow mb-2">Account verification</p>
        <h2 id="email-otp-title">Verify Your Email</h2>
        <p className="email-otp-recipient">Enter the 6-digit code sent to <strong>{maskEmail(email)}</strong>.</p>

        <form onSubmit={submit}>
          <div className="email-otp-inputs" onPaste={handlePaste} aria-label="Six-digit verification code">
            {digits.map((digit, index) => (
              <input
                key={index}
                ref={(element) => { inputs.current[index] = element; }}
                aria-label={`Digit ${index + 1}`}
                autoComplete={index === 0 ? "one-time-code" : "off"}
                inputMode="numeric"
                maxLength={6}
                value={digit}
                onChange={(event) => updateDigits(index, event.target.value)}
                onKeyDown={(event) => handleKeyDown(event, index)}
                disabled={loading || resending}
              />
            ))}
          </div>
          {errorMessage && <p className="email-otp-error" role="alert">{errorMessage}</p>}
          <button type="submit" className="signup-btn email-otp-submit" disabled={loading || resending || digits.some((digit) => !digit)}>
            {loading
              ? <><span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />Verifying…</>
              : <>Verify Email <i className="bi bi-arrow-right" /></>}
          </button>
        </form>

        <div className="email-otp-resend">
          {secondsRemaining > 0
            ? <>Resend code in <strong>00:{String(secondsRemaining).padStart(2, "0")}</strong></>
            : <button type="button" className="auth-link-button" onClick={resend} disabled={loading || resending}>
              {resending ? <><span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />Resending…</> : "Resend verification code"}
            </button>}
        </div>
        <button type="button" className="email-otp-change" onClick={onChangeEmail} disabled={loading || resending}>
          <i className="bi bi-pencil me-1" />Change email address
        </button>
      </section>
    </div>
  );
};

export default EmailOtpModal;
