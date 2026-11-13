import express from 'express';
import { sql } from 'drizzle-orm';

import authRouter from './routes/auth.js';
import opportunitiesRouter from './routes/opportunities.js';
import profileRouter from './routes/profile.js';
import savedOpportunitiesRouter from './routes/saved-opportunities.js';
import applicationsRouter from './routes/applications.js';
import notificationsRouter from './routes/notifications.js';
import organizationsRouter from './routes/organizations.js';
import { createAdminOpportunityRouter } from './routes/admin-opportunities.js';
import { getDatabase } from './db/client.js';
import { errorHandler } from './middleware/error-handler.js';
import { webCors } from './middleware/web-cors.js';

const app = express();

app.use(webCors);
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', async (_request, response, next) => {
  try {
    await getDatabase().execute(sql`select 1`);
    response.status(200).json({ status: 'ok', database: 'connected' });
  } catch (error) {
    next(error);
  }
});

app.use('/api/auth', authRouter);
app.use('/api/opportunities', opportunitiesRouter);
app.use('/api/profile', profileRouter);
app.use('/api/saved-opportunities', savedOpportunitiesRouter);
app.use('/api/applications', applicationsRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/organizations', organizationsRouter);
app.use('/api/admin/opportunities', createAdminOpportunityRouter());
app.use(errorHandler);

export default app;
