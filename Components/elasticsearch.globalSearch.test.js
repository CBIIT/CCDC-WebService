import {describe, test, expect, vi} from 'vitest';
import elasticsearch from './elasticsearch.js';
const {createGlobalSearchEngine} = elasticsearch;
const complete = {_shards: {total: 1, successful: 1, failed: 0}};

describe('global search engine adapter', () => {
  test('pins each alias and reads its actual/default result window', async () => {
    const client = {indices: {
      getAlias: vi.fn(async () => ({body: {
        'ds-v1': {aliases: {datasets: {}}}, 'dr-v1': {aliases: {dataresources: {}}}
      }})),
      getSettings: vi.fn(async () => ({body: {
        'ds-v1': {settings: {index: {max_result_window: '5000'}}},
        'dr-v1': {settings: {index: {}}, defaults: {index: {max_result_window: '10000'}}}
      }}))
    }};
    expect(await createGlobalSearchEngine(client).resolveTargets([
      {type: 'dataset', alias: 'datasets'}, {type: 'resource', alias: 'dataresources'}
    ])).toEqual({dataset: {index: 'ds-v1', maxResultWindow: 5000}, resource: {index: 'dr-v1', maxResultWindow: 10000}});
    expect(client.indices.getAlias).toHaveBeenCalledTimes(1);
  });

  test('rejects ambiguous aliases instead of double-counting', async () => {
    const engine = createGlobalSearchEngine({indices: {getAlias: async () => ({body: {
      v1: {aliases: {datasets: {}}}, v2: {aliases: {datasets: {}}}
    }})}});
    await expect(engine.resolveTargets([{type: 'dataset', alias: 'datasets'}])).rejects.toThrow('one index');
  });

  test.each([{timed_out: true}, {_shards: {failed: 1}}, {terminated_early: true}])('rejects incomplete count/search responses %j', async (metadata) => {
    const response = {body: {...complete, count: 42, hits: {total: {value: 42, relation: 'eq'}, hits: []}, ...metadata}};
    const engine = createGlobalSearchEngine({count: async () => response, search: async () => response});
    await expect(engine.count('index', {match_all: {}})).rejects.toMatchObject({code: 'INCOMPLETE_SEARCH'});
    await expect(engine.search('index', {})).rejects.toMatchObject({code: 'INCOMPLETE_SEARCH'});
  });

  test('preserves exact metadata and rejects lower-bound totals', async () => {
    const client = {
      count: vi.fn(async () => ({body: {...complete, count: 42}})),
      search: vi.fn(async () => ({body: {...complete, hits: {total: {value: 10000, relation: 'gte'}, hits: []}}}))
    };
    const engine = createGlobalSearchEngine(client);
    expect(await engine.count('pinned', {term: {name: 'x'}})).toBe(42);
    expect(client.count).toHaveBeenCalledWith({index: 'pinned', body: {query: {term: {name: 'x'}}}});
    await expect(engine.search('pinned', {})).rejects.toMatchObject({code: 'INCOMPLETE_SEARCH'});
  });
});
