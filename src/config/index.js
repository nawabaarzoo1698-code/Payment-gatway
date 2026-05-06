const config = {
  server: { port: process.env.PORT || 3000 },
  payment: {
    maxRetries: parseInt(process.env.MAX_RETRIES || '3', 10),
    baseRetryDelayMs: parseInt(process.env.BASE_RETRY_DELAY_MS || '500', 10),
    maxRetryDelayMs: parseInt(process.env.MAX_RETRY_DELAY_MS || '10000', 10),
    gatewaySuccessRate: parseFloat(process.env.GATEWAY_SUCCESS_RATE || '0.7'),
    gatewayMinDelayMs: parseInt(process.env.GATEWAY_MIN_DELAY_MS || '100', 10),
    gatewayMaxDelayMs: parseInt(process.env.GATEWAY_MAX_DELAY_MS || '800', 10),
    gatewayTimeoutMs: parseInt(process.env.GATEWAY_TIMEOUT_MS || '3000', 10),
    gatewayTimeoutRate: parseFloat(process.env.GATEWAY_TIMEOUT_RATE || '0.1'),
  },
  circuitBreaker: {
    failureThreshold: parseInt(process.env.CB_FAILURE_THRESHOLD || '5', 10),
    successThreshold: parseInt(process.env.CB_SUCCESS_THRESHOLD || '2', 10),
    openTimeoutMs: parseInt(process.env.CB_OPEN_TIMEOUT_MS || '15000', 10),
  },
  rateLimit: {
    windowMs: 60 * 1000,
    max: parseInt(process.env.RATE_LIMIT_MAX || '100', 10),
  },
};
module.exports = config;
