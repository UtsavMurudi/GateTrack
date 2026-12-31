import path from 'node:path';
import { DATA_DIR } from '../store.js';

export function getActiveDataDir(): string {
  return process.env.GCC_DATA_DIR ? path.resolve(process.env.GCC_DATA_DIR) : DATA_DIR;
}
