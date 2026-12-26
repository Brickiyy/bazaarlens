// Force a fresh download of the NotEnoughUpdates repo (recipes, names, pet XP tables) into data/neu/.
import { syncNeu } from '../lib/neuSync';

syncNeu(console.log, true).catch((e) => {
  console.error('NEU sync failed:', (e as Error).message);
  process.exit(1);
});
