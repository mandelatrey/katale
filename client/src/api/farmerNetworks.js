import { api } from "./client.js";

export const listNetworks = (params) => api.get("/farmer-networks", params);
export const getNetwork = (id) => api.get(`/farmer-networks/${id}`);
export const createNetwork = (body) => api.post("/farmer-networks", body);
export const updateNetwork = (id, body) => api.put(`/farmer-networks/${id}`, body);
export const deleteNetwork = (id) => api.del(`/farmer-networks/${id}`);

// Farmers in a network. Each call returns the whole updated network.
export const addMembers = (id, members) => api.post(`/farmer-networks/${id}/members`, { members });
export const updateMember = (id, memberId, body) => api.put(`/farmer-networks/${id}/members/${memberId}`, body);
export const removeMember = (id, memberId) => api.del(`/farmer-networks/${id}/members/${memberId}`);
