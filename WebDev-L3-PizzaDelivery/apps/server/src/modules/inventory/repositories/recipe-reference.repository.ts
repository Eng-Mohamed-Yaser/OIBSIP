import mongoose, { Types } from 'mongoose';

// Read-only reference check against the approved `recipes` collection (Group 2). The inventory
// module owns ingredients but not recipes; it only checks whether an ingredient is referenced so
// an ingredient unit change cannot violate the approved invariant that recipe ingredient units
// match the ingredient's configured unit.
export async function isIngredientReferencedByRecipe(
  ingredientId: Types.ObjectId
): Promise<boolean> {
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not established');
  const found = await database
    .collection<{ _id: Types.ObjectId }>('recipes')
    .findOne({ 'ingredients.ingredientId': ingredientId }, { projection: { _id: 1 } });
  return found !== null;
}
