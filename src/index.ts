import { createApp } from './app';
import { logger } from './utils/logger';

const PORT = process.env.PORT || 3000;

const app = createApp();

app.listen(PORT, () => {
  logger.info(`Payment Gateway API started`, { port: PORT });
  logger.info('Endpoints:');
  logger.info('  POST   /api/v1/payments');
  logger.info('  GET    /api/v1/payments');
  logger.info('  GET    /api/v1/payments/:id');
  logger.info('  POST   /api/v1/webhooks/payment');
  logger.info('  GET    /api/v1/health');
});

export default app;
