export const normalizeIndianPhoneDigits = (value = "") => {
  const digits = String(value).replace(/\D/g, "");
  const localNumber = digits.length === 12 && digits.startsWith("91")
    ? digits.slice(2)
    : digits.length === 11 && digits.startsWith("0")
      ? digits.slice(1)
      : digits;
  return localNumber.slice(0, 10);
};

export const isValidIndianPhoneDigits = (value = "") => /^[6-9]\d{9}$/.test(String(value));
