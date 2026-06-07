import { createServer } from 'node:http';
import './env';
import { createServerAppAsync } from './app';
import { getProductionStartupCheck } from './db/databaseConfig';
import { startTaskGenerationScheduler } from './scheduler';

const port = Number(process.env.PORT || 8787);
const startupCheck = getProductionStartupCheck();
if (!startupCheck.allowed) {
  throw new Error(startupCheck.message);
}
startupCheck.warnings.forEach((warning) => console.warn(`[startup warning] ${warning}`));

const { handle, db } = await createServerAppAsync();

if (process.env.TASK_GENERATION_SCHEDULER_ENABLED === 'true') {
  startTaskGenerationScheduler(db);
}

createServer(handle).listen(port, () => {
  console.log(`Laoyou VIP API listening on http://127.0.0.1:${port}`);
});
