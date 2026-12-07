import { api } from "./client.js";

export const listNetworks = (params) => api.get("/farmer-networks", params);
export const getNetwork = (id) => api.get(`/farmer-networks/${id}`);
export const createNetwork = (body) => api.post("/farmer-networks", body);
export const updateNetwork = (id, body) => api.put(`/farmer-networks/${id}`, body);
export const deleteNetwork = (id) => api.del(`/farmer-networks/${id}`);
