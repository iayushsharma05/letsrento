import api from "./api";
export const getProperties = async (params) => (await api.get("/properties", { params })).data;
export const getProperty = async (id, params) => (await api.get(`/properties/${id}`, { params })).data;
export const getPropertyRatings = async (id) => (await api.get(`/properties/${id}/ratings`)).data;
export const savePropertyRating = async (id, rating, comment = "") => (await api.post(`/properties/${id}/ratings`, { rating, comment })).data;
export const deleteMyPropertyRating = async (id) => (await api.delete(`/properties/${id}/ratings/me`)).data;
export const getOwnerAiInsights = async () => (await api.get("/owner/ai-insights")).data;
export const askOwnerAi = async (question) => (await api.post("/owner/ai-insights/ask", { question })).data;
export const getSavedPropertyIds = async () => (await api.get("/properties/saved/ids")).data;
export const getSavedProperties = async () => (await api.get("/properties/saved/list")).data;
export const toggleSavedProperty = async (id) => (await api.post(`/properties/${id}/like`)).data;
export const getMyProperties = async () => (await api.get("/properties/mine")).data;
export const createProperty = async (data) => (await api.post("/properties", data, { headers: { "Content-Type": undefined } })).data;
export const updateProperty = async (id, data) => (await api.patch(`/properties/${id}`, data)).data;
export const getMessages = async (propertyId, participant, after) => (await api.get(`/messages/${propertyId}`, { params: { participant: participant || undefined, after } })).data;
export const readConversation = async (propertyId, participant, messageIds) =>
  (await api.patch(`/messages/${propertyId}/read`, { participant, messageIds })).data;
export const sendMessage = async (propertyId, data) => (await api.post(`/messages/${propertyId}`, data, { headers: { "Content-Type": undefined } })).data;
export const getMessageImage = async (propertyId, messageId, attachmentIndex) =>
  (await api.get(`/messages/${propertyId}/images/${messageId}/${attachmentIndex}`, { responseType: "blob" })).data;
export const getConversations = async () => (await api.get("/messages/conversations")).data;
export const getDeal = async (propertyId, renter) => (await api.get(`/deals/${propertyId}`, { params: renter ? { renter } : {} })).data;
export const getMyOrders = async (view) => (await api.get("/deals/orders", { params: { view } })).data;
export const getConfirmedDealContact = async (propertyId, renter) => (await api.get(`/deals/${propertyId}/contacts`, { params: renter ? { renter } : {} })).data;
export const acceptOffer = async (propertyId, renter) => (await api.post(`/deals/${propertyId}/accept`, { renter })).data;
export const rejectOffer = async (propertyId, renter) => (await api.post(`/deals/${propertyId}/reject`, { renter })).data;
export const confirmDeal = async (propertyId) => (await api.post(`/deals/${propertyId}/confirm`)).data;
export const createOffer = async (propertyId, offer) => (await api.post(`/deals/${propertyId}/offer`, offer)).data;
export const getNotifications = async () => (await api.get("/notifications")).data;
export const getUnreadNotificationCount = async () => {
  const { data } = await api.get("/notifications/unread-count");
  if (data.pendingDeliveryIds?.length) {
    // The next badge refresh will retry any receipts that did not reach the server.
    api.patch("/messages/delivered", { messageIds: data.pendingDeliveryIds }).catch(() => {});
  }
  return data;
};
export const markNotificationRead = async (id) => (await api.patch(`/notifications/${id}/read`)).data;
export const markAllNotificationsRead = async () => (await api.patch("/notifications/read-all")).data;
export const clearNotifications = async () => (await api.delete("/notifications")).data;
export const savePushSubscription = async (subscription) => (await api.post("/notifications/push-subscriptions", subscription)).data;
export const removePushSubscription = async (endpoint) => (await api.delete("/notifications/push-subscriptions", { data: { endpoint } })).data;
export const getDonationStatus = async (dealId) => (await api.get(`/payments/deals/${dealId}/donation`)).data;
export const createDonationOrder = async (dealId, amount) => (await api.post(`/payments/deals/${dealId}/donation`, { amount })).data;
export const createUpiDonation = async (dealId, amount) => (await api.post(`/payments/deals/${dealId}/donation/upi`, { amount })).data;
export const submitUpiUtr = async (dealId, utr) => (await api.post(`/payments/deals/${dealId}/donation/upi/utr`, { utr })).data;
export const verifyDonationOrder = async (orderId) => (await api.post(`/payments/donations/${encodeURIComponent(orderId)}/verify`)).data;
export const listAdminDonations = async (status = "pending_verification") => (await api.get("/payments/admin/donations", { params: { status } })).data;
export const verifyAdminUpiDonation = async (donationId, action, reason = "") => (await api.post(`/payments/admin/donations/${encodeURIComponent(donationId)}/verify`, { action, reason })).data;
export const archiveProperty = async (propertyId) => (await api.post(`/properties/${propertyId}/archive`)).data;
export const repostProperty = async (propertyId) => (await api.post(`/properties/${propertyId}/repost`)).data;
export const bookPropertyOffline = async (propertyId) => (await api.post(`/properties/${propertyId}/book-offline`)).data;
export const addOfflinePgBooking = async (propertyId, booking) => (await api.post(`/properties/${propertyId}/offline-bookings`, booking)).data;
export const getPgRoomInventory = async (propertyId) => (await api.get(`/properties/${propertyId}/rooms`)).data;
export const cancelOfflinePgBooking = async (propertyId, bookingId) => (await api.delete(`/properties/${propertyId}/offline-bookings/${encodeURIComponent(bookingId)}`)).data;
export const setPgRoomBlocked = async (propertyId, roomNumber, blocked) =>
  (await api.patch(`/properties/${propertyId}/rooms/${encodeURIComponent(roomNumber)}/blocked`, { blocked })).data;
export const renamePgRoom = async (propertyId, roomNumber, newRoomNumber) =>
  (await api.patch(`/properties/${propertyId}/rooms/rename`, { roomNumber, newRoomNumber })).data;
export const setPgBedBlocked = async (propertyId, roomNumber, bedNumber, blocked) =>
  (await api.patch(`/properties/${propertyId}/rooms/${encodeURIComponent(roomNumber)}/beds/${bedNumber}/blocked`, { blocked })).data;
export const cancelPgBooking = async (propertyId) => (await api.post(`/deals/${propertyId}/cancel`)).data;
