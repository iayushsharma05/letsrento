import { useEffect, useRef, useState } from "react";

const OtpCodeEntry = ({ purpose, challengeToken, loading, errorMessage, onVerify, onResend }) => {
  const [digits, setDigits] = useState(Array(6).fill(""));
  const [secondsRemaining, setSecondsRemaining] = useState(60);
  const inputs = useRef([]);

  useEffect(() => {
    setDigits(Array(6).fill(""));
    setSecondsRemaining(60);
    inputs.current[0]?.focus();
  }, [challengeToken]);

  useEffect(() => {
    const timer = window.setInterval(() => setSecondsRemaining((value) => Math.max(0, value - 1)), 1000);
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

  const resend = async () => {
    if (await onResend() !== false) {
      setDigits(Array(6).fill(""));
      setSecondsRemaining(60);
      inputs.current[0]?.focus();
    }
  };

  return (
    <form className="phone-otp-form" onSubmit={(event) => {
      event.preventDefault();
      if (digits.every(Boolean) && !loading) onVerify(digits.join(""));
    }}>
      <div className="whatsapp-otp-inputs" onPaste={handlePaste} aria-label="Six-digit WhatsApp verification code">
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
            disabled={loading}
          />
        ))}
      </div>
      {errorMessage && <p className="whatsapp-auth-error" role="alert">{errorMessage}</p>}
      <button type="submit" className="signup-btn whatsapp-auth-submit" disabled={loading || digits.some((digit) => !digit)}>
        {loading
          ? <><span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />Verifying…</>
          : <>Verify mobile number <i className="bi bi-arrow-right" /></>}
      </button>
      <div className="whatsapp-auth-resend">
        {secondsRemaining > 0
          ? <>Resend code in <strong>00:{String(secondsRemaining).padStart(2, "0")}</strong></>
          : <button type="button" className="auth-link-button" onClick={resend} disabled={loading}>Resend WhatsApp code</button>}
      </div>
      <span className="visually-hidden">{purpose}</span>
    </form>
  );
};

export default OtpCodeEntry;
