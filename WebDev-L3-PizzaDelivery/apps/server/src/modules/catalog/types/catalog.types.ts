import type { Types } from 'mongoose';
import type { ProductType } from '@oibsip/shared-types';

export const PRODUCT_TYPES = ['ready_made', 'customizable'] as const satisfies readonly ProductType[];
export const DISCOUNT_TYPES = ['percentage', 'fixed'] as const;
export const PRODUCT_FLAG_KEYS = ['new', 'discount', 'special', 'other'] as const;
export const CATALOG_CURRENCY = 'EGP';
export const PRODUCT_IMAGE_MAX_COUNT = 10;

export type DiscountType = (typeof DISCOUNT_TYPES)[number];
export type ProductFlagKey = (typeof PRODUCT_FLAG_KEYS)[number];

export interface LocalizedText {
  en: string;
  ar: string;
}

export interface LocalizedDescription {
  en?: string | undefined;
  ar?: string | undefined;
}

export interface ProductFlags {
  new: boolean;
  discount: boolean;
  special: boolean;
  other: boolean;
}

export interface ProductFlagsPatch {
  new?: boolean | undefined;
  discount?: boolean | undefined;
  special?: boolean | undefined;
  other?: boolean | undefined;
}

export interface DiscountConfig {
  type: DiscountType;
  value: number;
  startsAt?: Date | undefined;
  endsAt?: Date | undefined;
  isActive: boolean;
}

export interface Category {
  _id: Types.ObjectId;
  name: LocalizedText;
  description?: LocalizedDescription;
  slug: string;
  imageUrl?: string;
  isActive: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface Product {
  _id: Types.ObjectId;
  categoryId: Types.ObjectId;
  name: LocalizedText;
  description?: LocalizedDescription;
  slug: string;
  basePrice: number;
  currency: typeof CATALOG_CURRENCY;
  imageUrls: string[];
  flags: ProductFlags;
  discount?: DiscountConfig;
  type: ProductType;
  isAvailable: boolean;
  activeRecipeId?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface CategoryResponse {
  id: string;
  name: LocalizedText;
  description?: LocalizedDescription;
  slug: string;
  imageUrl?: string;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface CategorySummary {
  id: string;
  name: LocalizedText;
  slug: string;
}

export interface DiscountResponse {
  type: DiscountType;
  value: number;
  startsAt?: string;
  endsAt?: string;
  isActive: boolean;
}

export interface ProductSummaryResponse {
  id: string;
  categoryId: string;
  category: CategorySummary | null;
  name: LocalizedText;
  description?: LocalizedDescription;
  slug: string;
  basePrice: number;
  currency: typeof CATALOG_CURRENCY;
  imageUrls: string[];
  flags: ProductFlags;
  discount?: DiscountResponse;
  type: ProductType;
  isAvailable: boolean;
  effectivePrice: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminProductSummaryResponse extends ProductSummaryResponse {
  activeRecipeId: string;
}

export interface ProductIngredientResponse {
  ingredientId: string;
  name: LocalizedText;
  quantity: number;
  unit: string;
}

export interface ProductDetailResponse extends ProductSummaryResponse {
  ingredients: ProductIngredientResponse[];
}

export interface AdminProductDetailResponse extends AdminProductSummaryResponse {
  ingredients: ProductIngredientResponse[];
}

export interface PaginationResponse {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ProductListResponse {
  items: ProductSummaryResponse[];
  pagination: PaginationResponse;
}

export interface AdminProductListResponse {
  items: AdminProductSummaryResponse[];
  pagination: PaginationResponse;
}
