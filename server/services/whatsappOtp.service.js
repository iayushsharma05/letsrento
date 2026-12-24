function formatPhone(phone) {
  let number = String(phone).trim().replace(/^\+/, "");

  if (/^[6-9]\d{9}$/.test(number)) {
    number = "91" + number;
  }

  if (!/^91[6-9]\d{9}$/.test(number)) {
    throw new Error("Invalid Indian mobile number");
  }

  return number;
}

async function requestOTP(endpoint, payload) {
  const baseURL = String(process.env.OPENWA_BASE_URL || "").trim().replace(/\/+$/, "");
  const slug = process.env.OPENWA_APP_SLUG;
  const apiKey = process.env.OPENWA_API_KEY;

  if (!baseURL || !slug || !apiKey) {
    throw new Error("OpenWA configuration is missing");
  }

  const response = await fetch(
    `${baseURL}/api/v1/apps/${slug}/${endpoint}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    }
  );

  let data;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok || data?.ok !== true) {
    const error = new Error("OTP request failed");
    error.status = response.status;
    error.providerMessage = typeof data?.error === "string" ? data.error : "";
    throw error;
  }

  return data;
}

async function sendWhatsAppOTP(phone) {
  const number = formatPhone(phone);

  const data = await requestOTP("send-otp", {
    phone: number,
  });

  return {
    success: true,
    expiresIn: data.expiresIn,
  };
}

async function verifyWhatsAppOTP(phone, otp) {
  const number = formatPhone(phone);

  if (!/^\d{6}$/.test(String(otp))) {
    throw new Error("Invalid OTP format");
  }

  let data;
  try {
    data = await requestOTP("verify-otp", {
      phone: number,
      otp: String(otp),
    });
  } catch (error) {
    if (error?.status === 400) {
      if (/invalid otp/i.test(error.providerMessage || "")) {
        return false;
      }

      const expired = new Error("OTP expired or no longer available");
      expired.name = "OtpExpiredError";
      throw expired;
    }
    throw error;
  }

  return data.verified === true;
}

module.exports = {
  sendWhatsAppOTP,
  verifyWhatsAppOTP,
  formatPhone,
};