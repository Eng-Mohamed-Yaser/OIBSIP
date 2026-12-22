import { Schema, model, type HydratedDocument } from 'mongoose';
import { RECIPE_UNITS } from '../types/recipe.types.js';
import type { Recipe, RecipeIngredient } from '../types/recipe.types.js';

const IMMUTABLE_MESSAGE =
  'Recipe documents are immutable after creation; only isActive may change during activation';
const IMMUTABLE_DELETE_MESSAGE =
  'Recipe documents are immutable after creation and cannot be deleted';
const ALLOWED_MUTABLE_PATHS: ReadonlySet<string> = new Set(['isActive', 'updatedAt']);

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Activation is the only approved mutation: it may flip isActive on existing recipe documents.
// Every other field (productId, version, ingredients, createdBy, createdAt) is immutable.
function assertActivationOnlyUpdate(update: unknown): void {
  if (!isPlainRecord(update)) throw new Error(IMMUTABLE_MESSAGE);

  const keys = Object.keys(update);
  if (keys.length === 0) throw new Error(IMMUTABLE_MESSAGE);

  const operatorKeys = keys.filter((key) => key.startsWith('$'));
  if (operatorKeys.length > 0) {
    const onlySet = operatorKeys.length === keys.length && keys.length === 1 && keys[0] === '$set';
    if (!onlySet) throw new Error(IMMUTABLE_MESSAGE);

    const setFields = update.$set;
    if (!isPlainRecord(setFields)) throw new Error(IMMUTABLE_MESSAGE);
    const setKeys = Object.keys(setFields);
    if (
      setKeys.length === 0 ||
      setKeys.some((key) => !ALLOWED_MUTABLE_PATHS.has(key)) ||
      !Object.hasOwn(setFields, 'isActive')
    ) {
      throw new Error(IMMUTABLE_MESSAGE);
    }
    return;
  }

  if (
    keys.some((key) => !ALLOWED_MUTABLE_PATHS.has(key)) ||
    !Object.hasOwn(update, 'isActive')
  ) {
    throw new Error(IMMUTABLE_MESSAGE);
  }
}

const recipeIngredientSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, required: true, ref: 'Ingredient' },
    quantity: {
      type: Number,
      required: true,
      validate: {
        validator: isPositiveFinite,
        message: 'Recipe ingredient quantity must be a positive finite number'
      }
    },
    unit: { type: String, required: true, enum: RECIPE_UNITS }
  },
  { _id: false }
);

const recipeSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, required: true, ref: 'Product' },
    version: {
      type: Number,
      required: true,
      min: [1, 'version must be a positive integer'],
      validate: {
        validator: Number.isInteger,
        message: 'version must be a positive integer'
      }
    },
    ingredients: {
      type: [recipeIngredientSchema],
      required: true,
      validate: [
        {
          validator: (value: RecipeIngredient[]) => Array.isArray(value) && value.length > 0,
          message: 'ingredients must be a non-empty array'
        },
        {
          validator: (value: RecipeIngredient[]) => {
            if (!Array.isArray(value)) return true;
            const identifiers = value.map((line) => line.ingredientId.toString());
            return new Set(identifiers).size === identifiers.length;
          },
          message: 'Duplicate ingredient IDs must be consolidated before persistence'
        }
      ]
    },
    isActive: { type: Boolean, required: true },
    createdBy: { type: Schema.Types.ObjectId, required: true, ref: 'User' }
  },
  {
    timestamps: true,
    collection: 'recipes',
    versionKey: false,
    strict: 'throw'
  }
);

// Approved Group 2 indexes (docs/database/database-schema.md section 7):
// - one version number per product;
// - at most one active recipe per product.
recipeSchema.index({ productId: 1, version: 1 }, { unique: true });
recipeSchema.index(
  { productId: 1, isActive: 1 },
  { unique: true, partialFilterExpression: { isActive: true } }
);

recipeSchema.pre(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne'],
  function rejectRecipeMutation() {
    assertActivationOnlyUpdate(this.getUpdate());
  }
);

recipeSchema.pre(
  ['deleteOne', 'deleteMany', 'findOneAndDelete'],
  function rejectRecipeDeletion(): never {
    throw new Error(IMMUTABLE_DELETE_MESSAGE);
  }
);

// Document save() on an existing record bypasses query middleware; enforce immutability here too
// while allowing the activation transition that only changes isActive.
recipeSchema.pre('save', function rejectRecipeSaveMutation() {
  if (this.isNew) return;
  const modifiedPaths = this.modifiedPaths();
  if (modifiedPaths.length === 0) return;
  const hasDisallowedPath = modifiedPaths.some((path) => !ALLOWED_MUTABLE_PATHS.has(path));
  if (hasDisallowedPath || !this.isModified('isActive')) {
    throw new Error(IMMUTABLE_MESSAGE);
  }
});

// bulkWrite does not run per-operation query middleware; allow inserts only.
recipeSchema.pre('bulkWrite', function rejectRecipeBulkWrite(ops) {
  const containsDisallowedOperation = ops.some((operation) => {
    const keys = Object.keys(operation);
    return keys.length !== 1 || keys[0] !== 'insertOne';
  });
  if (containsDisallowedOperation) {
    throw new Error(IMMUTABLE_MESSAGE);
  }
});

export type RecipeDocument = HydratedDocument<Recipe>;
export const RecipeModel = model<Recipe>('Recipe', recipeSchema);
export { recipeSchema };
