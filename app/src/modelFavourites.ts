import { preference } from "./preferences";
import { modelFavouriteKey, parseModelFavourites } from "./components/modelFavouriteCore";
export { modelFavouriteKey } from "./components/modelFavouriteCore";

const favourites = preference("model_favourites", parseModelFavourites, JSON.stringify);
export const useModelFavourites = favourites.use;
export function toggleModelFavourite(choice: { provider: string; model: string }) {
  // Saving a changed default would replace the list that could not be read.
  if (!favourites.isKnown()) throw Error("Your favourites could not be read. Try again.");
  const key = modelFavouriteKey(choice);
  const saved = favourites.get();
  if (!saved.includes(key) && saved.length >= 100)
    throw Error("You can save up to 100 favourite models.");
  favourites.set(saved.includes(key) ? saved.filter((v) => v !== key) : [...saved, key]);
}
