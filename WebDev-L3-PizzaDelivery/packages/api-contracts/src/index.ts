export interface HealthCheckResponse {
  success: true;
  message: string;
  data: {
    status: 'ok';
    service: string;
    timestamp: string;
  };
}
