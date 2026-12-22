export type UserRole = 'customer' | 'admin';
export type AccountStatus = 'pending' | 'active' | 'suspended';
export type ProductType = 'ready_made' | 'customizable';
export type MeasurementUnit = 'piece' | 'gram' | 'milliliter';

export interface ApiResponse<TData> {
  success: boolean;
  message: string;
  data: TData | null;
}
