const mongoose = require("mongoose");
const Property = require("../models/Property");
const Message = require("../models/Message");
const Deal = require("../models/Deal");
const { buildOwnerInsights, answerOwnerQuestion } = require("../services/ownerAi.service");

const isOwnerRole = (activeRole) => ["owner", "seller"].includes(activeRole);

const loadOwnerInsightsData = async (ownerId) => {
  const ownerObjectId = new mongoose.Types.ObjectId(String(ownerId));
  const properties = await Property.find({ owner: ownerObjectId }).sort({ createdAt: -1 }).lean();
  if (!properties.length) {
    return buildOwnerInsights({ properties: [], messageStats: [], dealStats: [] });
  }

  const propertyIds = properties.map((property) => property._id);

  const [messageAgg, dealAgg] = await Promise.all([
    Message.aggregate([
      { $match: { property: { $in: propertyIds } } },
      {
        $group: {
          _id: "$property",
          totalMessages: { $sum: 1 },
          incomingMessages: {
            $sum: { $cond: [{ $ne: ["$sender", ownerObjectId] }, 1, 0] },
          },
          uniqueSenders: {
            $addToSet: {
              $cond: [{ $ne: ["$sender", ownerObjectId] }, "$sender", "$$REMOVE"],
            },
          },
        },
      },
    ]),
    Deal.aggregate([
      { $match: { property: { $in: propertyIds } } },
      {
        $group: {
          _id: { property: "$property", status: "$status" },
          count: { $sum: 1 },
        },
      },
    ]),
  ]);

  const messageStats = messageAgg.map((row) => ({
    propertyId: row._id,
    totalMessages: row.totalMessages,
    incomingMessages: row.incomingMessages,
    uniqueSenders: row.uniqueSenders || [],
  }));

  const dealMap = new Map();
  for (const row of dealAgg) {
    const key = String(row._id.property);
    if (!dealMap.has(key)) {
      dealMap.set(key, { propertyId: key, pending: 0, accepted: 0, confirmed: 0, rejected: 0, cancelled: 0 });
    }
    const status = row._id.status;
    if (status && status in dealMap.get(key)) {
      dealMap.get(key)[status] = row.count;
    }
  }

  return buildOwnerInsights({
    properties,
    messageStats,
    dealStats: [...dealMap.values()],
  });
};

const getOwnerInsights = async (req, res) => {
  try {
    if (!isOwnerRole(req.auth?.activeRole)) {
      return res.status(403).json({ success: false, message: "Switch to owner mode to view property insights." });
    }
    const insights = await loadOwnerInsightsData(req.auth.userId);
    return res.json({ success: true, ...insights });
  } catch (error) {
    console.error("Owner AI insights failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not load property insights." });
  }
};

const askOwnerAi = async (req, res) => {
  try {
    if (!isOwnerRole(req.auth?.activeRole)) {
      return res.status(403).json({ success: false, message: "Switch to owner mode to ask Owner AI." });
    }
    const question = String(req.body.question || "").trim();
    if (!question || question.length > 400) {
      return res.status(400).json({ success: false, message: "Enter a question of 400 characters or fewer." });
    }
    const insights = await loadOwnerInsightsData(req.auth.userId);
    const response = await answerOwnerQuestion(question, insights);
    return res.json({ success: true, ...response });
  } catch (error) {
    console.error("Owner AI question failed:", error?.name || "Error");
    return res.status(500).json({ success: false, message: "Could not answer your question right now." });
  }
};

module.exports = {
  getOwnerInsights,
  askOwnerAi,
};
