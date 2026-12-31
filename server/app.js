const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const path = require("path");
const mongoose = require("mongoose");

const authRoutes = require("./routes/auth.routes");
const propertyRoutes = require("./routes/property.routes");
const messageRoutes = require("./routes/message.routes");
const dealRoutes = require("./routes/deal.routes");
const notificationRoutes = require("./routes/notification.routes");
const paymentRoutes = require("./routes/payment.routes");
const locationRoutes = require("./routes/location.routes");
const ownerAiRoutes = require("./routes/ownerAi.routes");
const { cashfreePaymentWebhook } = require("./controllers/payment.controller");
const { pushConfigured } = require("./services/push.service");
const { messageEncryptionConfigured } = require("./services/messageEncryption");

const app = express();

app.set("trust proxy", 1);
app.post("/api/payments/webhook", express.raw({ type: "application/json", limit: "256kb" }), cashfreePaymentWebhook);
app.use(express.json());
app.use(cookieParser());

app.use(
  cors({
    origin(origin, callback) {
      const configuredOrigins = (process.env.CLIENT_URL || "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
      const allowed = configuredOrigins;
      if (!origin || allowed.includes(origin)) return callback(null, true);
      return callback(new Error("Origin is not allowed."));
    },
    allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token"],
    credentials: true,
  })
);

// Routes
app.get("/api/health", (_req, res) => {
  const connected = mongoose.connection.readyState === 1;
  return res.status(connected ? 200 : 503).json({
    status: connected ? "ok" : "database-unavailable",
    pushConfigured,
    messageEncryptionConfigured: messageEncryptionConfigured(),
  });
});
app.use("/api/auth", authRoutes);
app.use("/api/properties", propertyRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/deals", dealRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/owner", ownerAiRoutes);
app.use("/api", locationRoutes);

app.use("/api", (_req, res) => res.status(404).json({ success: false, message: "API route not found." }));

if (process.env.NODE_ENV === "production") {
  const clientBuildPath = path.join(__dirname, "..", "client", "dist");
  app.use(express.static(clientBuildPath));
  app.get(/^\/(?!api(?:\/|$)).*/, (_req, res, next) => {
    res.sendFile(path.join(clientBuildPath, "index.html"), (error) => {
      if (error) next(error);
    });
  });
}

module.exports = app;
