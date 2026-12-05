import Market from "../models/Market.js";
import { parse } from "../lib/validate.js";
import { notFound } from "../lib/errors.js";
import {
  listMarketsSchema,
  nearbyMarketsSchema,
  boundsMarketsSchema,
  marketIdSchema,
} from "./schemas/markets.js";

// Markets are read-only today. The WhatsApp "find markets near me" intent
// will call listNearbyMarkets with a phone-resolved GPS coordinate.

const VALID_REGIONS = ["Central", "Eastern", "Northern", "Western"];

function normalizeRegion(region) {
  if (!region) return region;
  const stripped = region.replace(/\s+uganda$/i, "").trim();
  return VALID_REGIONS.find((r) => r.toLowerCase() === stripped.toLowerCase()) ?? stripped;
}

// Names are matched as literal text, so "(" or "." can't break or widen the search.
function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function listMarkets(params = {}, _actor) {
  const { name, region, district, marketType } = parse(listMarketsSchema, params, "market filter");
  // Only add filters that have a value: zod keeps keys passed as undefined,
  // and { district: undefined } in a Mongo query matches nothing.
  const filter = {};
  if (name) filter.name = { $regex: escapeRegex(name), $options: "i" };
  if (region) filter.region = normalizeRegion(region);
  if (district) filter.district = district;
  if (marketType) filter.marketType = marketType;
  return Market.find(filter);
}

export async function getMarketById(params, _actor) {
  const { id } = parse(marketIdSchema, params, "market id");
  const market = await Market.findById(id);
  if (!market) throw notFound("Market not found");
  return market;
}

export async function listNearbyMarkets(params, _actor) {
  const { lng, lat, maxDistance } = parse(
    nearbyMarketsSchema,
    params,
    "nearby filter",
  );
  return Market.find({
    location: {
      $near: {
        $geometry: { type: "Point", coordinates: [lng, lat] },
        $maxDistance: maxDistance,
      },
    },
  }).limit(10);
}

export async function listMarketsInBounds(params, _actor) {
  const { minLng, maxLng, minLat, maxLat } = parse(
    boundsMarketsSchema,
    params,
    "bounds filter",
  );
  return Market.find({
    location: {
      $geoWithin: {
        $box: [
          [minLng, minLat],
          [maxLng, maxLat],
        ],
      },
    },
  });
}
