import {parentPort,workerData} from 'node:worker_threads';
import {generatePlanet} from '../client/worldgen.js';

const {bytes}=await generatePlanet(workerData,null);
parentPort.postMessage(bytes,[bytes.buffer]);
