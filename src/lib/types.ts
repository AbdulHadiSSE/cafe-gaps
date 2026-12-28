/** A cafe found by the Maps search, passed from findCafes to checkCafe. */
export type FoundCafe = {
  cafeId: string;
  name: string;
  address: string | null;
  phone: string | null;
  website: string | null;
  mapsUrl: string | null;
  rating: number | null;
  reviewCount: number | null;
  /** Hours listed on the Maps profile (not on the cafe's own website). */
  mapsHasHours: boolean;
  searchQuery: string;
  searchPage: number;
};

export type FindCafesOutput = {
  cafes: FoundCafe[];
  mapsPagesFetched: number;
  creditsUsed: number;
};

export type CafeCheckResult = {
  cafeId: string;
  name: string;
  hasWebsite: boolean;
  onlineOrdering: boolean;
  weakWebsite: boolean;
  problems: string[];
  creditsUsed: number;
  saved: boolean;
};
