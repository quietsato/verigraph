// Runs one regex search for `WorkspaceRegistry.search`, which stops this thread when the pattern takes too long.
import { parentPort, workerData } from 'node:worker_threads';
import { searchInvestigations, type SearchOptions, type SearchSource } from '../src/graph/search.ts';

// Imported on the main thread, as a test of every server module does, it has nothing to do.
if (parentPort) {
  const { sources, query, options } = workerData as { sources: SearchSource[]; query: string; options: SearchOptions };
  parentPort.postMessage(searchInvestigations(sources, query, options));
}
