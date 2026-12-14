import { parentPort, workerData } from 'node:worker_threads';
import { generateLodLevels } from './lod-generator.js';

try {
  parentPort.postMessage({ levels: await generateLodLevels(workerData.sources, undefined, workerData.definitions, workerData.recipe, workerData.runtime) });
} catch (error) {
  parentPort.postMessage({ error: error.message });
}
