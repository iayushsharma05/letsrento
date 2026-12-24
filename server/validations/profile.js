const normalizeIndianPhone = (value) => {
  const raw = String(value || "").trim();
  const digits = raw.replace(/\D/g, "");
  if (raw.startsWith("+") && !digits.startsWith("91")) return null;
  const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  return /^[6-9]\d{9}$/.test(local) ? `+91${local}` : null;
};

const validateContact = (details) => {
  const username = String(details.username || "").trim().toLowerCase();
  const phone = normalizeIndianPhone(details.phone);
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) {
    return { error: "Username must be 3–30 characters and use letters, numbers, dots, underscores, or hyphens." };
  }
  if (!phone) return { error: "Enter a valid Indian mobile number." };
  return { username, phone };
};

// Older accounts may store the same number with or without the country code.
const contactFilters = ({ username, phone }) => {
  const variants = [phone, phone.slice(3), phone.slice(1)];
  return [{ username }, { phone: { $in: variants } }, { mobile: { $in: variants } }];
};

const formattedPhonePattern = (phone) => {
  const localNumber = String(phone || "").replace(/\D/g, "").slice(-10);
  const separator = "[\\s().-]*";
  const localPattern = localNumber.split("").join(separator);
  const countryPrefix = `(?:\\+?9${separator}1${separator})?`;
  return new RegExp(`^\\s*${countryPrefix}${localPattern}\\s*$`);
};

const verifiedPhoneFilters = (phone) => {
  const variants = [phone, phone.slice(3), phone.slice(1)];
  const fields = ["phone", "mobile", "whatsappPhone"];
  const exactMatches = fields.map((field) => ({ [field]: { $in: variants } }));
  const formattedMatches = fields.map((field) => ({ [field]: { $regex: formattedPhonePattern(phone) } }));
  return [...exactMatches, ...formattedMatches];
};

module.exports = { normalizeIndianPhone, validateContact, contactFilters, verifiedPhoneFilters };
