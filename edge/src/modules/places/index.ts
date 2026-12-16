export { PostgrestPlacesRepository } from "./adapters/postgrest-places.js";
export { SupabaseAvatarStorage } from "./adapters/supabase-avatar-storage.js";
export { OpenRouterShopModel, DEFAULT_OPENROUTER_MODEL } from "./adapters/openrouter-model.js";
export { EdgeSuggestionCache } from "./adapters/edge-cache.js";
export type { PlacesDeps } from "./application/places.js";
export {
  handleAvatarUpload,
  handleCourierCurrentWithPhotos,
  handleMyAvatar,
  handleShops,
  handleSuggestShops,
} from "./http/places-routes.js";
export { keywordNeeds, normalizeArabic, SHOP_CATEGORIES } from "./domain/categories.js";
export { suggestByKeywords, parseModelAnswer, buildModelPrompt } from "./domain/suggest.js";
