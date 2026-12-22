export { createCatalogService, type CatalogService } from './services/catalog.service.js';
export { createCatalogRouter, createAdminCatalogRouter } from './routes/catalog.routes.js';
export { CategoryModel } from './models/category.model.js';
export { ProductModel } from './models/product.model.js';
export { computeEffectivePrice, isDiscountEffective, validateDiscountConfig } from './services/pricing.js';
