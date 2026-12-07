import mongoose from "mongoose";

// A farmer network is a group of farmers (cooperative, association, village
// group) the team sources from. Each network records what it grows, when the
// farmers expect each crop to be ready for harvest, and one representative
// the team can reach on behalf of the whole group.
//
// `crops[].crop` is free text (usually a commodity label such as "Maize")
// because networks grow things we may not trade yet.

const cropSchema = new mongoose.Schema(
  {
    crop: { type: String, required: true, trim: true },
    // When the farmers expect this crop to be ready. Optional: a network may
    // grow a crop without having a harvest date yet.
    readyDate: { type: Date },
  },
  { _id: false },
);

const contactSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    phoneE164: {
      type: String,
      required: true,
      match: /^\+[1-9]\d{7,14}$/,
    },
    // How this person relates to the group, e.g. "Chairperson", "Secretary".
    role: { type: String, trim: true },
  },
  { _id: false },
);

// A farmer who belongs to the network. Most members are not Agribridge users,
// so they live on the network itself; phone is optional because not every
// farmer has one. Each member keeps its own _id so it can be edited or removed.
const memberSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  phoneE164: { type: String, match: /^\+[1-9]\d{7,14}$/ },
  village: { type: String, trim: true },
  addedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  addedAt: { type: Date, default: Date.now },
});

const farmerNetworkSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    location: { type: String, required: true, trim: true },
    crops: { type: [cropSchema], default: [] },
    notes: { type: String, trim: true },
    contact: { type: contactSchema, required: true },
    members: { type: [memberSchema], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

farmerNetworkSchema.index({ name: 1 });
farmerNetworkSchema.index({ "crops.crop": 1 });
farmerNetworkSchema.index({ "crops.readyDate": 1 });
farmerNetworkSchema.index({ "members.phoneE164": 1 });

export default mongoose.model("FarmerNetwork", farmerNetworkSchema);
