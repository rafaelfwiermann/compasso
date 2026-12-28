// Apaga a pasta temporária de um teste, esperando o Windows soltá-la.
import { rm } from 'node:fs/promises';

// rm das promessas, e não rmSync: no Node 22 o rmSync ignora a insistência e desiste na hora com EBUSY.
export const apagarPasta = (pasta: string) =>
  rm(pasta, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
