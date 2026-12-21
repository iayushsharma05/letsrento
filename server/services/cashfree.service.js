const CASHFREE_API_VERSION = "2025-01-01";
const CASHFREE_SANDBOX_URL = "https://sandbox.cashfree.com/pg";

class CashfreeConfigurationError extends Error {}
class CashfreeUnavailableError extends Error {}
class CashfreeApiError extends Error {}

const getCredentials = () => {
  const appId = String(process.env.CASHFREE_APP_ID || "").trim();
  const secretKey = String(process.env.CASHFREE_SECRET_KEY || "").trim();
  if (!appId || !secretKey) {
    throw new CashfreeConfigurationError(
      "Set CASHFREE_APP_ID and CASHFREE_SECRET_KEY in server/.env using Cashfree sandbox credentials, then restart the backend."
    );
  }
  const environment = String(process.env.CASHFREE_ENV || "").trim().toLowerCase();
  if (environment && environment !== "sandbox") {
    throw new CashfreeConfigurationError("CASHFREE_ENV must be set to sandbox because this checkout uses Cashfree sandbox.");
  }
  return { appId, secretKey };
};

const cashfreeRequest = async (path, method, body, idempotencyKey) => {
  const credentials = getCredentials();
  let response;
  try {
    response = await fetch(`${CASHFREE_SANDBOX_URL}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Client-Id": credentials.appId,
        "X-Client-Secret": credentials.secretKey,
        "x-api-version": CASHFREE_API_VERSION,
        ...(idempotencyKey ? { "x-idempotency-key": idempotencyKey } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new CashfreeUnavailableError("Cashfree sandbox could not be reached.");
  }

  let responseData;
  try {
    responseData = await response.json();
  } catch {
    throw new CashfreeUnavailableError("Cashfree returned an invalid response.");
  }
  if (!response.ok) throw new CashfreeApiError(`Cashfree request failed with status ${response.status}.`);
  return responseData;
};

const createCashfreeOrder = (order, idempotencyKey) =>
  cashfreeRequest("/orders", "POST", order, idempotencyKey);

const getCashfreeOrder = (orderId) =>
  cashfreeRequest(`/orders/${encodeURIComponent(orderId)}`, "GET");

module.exports = {
  CashfreeConfigurationError,
  CashfreeUnavailableError,
  CashfreeApiError,
  createCashfreeOrder,
  getCashfreeOrder,
};
