import { Router } from 'express';

import { parseAuth } from '../middleware/auth.js';
import { alertsRiskRouter } from './alertsRisk.js';
import { authRouter } from './auth.js';
import { faceMeshRouter } from './faceMesh.js';
import { familyRouter } from './family.js';
import { healthRouter } from './health.js';
import { incidentsRouter } from './incidents.js';
import { meRouter } from './me.js';
import { personsRouter } from './persons.js';
import { registryRouter } from './registry.js';
import { rescueRouter } from './rescue.js';
import { sheltersRouter } from './shelters.js';
import { sosRouter } from './sos.js';
import { staffRouter } from './staff.js';
import { systemRouter } from './system.js';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/api/health', healthRouter);

const api = Router();
api.use(parseAuth);
api.use('/auth', authRouter);
api.use('/staff', staffRouter);
api.use(registryRouter);
api.use(incidentsRouter);
api.use(personsRouter);
api.use(sosRouter);
api.use(rescueRouter);
api.use(sheltersRouter);
api.use(familyRouter);
api.use(alertsRiskRouter);
api.use(faceMeshRouter);
api.use(meRouter);
api.use(systemRouter);

apiRouter.use('/api', api);
