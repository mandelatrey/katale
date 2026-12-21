import { api } from "./client.js";

// Stored weather and price intel for a farmer network (never calls outside sources).
export const getNetworkIntel = (networkId) => api.get(`/intel/networks/${networkId}`);
// Last successful run of each scheduled job: [{ job, lastSuccessAt, lastStatus, lastErrors }].
export const getFreshness = () => api.get("/intel/freshness");
// Staff only: mark a coordinator price report as confirmed.
export const confirmReport = (recordId) => api.post(`/intel/reports/${recordId}/confirm`);
// Ask members with a phone to opt in to WhatsApp alerts: { sent, skipped, failed }.
export const inviteMembers = (networkId) => api.post(`/farmer-networks/${networkId}/invites`);
