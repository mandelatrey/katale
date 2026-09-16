import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Leaf } from "../components/Icons";
import { commodities as fallbackCommodities } from "../constants";
import * as commoditiesApi from "../api/commodities.js";

// The DB stores only `{ key, label }`. Icons live in code (see constants.jsx)
// because they are React components. We merge the two here: any DB commodity
// that matches a key in the hardcoded fallback list picks up its icon; new
// user-added commodities fall back to a generic Leaf icon.
const FALLBACK_ICON = <Leaf size={16} className="text-green-700" />;
const iconByKey = Object.fromEntries(fallbackCommodities.map((c) => [c.key, c.icon]));

function mergeWithFallback(list) {
  // Keep shipped catalog updates available even while an existing database is
  // waiting for its next seed run; server records still override matching keys.
  const remoteByKey = new Map(list.map((commodity) => [commodity.key, commodity]));
  const fallbackKeys = new Set(fallbackCommodities.map((commodity) => commodity.key));
  return [
    ...fallbackCommodities.map((commodity) => ({ ...commodity, ...remoteByKey.get(commodity.key) })),
    ...list.filter((commodity) => !fallbackKeys.has(commodity.key)),
  ];
}

function withIcons(list) {
  return list.map((c) => ({
    key: c.key,
    label: c.label,
    icon: iconByKey[c.key] || FALLBACK_ICON,
  }));
}

const CommoditiesContext = createContext(null);

export function CommoditiesProvider({ children }) {
  const [commodities, setCommodities] = useState(() => withIcons(fallbackCommodities));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await commoditiesApi.list();
      if (Array.isArray(data) && data.length > 0) {
        setCommodities(withIcons(mergeWithFallback(data)));
      } else {
        // Empty response — keep hardcoded fallback so the UI never shows an
        // empty picker just because seeding hasn't run.
        setCommodities(withIcons(fallbackCommodities));
      }
    } catch (err) {
      // Network / DB error — fall back to the in-repo hardcoded list so the
      // app keeps working even if the API is unreachable.
      setError(err);
      setCommodities(withIcons(fallbackCommodities));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const add = useCallback(
    async ({ label }) => {
      const created = await commoditiesApi.create({ label });
      await load();
      return created;
    },
    [load],
  );

  const value = useMemo(
    () => ({ commodities, loading, error, refetch: load, add }),
    [commodities, loading, error, load, add],
  );

  return <CommoditiesContext.Provider value={value}>{children}</CommoditiesContext.Provider>;
}

export function useCommodities() {
  const ctx = useContext(CommoditiesContext);
  if (!ctx) {
    // If a component is rendered outside the provider (e.g. tests), return
    // the hardcoded fallback so it renders something sensible.
    return {
      commodities: withIcons(fallbackCommodities),
      loading: false,
      error: null,
      refetch: () => {},
      add: async () => {
        throw new Error("CommoditiesProvider not mounted");
      },
    };
  }
  return ctx;
}
