import express, { Application } from 'express';
import router from './routes';
import { errorHandler, requestLogger } from './middleware';

export function createApp(): Application {
  const app = express();

  app.use(express.json());
  app.use(requestLogger);

  app.use('/api/v1', router);

  // 404 catch-all
  app.use((_req, res) => {
    res.status(404).json({ success: false, error: 'Route not found' });
  });

  app.use(errorHandler);

  return app;
}
