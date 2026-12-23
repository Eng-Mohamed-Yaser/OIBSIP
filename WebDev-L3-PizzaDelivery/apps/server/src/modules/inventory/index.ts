// Ingredients & Inventory module core and Owner Approved HTTP routes
// (docs/api/api-contract.md section 6.7).
export { IngredientModel, ingredientSchema } from './models/ingredient.model.js';
export type { IngredientDocument } from './models/ingredient.model.js';
export {
  InventoryTransactionModel,
  inventoryTransactionSchema
} from './models/inventory-transaction.model.js';
export type { InventoryTransactionDocument } from './models/inventory-transaction.model.js';
export { createInventoryService, InventoryService } from './services/inventory.service.js';
export type { InventoryServiceDependencies } from './services/inventory.service.js';
export {
  createInventoryReservationService,
  InventoryReservationService
} from './services/inventory-reservation.service.js';
export {
  InventoryReservationModel,
  inventoryReservationSchema
} from './models/inventory-reservation.model.js';
export type { InventoryReservationDocument } from './models/inventory-reservation.model.js';
export * as inventoryReservationRepository from './repositories/inventory-reservation.repository.js';
export { RESERVATION_STATUSES } from './types/reservation.types.js';
export type {
  InventoryReservation,
  InventoryReservationIngredient,
  ReservationStatus
} from './types/reservation.types.js';
export { computeAvailableQuantity, computeStockAfterChange } from './services/stock-rules.js';
export { createAdminInventoryRouter } from './routes/inventory.routes.js';
export * as ingredientRepository from './repositories/ingredient.repository.js';
export * as inventoryTransactionRepository from './repositories/inventory-transaction.repository.js';
export * as stockAdjustmentRepository from './repositories/stock-adjustment.repository.js';
export type {
  Ingredient,
  IngredientCategory,
  IngredientListResponse,
  IngredientPricing,
  IngredientResponse,
  IngredientUnit,
  InventoryTransaction,
  InventoryTransactionListResponse,
  InventoryTransactionResponse,
  InventoryTransactionType,
  LocalizedText,
  ManualAdjustmentType,
  PaginationResponse,
  StockAdjustmentResponse,
  StockAdjustmentTransactionResponse
} from './types/inventory.types.js';
export type {
  IngredientCreateInput,
  IngredientIdParams,
  IngredientListQuery,
  IngredientUpdateInput,
  StockAdjustmentBody,
  TransactionListQuery
} from './validators/inventory.schemas.js';
