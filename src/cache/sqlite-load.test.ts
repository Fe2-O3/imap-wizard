import { CACHE_MIN_NODE, loadSqlite } from './store.js';

// On a Node without node:sqlite (before 22.13) the server must still start,
// with the cache off and a plain reason, never a raw stack trace.
describe('loadSqlite', () => {
  it('names the Node version needed when node:sqlite is missing', () => {
    const missing = () => {
      throw Object.assign(new Error('No such built-in module: node:sqlite'), {
        code: 'ERR_UNKNOWN_BUILTIN_MODULE',
      });
    };
    expect(() => loadSqlite(missing)).toThrow(
      new RegExp(`needs Node ${CACHE_MIN_NODE.replaceAll('.', '\\.')} or newer.*Mail still works`),
    );
  });

  it('passes any other load error through unchanged', () => {
    const broken = () => {
      throw new Error('disk on fire');
    };
    expect(() => loadSqlite(broken)).toThrow('disk on fire');
  });

  it('loads the real module on this Node', () => {
    expect(typeof loadSqlite().DatabaseSync).toBe('function');
  });

  it('matches the engines field in package.json', async () => {
    const pkg = (await import('../../package.json', { with: { type: 'json' } })).default as {
      engines: { node: string };
    };
    expect(pkg.engines.node).toBe(`>=${CACHE_MIN_NODE}`);
  });
});
